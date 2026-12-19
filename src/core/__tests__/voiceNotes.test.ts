import { connection } from '../connection';
import { clearAllDrafts, draftAttachmentsOf } from '../drafts';
import { deviceBridge } from '../nativeBridge';
import {
  clearAllVoiceNotes,
  retryVoiceUpload,
  stageVoiceRecording,
  takeVoiceUpload,
  voiceUploadStatusOf,
} from '../voiceNotes';

const bridge = deviceBridge as jest.Mocked<typeof deviceBridge>;
const THREAD = 'voice-notes-thread';
const OTHER = 'voice-notes-other';
const TAKE = { uri: 'file:///cache/take.m4a', durationMs: 3400, sizeBytes: 13600, mimeType: 'audio/mp4' };
const CONTEXT = { mediaBase: 'http://localhost', deviceInfo: { deviceId: 'dev-test', token: 'token-test' } };

let sent: Array<Record<string, unknown>>;

async function flushed(): Promise<void> {
  for (let i = 0; i < 4; i++) await Promise.resolve();
}

beforeEach(() => {
  clearAllDrafts();
  clearAllVoiceNotes();
  sent = [];
  jest.spyOn(connection, 'send').mockImplementation(async frame => {
    sent.push(JSON.parse(frame) as Record<string, unknown>);
    return true;
  });
  bridge.uploadFile.mockReset();
});

afterEach(() => {
  jest.restoreAllMocks();
});

test('a take stages and uploads under the conversation that recorded it, once', async () => {
  bridge.uploadFile.mockResolvedValueOnce({ status: 200, body: JSON.stringify({ id: 'media-9' }) });

  const staged = stageVoiceRecording(THREAD, TAKE, CONTEXT);
  expect(staged?.audioAsVoice).toBe(true);
  expect(draftAttachmentsOf(THREAD)).toHaveLength(1);
  expect(draftAttachmentsOf(OTHER)).toHaveLength(0);
  // The same take handed over twice by a racing native stop is not a second chip.
  expect(stageVoiceRecording(THREAD, TAKE, CONTEXT)).toBeNull();

  await flushed();
  expect(bridge.uploadFile).toHaveBeenCalledTimes(1);
  expect(bridge.uploadFile.mock.calls[0]?.[4]).toBe(THREAD);
  expect(draftAttachmentsOf(THREAD)).toHaveLength(1);
  expect(draftAttachmentsOf(THREAD)[0]?.mediaId).toBe('media-9');
  expect(sent).toContainEqual(expect.objectContaining({ type: 'draft.file.add', threadId: THREAD, id: 'media-9' }));
});

test('a refused voice upload says so on its chip and retries in place', async () => {
  bridge.uploadFile.mockResolvedValueOnce({ status: 500, body: 'no' });
  stageVoiceRecording(THREAD, TAKE, CONTEXT);
  await flushed();

  const [chip] = draftAttachmentsOf(THREAD);
  expect(chip?.mediaId).toBeUndefined();
  expect(voiceUploadStatusOf(THREAD).failed[chip!.id]).toBe(true);

  bridge.uploadFile.mockResolvedValueOnce({ status: 200, body: JSON.stringify({ id: 'media-10' }) });
  retryVoiceUpload(THREAD, chip!, CONTEXT);
  expect(voiceUploadStatusOf(THREAD).failed[chip!.id]).toBeUndefined();
  await flushed();

  expect(draftAttachmentsOf(THREAD)).toHaveLength(1);
  expect(draftAttachmentsOf(THREAD)[0]?.mediaId).toBe('media-10');
});

test('removing a chip mid-flight leaves the upload to the caller for cleanup', async () => {
  let finish = (_value: { status: number; body: string }): void => {};
  bridge.uploadFile.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }) as never);

  stageVoiceRecording(THREAD, TAKE, CONTEXT);
  const [chip] = draftAttachmentsOf(THREAD);
  const cleanup = takeVoiceUpload(THREAD, chip!.id);
  expect(cleanup).toBeDefined();
  expect(voiceUploadStatusOf(THREAD)).toEqual({ progress: {}, failed: {} });

  finish({ status: 200, body: JSON.stringify({ id: 'media-11' }) });
  await expect(cleanup).resolves.toBe('media-11');
  // A chip being thrown away is not marked uploaded in the draft store.
  expect(draftAttachmentsOf(THREAD)[0]?.mediaId).toBeUndefined();
  expect(sent.filter(frame => frame.type === 'draft.file.add')).toHaveLength(0);
});
