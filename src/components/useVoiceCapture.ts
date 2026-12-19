import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react';
import type { DeviceInfo } from '../core/device';
import {
  abandonVoiceCapture,
  beginVoiceCapture,
  canStartVoiceCapture,
  cancelVoiceCapture,
  isVoiceCaptureActive,
  moveVoiceCapture,
  releaseVoiceCapture,
  stopVoiceCapture,
  subscribeVoiceCapture,
  subscribeVoiceCaptureErrors,
  terminateVoiceCapture,
  voiceCaptureBusyElsewhere,
  voiceCaptureViewFor,
} from '../core/voiceCapture';

export interface VoiceCaptureOptions {
  /** The conversation the microphone belongs to. */
  threadId: string;
  mediaBase: string;
  deviceInfo: DeviceInfo | null;
  onError: (message: string) => void;
  onActiveChange?: (active: boolean) => void;
}

/**
 * The recorder as the composer sees it: this conversation's take, or the idle microphone.
 *
 * The take itself lives in `core/voiceCapture`, device-wide, so another conversation's recording
 * leaves this composer untouched and this conversation's take is still here when the reader
 * comes back.
 */
export function useVoiceCapture({ threadId, mediaBase, deviceInfo, onError, onActiveChange }: VoiceCaptureOptions) {
  const context = useRef({ mediaBase, deviceInfo });
  context.current = { mediaBase, deviceInfo };
  const getView = useCallback(() => voiceCaptureViewFor(threadId), [threadId]);
  const view = useSyncExternalStore(subscribeVoiceCapture, getView);
  const getBusyElsewhere = useCallback(() => voiceCaptureBusyElsewhere(threadId), [threadId]);
  const busyElsewhere = useSyncExternalStore(subscribeVoiceCapture, getBusyElsewhere);

  const errorRef = useRef(onError);
  errorRef.current = onError;
  useEffect(
    () =>
      subscribeVoiceCaptureErrors((origin, message) => {
        if (origin === threadId) errorRef.current(message);
      }),
    [threadId],
  );

  const active = view.phase !== 'idle';
  const previousActive = useRef(active);
  const activeChangeRef = useRef(onActiveChange);
  activeChangeRef.current = onActiveChange;
  useEffect(() => {
    if (previousActive.current === active) return;
    previousActive.current = active;
    activeChangeRef.current?.(active);
  }, [active]);

  useEffect(() => () => abandonVoiceCapture(threadId), [threadId]);

  const begin = useCallback(() => {
    beginVoiceCapture(threadId, context.current);
  }, [threadId]);
  const move = useCallback((dx: number, dy: number) => moveVoiceCapture(threadId, dx, dy), [threadId]);
  const release = useCallback(() => releaseVoiceCapture(threadId), [threadId]);
  const stop = useCallback(() => stopVoiceCapture(threadId), [threadId]);
  const cancel = useCallback(() => cancelVoiceCapture(threadId), [threadId]);
  const terminate = useCallback(() => terminateVoiceCapture(threadId), [threadId]);

  return {
    phase: view.phase,
    elapsedMs: view.elapsedMs,
    levels: view.levels,
    warning: view.warning,
    busyElsewhere,
    begin,
    move,
    release,
    stop,
    cancel,
    terminate,
    canStart: canStartVoiceCapture,
  };
}

/** Whether this conversation owns the active take: the composer hides its field for it. */
export function useVoiceCaptureActive(threadId: string | undefined): boolean {
  const getActive = useCallback(
    () => (threadId === undefined ? false : isVoiceCaptureActive(threadId)),
    [threadId],
  );
  return useSyncExternalStore(subscribeVoiceCapture, getActive);
}
