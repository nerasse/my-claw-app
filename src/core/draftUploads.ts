import { announceDraftFile, draftAttachmentsOf, markDraftUploaded, stageDraftAttachment } from './drafts';
import type { DeviceInfo } from './device';
import { uploadMedia, type PendingAttachment } from './upload';

/**
 * Uploads in flight for chips staged in a composer, whatever the chip is: a voice take, a photo
 * picked from the gallery, a file.
 *
 * Module-level on purpose. The composer screen is unmounted every time a page covers it on a
 * phone and rebuilt when it returns (Settings, Files, a viewer), and a send that is waiting on
 * an upload runs in the closure of the screen that tapped it. Keeping the transfer, its progress
 * and its failure here is what lets a chip restored from the draft store meet the upload that
 * already belongs to it, and lets the send clear the chip in the store the new screen reads
 * (owner, 2026-12-20).
 *
 * On success the chip is marked with the server id and announced as a staged file before the
 * event fires: the server's list is authoritative, and a chip it does not know by the id the
 * upload answered is a chip it cannot prune when the message lands.
 */
export interface DraftUploadContext {
  mediaBase: string;
  deviceInfo: DeviceInfo | null;
}

export type DraftUploadEvent =
  | { type: 'staged'; threadId: string; attachment: PendingAttachment }
  | { type: 'uploaded'; threadId: string; id: string; mediaId: string }
  | { type: 'failed'; threadId: string; id: string };

export interface DraftUploadStatus {
  progress: Record<string, number>;
  failed: Record<string, true>;
}

interface TrackedUpload {
  threadId: string;
  attachment: PendingAttachment;
  context: DraftUploadContext;
  job?: Promise<string>;
  mediaId?: string;
  percent?: number;
  failed: boolean;
  /**
   * A send is waiting on this upload: the message carries the id, so the chip is not announced
   * as staged. Announcing would put a chip in every composer for the beat before the send lands
   * (and the server takes a repeated id once, refusing a late add for the same reason).
   */
  sending?: boolean;
}

const uploads = new Map<string, TrackedUpload>();
const eventListeners = new Set<(event: DraftUploadEvent) => void>();
const statusListeners = new Set<(threadId: string) => void>();

function notifyStatus(threadId: string): void {
  for (const listener of [...statusListeners]) listener(threadId);
}

function emit(event: DraftUploadEvent): void {
  for (const listener of [...eventListeners]) listener(event);
  notifyStatus(event.threadId);
}

/**
 * The bytes are on the server: the chip takes the id, and -- unless a send is already waiting
 * on them -- the other devices get the claim that it belongs to an unsent message.
 */
function completed(upload: TrackedUpload, mediaId: string): void {
  const { threadId, attachment } = upload;
  markDraftUploaded(threadId, attachment.id, mediaId);
  if (upload.sending) return;
  announceDraftFile(threadId, mediaId, {
    ...(attachment.audioAsVoice ? { audioAsVoice: true } : {}),
    ...(attachment.durationMs === undefined ? {} : { durationMs: attachment.durationMs }),
  });
}

function beginUpload(upload: TrackedUpload): Promise<string> {
  const { threadId, attachment, context } = upload;
  const deviceInfo = context.deviceInfo;
  if (!deviceInfo) return Promise.reject(new Error('device not initialized'));
  upload.failed = false;
  upload.percent = 0;
  const job = uploadMedia(context.mediaBase, deviceInfo, threadId, attachment, (bytes, total) => {
    if (uploads.get(attachment.id) !== upload) return;
    upload.percent = Math.round((bytes / total) * 100);
    notifyStatus(threadId);
  })
    .then(uploaded => {
      // Taken away (the chip was removed) or superseded: the caller awaiting the upload still gets
      // the id, and the removal decides what happens to the bytes.
      if (uploads.get(attachment.id) !== upload) return uploaded.id;
      upload.mediaId = uploaded.id;
      upload.percent = 100;
      upload.job = undefined;
      completed(upload, uploaded.id);
      emit({ type: 'uploaded', threadId, id: attachment.id, mediaId: uploaded.id });
      return uploaded.id;
    })
    .catch((error: unknown) => {
      if (uploads.get(attachment.id) === upload) {
        upload.failed = true;
        upload.percent = undefined;
        upload.job = undefined;
        upload.sending = false;
        emit({ type: 'failed', threadId, id: attachment.id });
      }
      throw error;
    });
  upload.job = job;
  // Nobody is awaiting it yet. The chip reads the failure, and a send reads it if it comes.
  job.catch(() => {});
  return job;
}

/**
 * Stages a fresh chip and starts its upload. A chip already staged under this id is not staged
 * twice: a native stop frame and the stop promise can hand over the same take, and a picker
 * callback may run again after a recomposition.
 */
export function stageDraftUpload(
  threadId: string,
  attachment: PendingAttachment,
  context: DraftUploadContext,
): PendingAttachment | undefined {
  if (!threadId || !attachment.id) return undefined;
  if (uploads.get(attachment.id)?.threadId === threadId) return undefined;
  if (draftAttachmentsOf(threadId).some(item => item.id === attachment.id)) return undefined;
  stageDraftAttachment(threadId, attachment);
  const upload: TrackedUpload = { threadId, attachment, context, failed: false };
  uploads.set(attachment.id, upload);
  emit({ type: 'staged', threadId, attachment });
  if (context.deviceInfo) beginUpload(upload);
  return attachment;
}

/**
 * The media id of a staged chip, waiting for its upload when one is running or starting it when
 * none is. This is the one door a send uses, so every way a chip can reach a message announces
 * it the same way: the bytes of a failed upload are pushed again here instead of sending a
 * reference the server cannot resolve.
 */
export async function ensureDraftUpload(
  threadId: string,
  attachment: PendingAttachment,
  context: DraftUploadContext,
): Promise<string> {
  if (!context.deviceInfo) throw new Error('device not initialized');
  const existing = uploads.get(attachment.id);
  let upload = existing && existing.threadId === threadId ? existing : undefined;
  if (!upload) {
    if (!draftAttachmentsOf(threadId).some(chip => chip.id === attachment.id)) {
      stageDraftAttachment(threadId, attachment);
    }
    upload = { threadId, attachment, context, failed: false };
    uploads.set(attachment.id, upload);
  } else {
    upload.attachment = attachment;
    upload.context = context;
  }
  if (upload.mediaId) return upload.mediaId;
  // Waiting on these bytes is a send: the message will carry the id, so no staged announce.
  upload.sending = true;
  notifyStatus(threadId);
  return upload.job ?? beginUpload(upload);
}

/** The upload still running for a chip, or the id it already reached when it finished. */
export async function awaitDraftUpload(id: string): Promise<string | undefined> {
  const upload = uploads.get(id);
  if (!upload) return undefined;
  if (upload.mediaId) return upload.mediaId;
  if (upload.job) return upload.job;
  return undefined;
}

/** Retries a refused upload from its chip, with the composer's live delivery context. */
export function retryDraftUpload(threadId: string, attachment: PendingAttachment, context: DraftUploadContext): void {
  if (!context.deviceInfo) return;
  if (!draftAttachmentsOf(threadId).some(chip => chip.id === attachment.id)) {
    stageDraftAttachment(threadId, attachment);
  }
  let upload = uploads.get(attachment.id);
  if (upload && upload.threadId !== threadId) upload = undefined;
  if (upload?.mediaId || upload?.job) return;
  if (!upload) {
    upload = { threadId, attachment, context, failed: false };
    uploads.set(attachment.id, upload);
  } else {
    upload.attachment = attachment;
    upload.context = context;
    upload.failed = false;
    upload.percent = undefined;
  }
  // A retry from the chip is still composing: the upload announces itself as staged when it lands.
  upload.sending = false;
  notifyStatus(threadId);
  beginUpload(upload);
}

/**
 * Forgets a chip's upload state and, while its bytes are still travelling, returns the promise
 * of the server id they will get so the caller can delete the file once the request finishes.
 */
export function takeDraftUpload(threadId: string, id: string): Promise<string | undefined> | undefined {
  const upload = uploads.get(id);
  if (!upload || upload.threadId !== threadId) return undefined;
  uploads.delete(id);
  notifyStatus(threadId);
  if (upload.mediaId) return Promise.resolve(upload.mediaId);
  if (upload.job) return upload.job.catch(() => undefined);
  return Promise.resolve(undefined);
}

/** Drops a sent chip's upload state: the message now owns the bytes, nothing is left to retry. */
export function forgetDraftUpload(threadId: string, id: string): void {
  const upload = uploads.get(id);
  if (!upload || upload.threadId !== threadId) return;
  uploads.delete(id);
  notifyStatus(threadId);
}

export function draftUploadStatusOf(threadId: string): DraftUploadStatus {
  const progress: Record<string, number> = {};
  const failed: Record<string, true> = {};
  for (const [id, upload] of uploads) {
    if (upload.threadId !== threadId) continue;
    if (upload.failed) failed[id] = true;
    else if (!upload.mediaId && upload.percent !== undefined && upload.percent < 100) progress[id] = upload.percent;
  }
  return { progress, failed };
}

export function subscribeDraftUploads(listener: (threadId: string) => void): () => void {
  statusListeners.add(listener);
  return () => {
    statusListeners.delete(listener);
  };
}

export function onDraftUploadEvent(listener: (event: DraftUploadEvent) => void): () => void {
  eventListeners.add(listener);
  return () => {
    eventListeners.delete(listener);
  };
}

/** Module state outlives a render tree; tests reset it between cases. */
export function clearAllDraftUploads(): void {
  uploads.clear();
  eventListeners.clear();
  statusListeners.clear();
}
