import { connection } from '../connection';
import { clearAllDrafts, draftAttachmentsOf, onRemoteDraft, removeDraftAttachments } from '../drafts';
import { deviceBridge } from '../nativeBridge';
import {
  awaitDraftUpload,
  clearAllDraftUploads,
  draftUploadStatusOf,
  ensureDraftUpload,
  retryDraftUpload,
  stageDraftUpload,
  takeDraftUpload,
} from '../draftUploads';
import { stageVoiceRecording } from '../voiceNotes';

const bridge = deviceBridge as jest.Mocked<typeof deviceBridge>;
const THREAD = 'voice-notes-thread';
const OTHER = 'voice-notes-other';
const TAKE = { uri: 'file:///cache/take.m4a', durationMs: 3400, sizeBytes: 13600, mimeType: 'audio/mp4' };
const CONTEXT = { mediaBase: 'http://localhost', deviceInfo: { deviceId: 'dev-test', token: 'token-test' } };

let sent: Array<Record<string, unknown>>;

async function flushed(): Promise<void> {
  for (let i = 0; i < 6; i++) await Promise.resolve();
}

beforeEach(() => {
  clearAllDrafts();
  clearAllDraftUploads();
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
  expect(draftUploadStatusOf(THREAD).failed[chip!.id]).toBe(true);

  bridge.uploadFile.mockResolvedValueOnce({ status: 200, body: JSON.stringify({ id: 'media-10' }) });
  retryDraftUpload(THREAD, chip!, CONTEXT);
  expect(draftUploadStatusOf(THREAD).failed[chip!.id]).toBeUndefined();
  await flushed();

  expect(draftAttachmentsOf(THREAD)).toHaveLength(1);
  expect(draftAttachmentsOf(THREAD)[0]?.mediaId).toBe('media-10');
});

test('removing a chip mid-flight leaves the upload to the caller for cleanup', async () => {
  let finish = (_value: { status: number; body: string }): void => {};
  bridge.uploadFile.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }) as never);

  stageVoiceRecording(THREAD, TAKE, CONTEXT);
  const [chip] = draftAttachmentsOf(THREAD);
  const cleanup = takeDraftUpload(THREAD, chip!.id);
  expect(cleanup).toBeDefined();
  expect(draftUploadStatusOf(THREAD)).toEqual({ progress: {}, failed: {} });

  finish({ status: 200, body: JSON.stringify({ id: 'media-11' }) });
  await expect(cleanup).resolves.toBe('media-11');
  // A chip being thrown away is not marked uploaded in the draft store.
  expect(draftAttachmentsOf(THREAD)[0]?.mediaId).toBeUndefined();
  expect(sent.filter(frame => frame.type === 'draft.file.add')).toHaveLength(0);
});

test('a picked file goes through the same staging and announce, and a rebuilt composer keeps its chip', async () => {
  // The composer screen is rebuilt (a page covered the chat) while the upload is still travelling:
  // the chip in the store must meet the same transfer, and the upload announces it exactly once.
  let finish = (_value: { status: number; body: string }): void => {};
  bridge.uploadFile.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }) as never);
  const photo = {
    id: 'img-1', uri: 'file:///cache/photo.jpg', filename: 'photo.jpg', type: 'image' as const, mimeType: 'image/jpeg',
  };
  stageDraftUpload(THREAD, photo, CONTEXT);
  expect(draftAttachmentsOf(THREAD)).toMatchObject([{ id: 'img-1', filename: 'photo.jpg' }]);

  finish({ status: 200, body: JSON.stringify({ id: 'media-photo' }) });
  await flushed();

  expect(bridge.uploadFile).toHaveBeenCalledTimes(1);
  expect(draftAttachmentsOf(THREAD)[0]).toMatchObject({ id: 'img-1', mediaId: 'media-photo', uri: photo.uri });
  expect(sent).toContainEqual(expect.objectContaining({ type: 'draft.file.add', threadId: THREAD, id: 'media-photo' }));
});

test('a send that needs the bytes pushes them itself and leaves the message to own them', async () => {
  // The upload from pick time failed (or the screen that owned it was rebuilt with nothing in
  // flight): the send pushes the bytes again, marks the chip with the id the message will carry,
  // and does not announce it as staged -- the message is what owns it, so no other composer sees
  // a chip for the beat before the send lands.
  bridge.uploadFile.mockResolvedValueOnce({ status: 500, body: 'no' });
  const photo = {
    id: 'img-2', uri: 'file:///cache/pic.jpg', filename: 'pic.jpg', type: 'image' as const, mimeType: 'image/jpeg',
  };
  stageDraftUpload(THREAD, photo, CONTEXT);
  await flushed();
  expect(draftAttachmentsOf(THREAD)[0]?.mediaId).toBeUndefined();

  bridge.uploadFile.mockResolvedValueOnce({ status: 200, body: JSON.stringify({ id: 'media-pic' }) });
  await expect(ensureDraftUpload(THREAD, draftAttachmentsOf(THREAD)[0]!, CONTEXT)).resolves.toBe('media-pic');
  await flushed();

  expect(draftAttachmentsOf(THREAD)[0]?.mediaId).toBe('media-pic');
  expect(sent.some(frame => frame.type === 'draft.file.add' && frame.id === 'media-pic')).toBe(false);
  await expect(awaitDraftUpload('img-2')).resolves.toBe('media-pic');
});

test('a retry from the chip is still composing, so the upload announces itself as staged', async () => {
  bridge.uploadFile.mockResolvedValueOnce({ status: 500, body: 'no' });
  const photo = {
    id: 'img-3', uri: 'file:///cache/shot.jpg', filename: 'shot.jpg', type: 'image' as const, mimeType: 'image/jpeg',
  };
  stageDraftUpload(THREAD, photo, CONTEXT);
  await flushed();

  bridge.uploadFile.mockResolvedValueOnce({ status: 200, body: JSON.stringify({ id: 'media-shot' }) });
  retryDraftUpload(THREAD, draftAttachmentsOf(THREAD)[0]!, CONTEXT);
  await flushed();
  expect(sent).toContainEqual(expect.objectContaining({ type: 'draft.file.add', threadId: THREAD, id: 'media-shot' }));
});

test('a sent chip leaves the store for every listener, and the others stay', () => {
  const a = { id: 'a', uri: 'file:///a.jpg', filename: 'a.jpg', type: 'image' as const, mimeType: 'image/jpeg', mediaId: 'media-a' };
  const b = { id: 'b', uri: 'file:///b.jpg', filename: 'b.jpg', type: 'image' as const, mimeType: 'image/jpeg' };
  stageDraftUpload(THREAD, a, { mediaBase: 'http://localhost', deviceInfo: null });
  stageDraftUpload(THREAD, b, { mediaBase: 'http://localhost', deviceInfo: null });
  const seen: string[] = [];
  const stop = onRemoteDraft((threadId, change) => {
    if (change === 'files') seen.push(threadId);
  });
  // The store may know a chip under its local id while the server's list names it by the media
  // id: the send passes both.
  removeDraftAttachments(THREAD, ['a', a.mediaId]);
  stop();

  expect(draftAttachmentsOf(THREAD).map(chip => chip.id)).toEqual(['b']);
  expect(seen).toEqual([THREAD]);
  removeDraftAttachments(THREAD, ['b']);
  expect(draftAttachmentsOf(THREAD)).toEqual([]);
});
