import { deviceBridge } from '../nativeBridge';
import { uploadMedia, type PendingAttachment } from '../upload';

const bridge = deviceBridge as jest.Mocked<typeof deviceBridge> & {
  /** Optional on the real interface, so the mock types it by hand: present on Android, absent on a browser. */
  uploadFileResumable?: jest.Mock;
};

const device = { deviceId: 'dev-test', token: 'token-test' };
const attachment: PendingAttachment = {
  id: 'a1',
  uri: 'file:///cache/photo.jpg',
  filename: 'photo.jpg',
  type: 'image',
  mimeType: 'image/jpeg',
};
const bigAudio: PendingAttachment = {
  id: 'a2',
  uri: 'file:///cache/voice-note.m4a',
  filename: 'voice-note.m4a',
  type: 'audio',
  mimeType: 'audio/mp4',
  sizeBytes: 6 * 1024 * 1024,
};

const ok = { status: 200, body: JSON.stringify({ id: 'media-1' }) };

function upload(): ReturnType<typeof uploadMedia> {
  return uploadMedia('http://server:8080', device, 't-1', attachment);
}

beforeEach(() => {
  bridge.uploadFile.mockReset();
  bridge.uploadFileResumable?.mockReset();
});

/**
 * A POST is the one request a browser never replays on a connection the other end had closed, so
 * the first upload after an idle tab fails with no response while everything else looks fine.
 */
test('a transport failure is retried once, and the upload goes through', async () => {
  bridge.uploadFile.mockRejectedValueOnce(new Error('upload failed')).mockResolvedValueOnce(ok);

  await expect(upload()).resolves.toEqual({ id: 'media-1', type: 'image' });
  expect(bridge.uploadFile).toHaveBeenCalledTimes(2);
});

test('two transport failures in a row are reported, not retried forever', async () => {
  bridge.uploadFile.mockRejectedValue(new Error('upload failed'));

  await expect(upload()).rejects.toThrow('upload failed');
  expect(bridge.uploadFile).toHaveBeenCalledTimes(2);
});

test('a refusal that came with a status is the server answering: sent once', async () => {
  bridge.uploadFile.mockResolvedValue({ status: 413, body: 'Payload Too Large' });

  await expect(upload()).rejects.toThrow('upload failed: Payload Too Large');
  expect(bridge.uploadFile).toHaveBeenCalledTimes(1);
});

test('an abort is not retried: something cancelled it on purpose', async () => {
  bridge.uploadFile.mockRejectedValue(new Error('upload aborted'));

  await expect(upload()).rejects.toThrow('upload aborted');
  expect(bridge.uploadFile).toHaveBeenCalledTimes(1);
});

/**
 * The staged, resumable transfer exists only on the Android module; the switch must demand
 * both the size and the method, so a browser (or an old module) keeps the one-shot POST.
 */
describe('the resumable switch', () => {
  const big = (): ReturnType<typeof uploadMedia> =>
    uploadMedia('http://server:8080', device, 't-1', bigAudio);

  test('a file past the threshold takes the staged transfer when the module has it', async () => {
    bridge.uploadFileResumable?.mockResolvedValue(ok);

    await expect(big()).resolves.toEqual({ id: 'media-1', type: 'audio' });
    expect(bridge.uploadFileResumable).toHaveBeenCalledTimes(1);
    expect(bridge.uploadFile).not.toHaveBeenCalled();
  });

  test('a small file, or one of unknown size, keeps the one-shot POST', async () => {
    bridge.uploadFile.mockResolvedValue(ok);
    bridge.uploadFileResumable?.mockResolvedValue(ok);

    await expect(upload()).resolves.toEqual({ id: 'media-1', type: 'image' });
    expect(bridge.uploadFile).toHaveBeenCalledTimes(1);
    expect(bridge.uploadFileResumable).not.toHaveBeenCalled();

    const unknownSize = { ...bigAudio, sizeBytes: undefined };
    await expect(
      uploadMedia('http://server:8080', device, 't-1', unknownSize),
    ).resolves.toEqual({ id: 'media-1', type: 'audio' });
    expect(bridge.uploadFile).toHaveBeenCalledTimes(2);
    expect(bridge.uploadFileResumable).not.toHaveBeenCalled();
  });

  test('a refusal from the staged transfer surfaces the same way as a one-shot one', async () => {
    bridge.uploadFileResumable?.mockResolvedValue({ status: 409, body: 'missing chunks (2/6 held)' });

    await expect(big()).rejects.toThrow('upload failed: missing chunks (2/6 held)');
    // A refusal came with a status: the server answered, no retry.
    expect(bridge.uploadFileResumable).toHaveBeenCalledTimes(1);
  });

  test('a transport failure of the staged transfer is retried once, like the one-shot one', async () => {
    bridge.uploadFileResumable
      ?.mockRejectedValueOnce(new Error('upload failed'))
      .mockResolvedValueOnce(ok);

    await expect(big()).resolves.toEqual({ id: 'media-1', type: 'audio' });
    expect(bridge.uploadFileResumable).toHaveBeenCalledTimes(2);
  });
});
