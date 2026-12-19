import { announceDraftFile, draftAttachmentsOf, markDraftUploaded, stageDraftAttachment } from './drafts';
import { uploadMedia, type PendingAttachment } from './upload';
import type { DeviceInfo } from './device';
import type { VoiceRecording } from './nativeBridge';
import { voiceFilename } from './voice';

/**
 * A finished voice take on its way into the conversation that recorded it.
 *
 * The capture itself is one device-wide recorder (`voiceCapture`), so a take can finish while
 * the screen reads another conversation, or while a page covers the chat. The note is still the
 * origin conversation's: the chip is staged in that thread's draft and the bytes upload with its
 * threadId. The currently open composer learns about it through the events below, and the
 * conversation that recorded it finds the chip when it is opened again.
 */

export interface VoiceDeliveryContext {
  mediaBase: string;
  deviceInfo: DeviceInfo | null;
}

export type VoiceNoteEvent =
  | { type: 'staged'; threadId: string; attachment: PendingAttachment }
  | { type: 'progress'; threadId: string; id: string; percent: number }
  | { type: 'uploaded'; threadId: string; id: string; mediaId: string }
  | { type: 'failed'; threadId: string; id: string };

export interface VoiceUploadStatus {
  progress: Record<string, number>;
  failed: Record<string, true>;
}

interface VoiceUpload {
  threadId: string;
  attachment: PendingAttachment;
  context: VoiceDeliveryContext;
  job?: Promise<string>;
  mediaId?: string;
  percent?: number;
  failed: boolean;
}

const uploads = new Map<string, VoiceUpload>();
const eventListeners = new Set<(event: VoiceNoteEvent) => void>();
const statusListeners = new Set<(threadId: string) => void>();

function emit(event: VoiceNoteEvent): void {
  for (const listener of [...eventListeners]) listener(event);
  notifyStatus(event.threadId);
}

function notifyStatus(threadId: string): void {
  for (const listener of [...statusListeners]) listener(threadId);
}

function startVoiceUpload(upload: VoiceUpload): void {
  const deviceInfo = upload.context.deviceInfo;
  if (!deviceInfo || upload.job) return;
  const { threadId, attachment, context } = upload;
  const id = attachment.id;
  upload.failed = false;
  upload.percent = 0;
  const job = uploadMedia(context.mediaBase, deviceInfo, threadId, attachment, (bytes, total) => {
    if (uploads.get(id) !== upload) return;
    upload.percent = Math.round((bytes / total) * 100);
    emit({ type: 'progress', threadId, id, percent: upload.percent });
  })
    .then(uploaded => {
      if (uploads.get(id) !== upload) return uploaded.id;
      upload.mediaId = uploaded.id;
      upload.percent = 100;
      upload.job = undefined;
      markDraftUploaded(threadId, id, uploaded.id);
      announceDraftFile(threadId, uploaded.id, {
        audioAsVoice: true,
        ...(attachment.durationMs === undefined ? {} : { durationMs: attachment.durationMs }),
      });
      emit({ type: 'uploaded', threadId, id, mediaId: uploaded.id });
      return uploaded.id;
    })
    .catch((error: unknown) => {
      if (uploads.get(id) === upload) {
        upload.failed = true;
        upload.percent = undefined;
        upload.job = undefined;
        emit({ type: 'failed', threadId, id });
      }
      throw error;
    });
  upload.job = job;
  job.catch(() => {});
}

/**
 * Files a take under the thread that started it. Staging is idempotent: a native stop frame
 * and the stop promise can both hand over the same recording, and only the first one lands.
 */
export function stageVoiceRecording(
  threadId: string,
  recording: VoiceRecording,
  context: VoiceDeliveryContext,
): PendingAttachment | null {
  if (!threadId || !recording.uri) return null;
  const id = `voice-${recording.uri}`;
  if (uploads.has(id) || draftAttachmentsOf(threadId).some(item => item.id === id)) return null;
  const mimeType = recording.mimeType ?? 'audio/mp4';
  const attachment: PendingAttachment = {
    id,
    uri: recording.uri,
    filename: voiceFilename(new Date(), mimeType),
    type: 'audio',
    mimeType,
    sizeBytes: recording.sizeBytes,
    audioAsVoice: true,
    durationMs: recording.durationMs,
  };
  const upload: VoiceUpload = { threadId, attachment, context, failed: false };
  uploads.set(id, upload);
  stageDraftAttachment(threadId, attachment);
  emit({ type: 'staged', threadId, attachment });
  startVoiceUpload(upload);
  return attachment;
}

/** The upload still running for a voice chip, or the id it already reached when it finished. */
export async function awaitVoiceUpload(id: string): Promise<string | undefined> {
  const upload = uploads.get(id);
  if (!upload) return undefined;
  if (upload.mediaId) return upload.mediaId;
  if (upload.job) return upload.job;
  return undefined;
}

/** Retries a refused voice upload from its chip, with the composer's live delivery context. */
export function retryVoiceUpload(
  threadId: string,
  attachment: PendingAttachment,
  context: VoiceDeliveryContext,
): void {
  if (!context.deviceInfo) return;
  let upload = uploads.get(attachment.id);
  if (upload && upload.threadId !== threadId) upload = undefined;
  if (upload?.mediaId) return;
  if (!upload) {
    upload = { threadId, attachment, context, failed: false };
    uploads.set(attachment.id, upload);
  } else {
    if (upload.job) return;
    upload.attachment = attachment;
    upload.context = context;
    upload.failed = false;
    upload.percent = undefined;
  }
  notifyStatus(threadId);
  startVoiceUpload(upload);
}

/**
 * Forgets a voice chip's upload state and, while its bytes are still travelling, returns the
 * server id they will get so the caller can delete the file once the request finishes.
 */
export function takeVoiceUpload(threadId: string, id: string): Promise<string | undefined> | undefined {
  const upload = uploads.get(id);
  if (!upload || upload.threadId !== threadId) return undefined;
  uploads.delete(id);
  notifyStatus(threadId);
  if (upload.mediaId) return Promise.resolve(upload.mediaId);
  if (upload.job) return upload.job.catch(() => undefined);
  return Promise.resolve(undefined);
}

/** Drops a sent chip's upload state: the message now owns the bytes, nothing is left to retry. */
export function forgetVoiceUpload(threadId: string, id: string): void {
  const upload = uploads.get(id);
  if (!upload || upload.threadId !== threadId) return;
  uploads.delete(id);
  notifyStatus(threadId);
}

export function voiceUploadStatusOf(threadId: string): VoiceUploadStatus {
  const progress: Record<string, number> = {};
  const failed: Record<string, true> = {};
  for (const [id, upload] of uploads) {
    if (upload.threadId !== threadId) continue;
    if (upload.failed) failed[id] = true;
    else if (!upload.mediaId && upload.percent !== undefined && upload.percent < 100) progress[id] = upload.percent;
  }
  return { progress, failed };
}

export function subscribeVoiceUploads(listener: (threadId: string) => void): () => void {
  statusListeners.add(listener);
  return () => {
    statusListeners.delete(listener);
  };
}

export function onVoiceNoteEvent(listener: (event: VoiceNoteEvent) => void): () => void {
  eventListeners.add(listener);
  return () => {
    eventListeners.delete(listener);
  };
}

/** Module state outlives a render tree; tests reset it between cases. */
export function clearAllVoiceNotes(): void {
  uploads.clear();
  eventListeners.clear();
  statusListeners.clear();
}
