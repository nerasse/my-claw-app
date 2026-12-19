import { Platform, Vibration } from 'react-native';
import {
  deviceBridge,
  deviceEvents,
  VOICE_LEVEL_EVENT,
  VOICE_STATUS_EVENT,
  type VoiceLevelEvent,
  type VoiceRecording,
  type VoiceRecordingStatusEvent,
} from './nativeBridge';
import { ensureMicPermission, finishRecording } from './voice';
import { stageVoiceRecording, type VoiceDeliveryContext } from './voiceNotes';

export type VoiceCapturePhase = 'idle' | 'starting' | 'recording' | 'locked' | 'stopping';
type Intent = 'hold' | 'lock' | 'keep' | 'cancel';

export interface VoiceCaptureView {
  phase: VoiceCapturePhase;
  elapsedMs: number;
  levels: number[];
  warning: string | null;
}

const IDLE: VoiceCaptureView = { phase: 'idle', elapsedMs: 0, levels: [], warning: null };

interface Take {
  threadId: string;
  intent: Intent;
  ready: boolean;
  finishing: boolean;
  ended: boolean;
  phase: Exclude<VoiceCapturePhase, 'idle'>;
  elapsedMs: number;
  levels: number[];
  warning: string | null;
  context: VoiceDeliveryContext;
}

/**
 * The one recorder the app owns.
 *
 * A recording is a device-wide resource -- one MediaRecorder, one microphone -- and it belongs
 * to the conversation where it began, not to the composer that happens to be on screen. Keeping
 * the take here rather than in the composer is what makes a session switch leave it alone: the
 * other conversation's composer sees no recorder at all, the origin gets its take back with its
 * timer and controls, and a take that ends while the reader is elsewhere (or on the stop action
 * of the notification) still lands in the conversation that started it.
 */
let take: Take | null = null;
let activeView: VoiceCaptureView | null = null;
const subscriptions = new Set<() => void>();
const errorListeners = new Set<(threadId: string, message: string) => void>();
/** A take can be handed over twice by a racing native stop; the uri is the same recording. */
const delivered = new Set<string>();

function publish(): void {
  activeView = take
    ? {
        phase: take.phase,
        elapsedMs: take.elapsedMs,
        levels: take.levels,
        warning: take.warning,
      }
    : null;
  for (const listener of [...subscriptions]) listener();
}

export function subscribeVoiceCapture(listener: () => void): () => void {
  subscriptions.add(listener);
  return () => {
    subscriptions.delete(listener);
  };
}

export function voiceCaptureViewFor(threadId: string): VoiceCaptureView {
  return take && activeView && take.threadId === threadId ? activeView : IDLE;
}

export function voiceCaptureBusyElsewhere(threadId: string): boolean {
  return take !== null && take.threadId !== threadId;
}

export function isVoiceCaptureActive(threadId: string): boolean {
  return take !== null && take.threadId === threadId;
}

export function subscribeVoiceCaptureErrors(
  listener: (threadId: string, message: string) => void,
): () => void {
  errorListeners.add(listener);
  return () => {
    errorListeners.delete(listener);
  };
}

function reportError(threadId: string, message: string): void {
  for (const listener of [...errorListeners]) listener(threadId, message);
}

function reset(t: Take): void {
  t.ended = true;
  if (take !== t) return;
  take = null;
  publish();
}

function setPhase(t: Take, phase: Exclude<VoiceCapturePhase, 'idle'>): void {
  if (take !== t || t.ended) return;
  t.phase = phase;
  publish();
}

function deliverRecording(recording: VoiceRecording, threadId: string, context: VoiceDeliveryContext): void {
  if (delivered.has(recording.uri)) return;
  delivered.add(recording.uri);
  stageVoiceRecording(threadId, recording, context);
  if (recording.warning) reportError(threadId, recording.warning);
}

async function finishTake(t: Take): Promise<void> {
  if (!t.ready || t.finishing || t.ended) return;
  t.finishing = true;
  if (t.intent === 'cancel') {
    try {
      await deviceBridge.cancelRecording();
    } catch {
      if (!t.ended) reportError(t.threadId, 'Could not cancel recording.');
    } finally {
      reset(t);
    }
    return;
  }
  const outcome = await finishRecording();
  // A native stop event may have already handed the same take to its conversation.
  if (t.ended || take !== t) return;
  reset(t);
  if (outcome.ok) deliverRecording(outcome.recording, t.threadId, t.context);
  else if (outcome.reason === 'failed') reportError(t.threadId, 'Recording failed.');
}

export function beginVoiceCapture(threadId: string, context: VoiceDeliveryContext): boolean {
  if (take || !threadId) return false;
  const created: Take = {
    threadId,
    intent: 'hold',
    ready: false,
    finishing: false,
    ended: false,
    phase: 'starting',
    elapsedMs: 0,
    levels: [],
    warning: null,
    context,
  };
  take = created;
  publish();
  startTake(created).catch(() => {});
  return true;
}

async function startTake(t: Take): Promise<void> {
  const permission = await ensureMicPermission();
  if (t.ended || take !== t) return;
  if (permission !== 'granted') {
    if (t.intent !== 'cancel') {
      reportError(
        t.threadId,
        permission === 'blocked'
          ? 'Microphone blocked. Enable it in system settings.'
          : 'Microphone permission is needed to record.',
      );
    }
    reset(t);
    return;
  }
  // A release while the permission dialog was open is not a hands-free recording.
  if (t.intent === 'cancel' || t.intent === 'keep') {
    reset(t);
    return;
  }
  try {
    // iOS records the conversation in the native draft store; the call is a no-op elsewhere.
    if (Platform.OS === 'ios') deviceBridge.setRecordingContext(t.threadId);
    await deviceBridge.startRecording();
    t.ready = true;
    if (t.ended || take !== t) {
      await deviceBridge.cancelRecording().catch(() => {});
      return;
    }
    // Intent can change while the asynchronous native start is in flight.
    const intent = t.intent as Intent;
    if (intent === 'cancel' || intent === 'keep') {
      await finishTake(t);
      return;
    }
    Vibration.vibrate(12);
    setPhase(t, intent === 'lock' ? 'locked' : 'recording');
  } catch {
    if (!t.ended && (t.intent as Intent) !== 'cancel') reportError(t.threadId, 'Could not start recording.');
    reset(t);
  }
}

function endTake(threadId: string, intent: 'keep' | 'cancel'): void {
  const t = take;
  if (!t || t.threadId !== threadId || t.finishing || t.ended || t.intent === 'cancel' || t.intent === 'keep') return;
  t.intent = intent;
  setPhase(t, 'stopping');
  finishTake(t).catch(() => {});
}

export function moveVoiceCapture(threadId: string, dx: number, dy: number): void {
  const t = take;
  if (!t || t.threadId !== threadId || t.ended || t.intent !== 'hold') return;
  if (dx <= -90 && Math.abs(dx) >= Math.abs(dy)) {
    Vibration.vibrate(18);
    endTake(threadId, 'cancel');
  } else if (dy <= -70 && Math.abs(dy) > Math.abs(dx) * 1.4) {
    t.intent = 'lock';
    Vibration.vibrate(12);
    if (t.ready) setPhase(t, 'locked');
  }
}

export function releaseVoiceCapture(threadId: string): void {
  const t = take;
  if (!t || t.threadId !== threadId) return;
  if (t.intent === 'lock') return;
  // Lifted before the microphone was live: nothing was ever held, so this is a tap, not a take.
  if (!t.ready) {
    t.intent = 'cancel';
    return;
  }
  endTake(threadId, 'keep');
}

export function stopVoiceCapture(threadId: string): void {
  endTake(threadId, 'keep');
}

export function cancelVoiceCapture(threadId: string): void {
  endTake(threadId, 'cancel');
}

export function terminateVoiceCapture(threadId: string): void {
  const t = take;
  if (!t || t.threadId !== threadId) return;
  if (t.intent !== 'lock') endTake(threadId, 'cancel');
}

/**
 * The composer left the screen (or moved to another conversation) while a take was still held
 * by the finger. No gesture can finish it any more, so it is canceled; a locked take has no
 * finger to lose and keeps running for its conversation.
 */
export function abandonVoiceCapture(threadId: string): void {
  // Android's foreground service keeps an established take when the screen goes away; on the
  // web and iOS, leaving the composer is what releases the microphone.
  if (Platform.OS === 'android') return;
  const t = take;
  if (!t || t.threadId !== threadId || t.intent !== 'hold') return;
  if (t.phase !== 'starting' && t.phase !== 'recording') return;
  endTake(threadId, 'cancel');
}

export function canStartVoiceCapture(): boolean {
  return take === null;
}

// --- native events -------------------------------------------------------------------------

deviceEvents.addListener(VOICE_LEVEL_EVENT, (event: VoiceLevelEvent) => {
  const t = take;
  if (!t || t.ended) return;
  t.elapsedMs = event.elapsedMs;
  t.levels = [...t.levels.slice(-21), event.level];
  publish();
});

deviceEvents.addListener(VOICE_STATUS_EVENT, (event: VoiceRecordingStatusEvent) => {
  const t = take;
  if (event.state === 'warning') {
    if (t) {
      t.warning = event.warning ?? 'Microphone interrupted.';
      publish();
    }
    return;
  }
  const cancelled = t?.intent === 'cancel';
  const threadId = t?.threadId;
  const context = t?.context;
  if (t) reset(t);
  if (cancelled || !threadId || !context) return;
  if (event.recording) deliverRecording(event.recording, threadId, context);
  if (event.warning && event.warning !== event.recording?.warning) reportError(threadId, event.warning);
});

deviceEvents.addListener('claw:voice:interrupted', () => {
  const t = take;
  if (t) reset(t);
});

/** Test seam: module state outlives a render tree. */
export function clearVoiceCapture(): void {
  if (take) {
    take.ended = true;
    take = null;
  }
  delivered.clear();
  publish();
}
