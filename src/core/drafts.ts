import { connection } from './connection';
import { encodeDraftFileAdd, encodeDraftFileRemove, encodeDraftSet, type PendingFileFrame } from './protocol';
import type { PendingAttachment } from './upload';
import { sessionStore } from './sessions';

/**
 * What is typed but not sent yet, per conversation.
 *
 * It cannot live in the chat screen alone. On a phone the screen is unmounted whenever a page
 * covers it (Settings, Files, Archives), so a long message being written disappeared on the way
 * to check one thing. And the screen is not remounted between conversations, so a draft written
 * in one followed the reader into the next and could be sent there.
 *
 * The text is also the server's, so it follows the owner from the phone to the browser and back,
 * and survives a restart of either end -- the server's docs/draft-sync.md. Attachments do not:
 * they are local URIs and upload state, which mean nothing on another device.
 */
interface Draft {
  text: string;
  attachments: PendingAttachment[];
}

/** Same ceiling as the server. Past it the draft stays here rather than syncing truncated. */
const SYNC_TEXT_LIMIT = 64 * 1024;

/** One frame per pause in the typing, never one per keystroke. */
const SYNC_DELAY_MS = 500;

/**
 * What changed: the text, or the files staged beside it. A composer's chips are only its business
 * when the second comes in -- a text sync must not repaint a list it does not describe, from a
 * store that may be a frame behind the screen (2026-11-25: a chip staged here vanished while
 * another window was typing in the same conversation).
 */
export type DraftChange = 'text' | 'files';

type Listener = (threadId: string, change: DraftChange) => void;

const drafts = new Map<string, Draft>();
const listeners = new Set<Listener>();
/** What the server was last told, per thread: re-sending it would be a frame carrying no news. */
const synced = new Map<string, string>();
const pending = new Map<string, string>();
/**
 * Ids a message carried, per thread, for a while: an upload announced a beat late or a server
 * list that was read before the send must never stage the file back in the composer.
 */
const sentFiles = new Map<string, Map<string, number>>();
const SENT_FILE_TTL_MS = 10 * 60 * 1000;
let timer: ReturnType<typeof setTimeout> | undefined;

export function draftTextOf(threadId: string): string {
  return drafts.get(threadId)?.text ?? '';
}

export function draftAttachmentsOf(threadId: string): PendingAttachment[] {
  return drafts.get(threadId)?.attachments ?? [];
}

/**
 * The composer changed. Debounced, and silent when the text is what the server already holds, so
 * typing a long message costs a handful of frames and a reconnect costs none.
 */
export function queueDraftSync(threadId: string, text: string): void {
  if (!threadId) return;
  // The store holds the composer's live text, not a copy from the last unmount: every later
  // decision -- a page, a remote change, a remote clear -- compares against what is actually in
  // the field. Written on every keystroke, and it is one Map write with no IO.
  const existing = drafts.get(threadId);
  if (existing?.text !== text) {
    if (!text && !existing?.attachments.length) drafts.delete(threadId);
    else drafts.set(threadId, { text, attachments: existing?.attachments ?? [] });
  }
  // The drawer's one bit follows the composer itself, not the last listing: the server only knows
  // about a draft after the debounced frame, and the badge used to wait for a reconnect. A thread
  // with no row is a no-op, so a sub-agent's composer costs nothing here. A staged file counts:
  // three photos and no word is an unsent message too.
  sessionStore.setHasDraft(threadId, text !== '' || (drafts.get(threadId)?.attachments.length ?? 0) > 0);
  if (text.length > SYNC_TEXT_LIMIT) return;
  if ((synced.get(threadId) ?? '') === text) {
    pending.delete(threadId);
    return;
  }
  pending.set(threadId, text);
  if (timer) return;
  timer = setTimeout(flushDraftSync, SYNC_DELAY_MS);
}

function flushDraftSync(): void {
  timer = undefined;
  for (const [threadId, text] of pending) {
    synced.set(threadId, text);
    connection.send(encodeDraftSet(threadId, text)).catch(() => {});
  }
  pending.clear();
}

/**
 * Empties the whole draft: the text and every staged file.
 *
 * Cancelling the pending frame is the point: the server drops the draft when it accepts the
 * message, so a debounced `draft.set` from just before the send would land after it and put the
 * text back on every other device.
 */
export function clearDraft(threadId: string): void {
  drafts.delete(threadId);
  pending.delete(threadId);
  synced.set(threadId, '');
  sessionStore.setHasDraft(threadId, false);
}

/**
 * The words leave the composer when the send is tapped; the staged files do not.
 *
 * A send waits for its uploads, and that wait can outlive the screen (a page covering the chat
 * on a phone unmounts it) or the conversation the owner is looking at. Clearing the whole draft
 * here is what used to lose the chips from the store while they were still on screen, so the
 * unmount of that screen saved them back with no media id: a chip nothing could match to the
 * message it had just sent, left in the composer as a ghost (owner, 2026-12-20). The chips leave
 * when the message actually goes (removeDraftAttachments), from the store every window reads.
 */
export function clearDraftText(threadId: string): void {
  if (!threadId) return;
  const existing = drafts.get(threadId);
  const attachments = existing?.attachments ?? [];
  if (attachments.length > 0) drafts.set(threadId, { text: '', attachments });
  else drafts.delete(threadId);
  pending.delete(threadId);
  synced.set(threadId, '');
  sessionStore.setHasDraft(threadId, attachments.length > 0);
}

/**
 * The draft is abandoned without being sent: a slash command opened a page, or `/new` left the
 * thread. `clearDraft` cannot say so -- the server drops a draft when it accepts a message, and a
 * frame racing that clear would put the text back -- but nothing accepts a command.
 */
export function discardDraft(threadId: string): void {
  if (!threadId) return;
  clearDraft(threadId);
  connection.send(encodeDraftSet(threadId, '')).catch(() => {});
}

/**
 * A draft that arrived from the server -- a keystroke elsewhere, or the clear that follows a send.
 *
 * It replaces a local copy that is **not ahead** of the server, and nothing else. The local copy is
 * ahead when it holds text this device typed and the server has not acknowledged: the debounce is
 * still armed, or the text differs from what was last sent. Adopting then loses characters, and
 * adopting a clear then is worse: it either wiped newer typing or, refused by the screen while the
 * map believed it, let this device write the sent message back on the next save. That is how a
 * message sent from the web kept reappearing in the phone's composer.
 *
 * A clear (`text === ''`) of a copy that is not ahead is news and is adopted: the draft was sent or
 * thrown away somewhere else, and the owner is looking at a message that no longer exists.
 */
export function applyRemoteDraft(threadId: string, text: string): void {
  if (!threadId) return;
  // A change of ours has not left yet: whatever the page or the other window says was decided
  // before it, so it cannot be newer.
  if (pending.has(threadId)) return;
  const local = drafts.get(threadId)?.text ?? '';
  if (local && local !== (synced.get(threadId) ?? '')) return;
  synced.set(threadId, text);
  pending.delete(threadId);
  const existing = drafts.get(threadId);
  if (!text && !existing?.attachments.length) drafts.delete(threadId);
  else drafts.set(threadId, { text, attachments: existing?.attachments ?? [] });
  sessionStore.setHasDraft(threadId, text !== '' || (existing?.attachments.length ?? 0) > 0);
  for (const listener of listeners) listener(threadId, 'text');
}

/**
 * A draft carried by the frame that replaces a thread: a fresh open, or a reset. Same rule as a
 * live change -- a page is authoritative over what the server holds, never over text typed here
 * and not yet acknowledged.
 */
export function applyServerDraft(threadId: string, text: string): void {
  if (!threadId || !text) return;
  applyRemoteDraft(threadId, text);
}

export function rememberSentDraftFiles(threadId: string, ids: readonly string[]): void {
  if (!threadId || ids.length === 0) return;
  const now = Date.now();
  const sent = sentFiles.get(threadId) ?? new Map<string, number>();
  for (const id of ids) if (id) sent.set(id, now);
  sentFiles.set(threadId, sent);
}

function wasSentDraftFile(threadId: string, id: string): boolean {
  const sent = sentFiles.get(threadId);
  const ts = sent?.get(id);
  if (ts === undefined) return false;
  if (Date.now() - ts > SENT_FILE_TTL_MS) {
    sent!.delete(id);
    return false;
  }
  return true;
}

/** A chip built from the server's own copy: no local uri, and the server's thumb draws it. */
function chipOf(file: PendingFileFrame): PendingAttachment {
  return {
    id: file.id,
    mediaId: file.id,
    filename: file.filename,
    type: file.type,
    mimeType: file.mimeType,
    sizeBytes: file.sizeBytes,
    ...(file.audioAsVoice ? { audioAsVoice: true } : {}),
    ...(file.durationMs === undefined ? {} : { durationMs: file.durationMs }),
  };
}

/**
 * The files of a composer, as the server holds them.
 *
 * `merge` is for a page: it adds what this device did not know, and never removes -- a chip
 * uploaded here may simply have left before the page was built. `replace` is for the server's own
 * broadcast of the list, which is authoritative in both directions, and keeps only the chips whose
 * upload has not finished (no id yet, so the server has never heard of them).
 */
export function applyServerFiles(threadId: string, files: PendingFileFrame[], mode: 'merge' | 'replace'): void {
  if (!threadId) return;
  const current = drafts.get(threadId)?.attachments ?? [];
  const incoming = files.filter(file => !wasSentDraftFile(threadId, file.id));
  const known = new Set(current.map((chip) => chip.mediaId).filter((id): id is string => Boolean(id)));
  const next = mode === 'merge'
    ? [
        ...current.filter(chip => !chip.mediaId || !wasSentDraftFile(threadId, chip.mediaId)),
        ...incoming.filter((file) => !known.has(file.id)).map(chipOf),
      ]
    : [
        ...incoming.map((file) => current.find((chip) => chip.mediaId === file.id) ?? chipOf(file)),
        ...current.filter((chip) => !chip.mediaId),
      ];
  const text = drafts.get(threadId)?.text ?? '';
  if (!text && next.length === 0) drafts.delete(threadId);
  else drafts.set(threadId, { text, attachments: next });
  sessionStore.setHasDraft(threadId, text !== '' || next.length > 0);
  for (const listener of listeners) listener(threadId, 'files');
}

/**
 * The upload of a chip this composer already holds has finished.
 *
 * Written here, synchronously, before the announce leaves: the server answers an announce with
 * the authoritative list of the composer's files, and that list is applied by matching the server
 * id. A store that had not heard the id yet recognised nothing, so the broadcast arrived as "one
 * file you do not have" and the chip was rebuilt beside the local one -- the copy the owner then
 * deleted with its cross (2026-11-17).
 */
/**
 * The chip is in the store the moment it is staged, not at the next render.
 *
 * The upload announces itself at once, and the server answers with the list it holds. A store
 * that had not heard the chip yet recognised nothing in that answer, which is how the same chip
 * came back rebuilt beside the local one, or was dropped with the next empty list. The store is
 * the one list the composer mirrors, so staging it tells every mounted screen for the thread.
 */
export function stageDraftAttachment(threadId: string, attachment: PendingAttachment): void {
  if (!threadId) return;
  const existing = drafts.get(threadId);
  const current = existing?.attachments ?? [];
  const next = current.some(chip => chip.id === attachment.id)
    ? current.map(chip => (chip.id === attachment.id ? attachment : chip))
    : [...current, attachment];
  drafts.set(threadId, { text: existing?.text ?? '', attachments: next });
  sessionStore.setHasDraft(threadId, true);
  notifyFiles(threadId);
}

/** The upload answered: the chip takes the server id, and the screen sees it with its download. */
export function markDraftUploaded(threadId: string, chipId: string, mediaId: string): void {
  const current = drafts.get(threadId)?.attachments ?? [];
  if (!current.some(chip => chip.id === chipId && chip.mediaId !== mediaId)) return;
  const next = current.map(chip => (chip.id === chipId ? { ...chip, mediaId } : chip));
  drafts.set(threadId, { text: drafts.get(threadId)?.text ?? '', attachments: next });
  notifyFiles(threadId);
}

/**
 * The chips a message carried leave the thread's draft, wherever its send finished.
 *
 * This is the store the composer mirrors, not a setState on the screen that started the send:
 * that screen may be gone (remounted after a page, or showing another conversation by the time
 * the upload lands), and its closure would have cleared nothing -- leaving the chip staged in the
 * composer of the screen that replaced it (owner, 2026-12-20). Matching the media id too catches
 * a chip the server's list rebuilt beside the one that was staged. Every mounted composer for
 * the thread is told, and one for another thread ignores the notification.
 */
export function removeDraftAttachments(threadId: string, ids: readonly string[]): void {
  if (!threadId || ids.length === 0) return;
  const existing = drafts.get(threadId);
  if (!existing?.attachments.length) return;
  const next = existing.attachments.filter(
    chip => !ids.includes(chip.id) && !(chip.mediaId !== undefined && ids.includes(chip.mediaId)),
  );
  if (next.length === existing.attachments.length) return;
  if (!existing.text && next.length === 0) drafts.delete(threadId);
  else drafts.set(threadId, { text: existing.text, attachments: next });
  sessionStore.setHasDraft(threadId, existing.text !== '' || next.length > 0);
  notifyFiles(threadId);
}

function notifyFiles(threadId: string): void {
  for (const listener of [...listeners]) listener(threadId, 'files');
}

/** Stages an uploaded file on the server, so the chip follows the owner to another device. */
export function announceDraftFile(threadId: string, mediaId: string, voice?: { audioAsVoice?: boolean; durationMs?: number }): void {
  connection.send(encodeDraftFileAdd(threadId, mediaId, voice)).catch(() => {});
}

/** The chip left this composer: the server forgets it, the bytes are removed separately. */
export function forgetDraftFile(threadId: string, mediaId: string): void {
  connection.send(encodeDraftFileRemove(threadId, mediaId)).catch(() => {});
}

export function onRemoteDraft(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Module state outlives a render tree, so a test would inherit the previous one's draft. */
export function clearAllDrafts(): void {
  drafts.clear();
  synced.clear();
  pending.clear();
  sentFiles.clear();
  if (timer) clearTimeout(timer);
  timer = undefined;
}
