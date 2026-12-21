import { stageDraftUpload, type DraftUploadContext } from './draftUploads';
import type { PendingAttachment } from './upload';
import type { VoiceRecording } from './nativeBridge';
import { voiceFilename } from './voice';

/**
 * A finished voice take on its way into the conversation that recorded it.
 *
 * The capture itself is one device-wide recorder (`voiceCapture`), so a take can finish while
 * the screen reads another conversation, or while a page covers the chat. The note is still the
 * origin conversation's: the chip is staged in that thread's draft and the bytes upload with its
 * threadId. The upload itself is the shared staged-chip pipeline (`draftUploads`), so a take is
 * announced, retried and cleared by the same code a picked file goes through.
 */

export type VoiceDeliveryContext = DraftUploadContext;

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
  const mimeType = recording.mimeType ?? 'audio/mp4';
  const attachment: PendingAttachment = {
    id: `voice-${recording.uri}`,
    uri: recording.uri,
    filename: voiceFilename(new Date(), mimeType),
    type: 'audio',
    mimeType,
    sizeBytes: recording.sizeBytes,
    audioAsVoice: true,
    durationMs: recording.durationMs,
  };
  return stageDraftUpload(threadId, attachment, context) ?? null;
}
