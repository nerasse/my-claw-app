/// <reference lib="dom" />
// The DOM lib is referenced here rather than in tsconfig: a global `window` would let native
// code compile against APIs the phone does not have.
import { useEffect, useState } from 'react';
import { pastedName } from './fileDrop.web';
import { readLocalUri } from './dataUri';
import type { NotificationChannelsState } from './protocol';

/**
 * Web implementation of the single native door (see nativeBridge.ts).
 *
 * The interface is identical, so nothing above this file knows which platform it runs on.
 * What the Android foreground service does natively, this does with a WebSocket, localStorage
 * and DOM APIs. Phase 0 covers the socket, prefs and identity; everything else rejects with a
 * named error rather than resolving a lie.
 */

export interface DeviceInfoNative {
  deviceId: string;
  token: string;
}

export interface DeviceCapabilities {
  wssConnection: boolean;
}

export interface PickedFile {
  uri: string;
  name: string;
  type: string;
  size: number;
}

export interface VoiceRecording {
  uri: string;
  durationMs: number;
  sizeBytes: number;
  /** The encoder's actual container, used to name and serve the upload correctly. */
  mimeType?: string;
  warning?: string;
  interrupted?: boolean;
}

export interface CurrentLocationNative {
  latitude: number;
  longitude: number;
  accuracyMeters: number;
  capturedAt: string;
  altitudeMeters?: number;
  headingDegrees?: number;
  speedMetersPerSecond?: number;
}

/**
 * The IME as the platform sees it. A browser has none of its own: the stub answers "down, no
 * height", which is the same thing the native module answers with the keyboard dismissed.
 */
export interface KeyboardStateNative {
  visible: boolean;
  height: number;
}

export interface VoiceLevelEvent {
  level: number;
  elapsedMs: number;
}

export interface VoicePlaybackEvent {
  uri: string | null;
  playing: boolean;
  positionMs: number;
  durationMs: number;
}

export interface VoiceRecordingStatusEvent {
  state: 'warning' | 'stopped' | 'interrupted';
  warning?: string;
  recording?: VoiceRecording;
}

/** Which of the two notification sounds a choice belongs to: the ordinary one, or the ring. */
export type NotificationUsage = 'ordinary' | 'ring';

/** See nativeBridge.ts: notification sounds are an Android setting, the browser has no choice. */
export type NotificationSoundChoice =
  | { kind: 'default' }
  | { kind: 'silent' }
  | { kind: 'uri'; uri: string; name: string };

export interface NotificationSoundsNative {
  ordinary: NotificationSoundChoice;
  ring: NotificationSoundChoice;
  channels: { ordinary: string; ring: string };
}

/** An audio file copied into the app; a browser never imports one. */
export interface ImportedSoundNative {
  uri: string;
  name: string;
  size: number;
}

export const VOICE_LEVEL_EVENT = 'claw:voice:level';
export const VOICE_STATUS_EVENT = 'claw:voice:status';
export const VOICE_PLAYBACK_EVENT = 'claw:voice:playback';
export const TRANSFER_PROGRESS_EVENT = 'claw:transfer:progress';

export interface TransferProgress {
  id: string;
  bytes: number;
  total: number;
}

type Listener = (payload: never) => void;

/** DeviceEventEmitter is a react-native module with no react-native-web equivalent. */
class WebEventEmitter {
  private listeners = new Map<string, Set<Listener>>();

  addListener(event: string, cb: Listener): { remove: () => void } {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(cb);
    return { remove: () => set?.delete(cb) };
  }

  emit(event: string, payload: unknown): void {
    this.listeners.get(event)?.forEach(cb => (cb as (p: unknown) => void)(payload));
  }
}

export const deviceEvents = new WebEventEmitter();

export function onTransferProgress(cb: (progress: TransferProgress) => void): () => void {
  const sub = deviceEvents.addListener(TRANSFER_PROGRESS_EVENT, cb as Listener);
  return () => sub.remove();
}

export function useTransferProgress(transferId: string | null): TransferProgress | null {
  const [progress, setProgress] = useState<TransferProgress | null>(null);
  useEffect(() => {
    if (!transferId) {
      setProgress(null);
      return;
    }
    return onTransferProgress(p => {
      if (p.id === transferId) setProgress(p);
    });
  }, [transferId]);
  return progress;
}

export interface DeviceBridgeNative {
  connect(url: string): void;
  disconnect(): void;
  sendMessage(text: string): Promise<boolean>;
  pendingCount(): Promise<number>;
  clearOutbox(): Promise<void>;
  getConnectionState(): Promise<string>;
  getDeviceInfo(): Promise<DeviceInfoNative>;
  /** A browser cannot adopt a token: pairing hands it a cookie. Always false here. */
  adoptCredentials(deviceId: string, token: string): Promise<boolean>;
  setActiveServer(server: string): Promise<void>;
  forgetServer(server: string): Promise<void>;
  reloadApp(): void;
  getCapabilities(): Promise<DeviceCapabilities>;
  getCurrentLocation(): Promise<CurrentLocationNative>;
  prefsGetAll(): Promise<Record<string, string>>;
  prefsSet(key: string, value: string | null): Promise<void>;
  getExitInfo(): Promise<{
    versionName: string;
    exits: { reason: string; at: number; status: number; description: string }[];
  }>;
  getAppVersion(): Promise<string>;
  getAppVersionCode(): Promise<number>;
  appStore(): Promise<string>;
  getNetworkType(): Promise<string>;
  canInstallApk(): Promise<boolean>;
  openUnknownSourcesSettings(): void;
  downloadApk(url: string, transferId: string, version: string, expectedSize: number): Promise<void>;
  installStagedApk(): Promise<void>;
  stagedApkInfo(): Promise<{ staged: boolean; size: number; version: string }>;
  clearStagedApk(): Promise<void>;
  keyboardVisible(): Promise<KeyboardStateNative>;
  stagedApkJournal(): Promise<string>;
  drainInstallResult(): void;
  cancelNotification(id: number): Promise<void>;
  /**
   * A browser has no per-app notification sound to offer: the platform decides, so every entry
   * point here resolves the empty answer (null, or nothing) rather than pretending otherwise.
   */
  getNotificationSounds(): Promise<NotificationSoundsNative | null>;
  /** See nativeBridge.ts: a browser holds no Android channel to report. */
  getNotificationChannelState(): Promise<NotificationChannelsState | null>;
  pickNotificationSound(
    usage: NotificationUsage,
    source: 'system' | 'file' | 'silent',
  ): Promise<NotificationSoundsNative | null>;
  previewNotificationSound(usage: NotificationUsage): Promise<void>;
  resetNotificationSound(usage: NotificationUsage): Promise<NotificationSoundsNative | null>;
  listImportedSounds(): Promise<ImportedSoundNative[]>;
  deleteImportedSound(uri: string): Promise<NotificationSoundsNative | null>;
  pickFile(): Promise<PickedFile[]>;
  clipboardHasImage(): Promise<boolean>;
  clipboardImage(): Promise<PickedFile | null>;
  prepareFile(uri: string): Promise<{ uri: string; name: string; size: number }>;
  uploadFile(
    uri: string,
    url: string,
    filename: string,
    type: string,
    threadId: string,
    transferId: string,
  ): Promise<{ status: number; body: string }>;
  downloadFile(
    url: string,
    filename: string,
    toGallery: boolean,
    transferId: string,
  ): Promise<{ path: string }>;
  cacheFile(
    url: string,
    filename: string,
    transferId: string,
  ): Promise<{ uri: string; name: string; size: number }>;
  saveFile(url: string, filename: string, transferId: string): Promise<{ path: string } | null>;
  startRecording(): Promise<string>;
  stopRecording(): Promise<VoiceRecording | null>;
  cancelRecording(): Promise<void>;
  /** `rate` is the speed (1 = normal); the pitch is kept. */
  playAudio(uri: string, rate: number): Promise<void>;
  /** Applies to the note playing now, and to a paused one when it resumes. */
  setPlaybackRate(rate: number): Promise<void>;
  pausePlayback(): Promise<void>;
  seekPlayback(positionMs: number): Promise<void>;
  stopPlayback(): Promise<void>;
}

const PREFS_PREFIX = 'claw:pref:';
const RECONNECT_MIN_MS = 1000;
/** Under this, a connection never really worked: it counts as a failed attempt for the backoff. */
const MIN_HEALTHY_MS = 5000;
const RECONNECT_MAX_MS = 30000;
/** How often a socket that claims to be open is asked to prove it. */
const HEARTBEAT_MS = 25000;
const OUTBOX_KEY = 'claw:outbox';
/** The ceiling ClawConnectionService uses, so both surfaces fail the same way. */
const OUTBOX_CAPACITY = 200;

/** A queued frame and when it was queued: staleness is a property of the frame, not of the queue. */
interface QueuedFrame {
  text: string;
  at: number;
}

function isQueuedFrame(entry: unknown): entry is QueuedFrame {
  if (typeof entry !== 'object' || entry === null) return false;
  const candidate = entry as { text?: unknown; at?: unknown };
  return typeof candidate.text === 'string' && typeof candidate.at === 'number';
}

/**
 * Frames that name a run, a sheet or a prompt that was live when they were typed. Replayed later
 * they act on whatever holds that place now, which is worse than not sending them at all.
 */
const PERISHABLE = ['chat.stop', 'chat.continue', 'approval.response', 'undo.choose', 'undo.cancel'];
const PERISHABLE_MS = 60_000;

function isPerishable(text: string): boolean {
  try {
    const parsed: unknown = JSON.parse(text);
    const type = (parsed as { type?: unknown } | null)?.type;
    return typeof type === 'string' && PERISHABLE.includes(type);
  } catch {
    return false;
  }
}

/** Mirrors ClawConnectionService: one socket, an outbox, exponential backoff, state events. */
class WebConnection {
  private socket: WebSocket | null = null;
  private url = '';
  private outbox: QueuedFrame[] = [];
  /** The stored queue is read once, not once per `connect()`. */
  private restored = false;
  private state = 'idle';
  private attempt = 0;
  /** When the live socket opened, 0 when none did. A short life is a failure, not a success. */
  private openedAt = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private wanted = false;
  private lifecycleBound = false;
  /** Bumped on every open, so a superseded socket's callbacks can be ignored. */
  private generation = 0;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  /** Pings sent since the last pong. Two means the peer stopped answering. */
  private unanswered = 0;

  connect(url: string): void {
    this.url = url;
    this.wanted = true;
    this.restoreOutbox();
    this.watchLifecycle();
    this.open();
  }

  /**
   * A phone browser freezes a backgrounded tab and the socket dies with it, which is why the
   * client came back to a "disconnected" banner after switching apps. Nothing can hold that
   * connection open (only the native app has a foreground service), so the answer is to notice
   * the return immediately: on visibility or network coming back, the backoff is dropped and a
   * reconnect happens now rather than up to thirty seconds later.
   */
  private watchLifecycle(): void {
    if (this.lifecycleBound) return;
    this.lifecycleBound = true;

    const revive = (): void => {
      if (!this.wanted) return;
      if (this.socket && this.socket.readyState <= WebSocket.OPEN) return;
      this.attempt = 0;
      if (this.retryTimer) {
        clearTimeout(this.retryTimer);
        this.retryTimer = null;
      }
      this.open();
    };

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') revive();
    });
    window.addEventListener('online', revive);
    window.addEventListener('pageshow', revive);
  }

  disconnect(): void {
    this.wanted = false;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    this.stopHeartbeat();
    this.socket?.close();
    this.socket = null;
    this.setState('disconnected');
  }

  send(text: string): boolean {
    if (this.socket?.readyState === WebSocket.OPEN) {
      this.socket.send(text);
      return true;
    }
    // Same ceiling as ClawConnectionService, and the same answer past it: false, so the composer
    // marks the bubble failed instead of pretending a frame is on its way. An unbounded queue in
    // localStorage ends at the quota, where every write starts failing at once.
    if (this.outbox.length >= OUTBOX_CAPACITY) return false;
    this.outbox.push({ text, at: Date.now() });
    this.persistOutbox();
    deviceEvents.emit('claw:ws:outbox', { pending: this.outbox.length });
    return true;
  }

  pending(): number {
    return this.outbox.length;
  }

  clearOutbox(): void {
    this.outbox = [];
    this.persistOutbox();
    deviceEvents.emit('claw:ws:outbox', { pending: 0 });
  }

  /**
   * The queue outlives the tab, because that is the case it exists for: a message written with no
   * connection, then a reload or a browser that reclaimed the page, and `send()` had already told
   * the composer it was on its way.
   */
  private persistOutbox(): void {
    try {
      if (this.outbox.length === 0) localStorage.removeItem(OUTBOX_KEY);
      else localStorage.setItem(OUTBOX_KEY, JSON.stringify(this.outbox));
    } catch {
      // Private mode, or a full quota: the queue stays in memory, as it was before.
    }
  }

  /**
   * Read once per page, like the native service reads it once per process. It used to run on every
   * `connect()` -- and `connect()` runs again on a server address change or a re-login -- so the
   * stored frames were prepended to a queue that already held them, and the same message was sent
   * as many times as the tab had reconnected.
   */
  private restoreOutbox(): void {
    if (this.restored) return;
    this.restored = true;
    try {
      const stored = localStorage.getItem(OUTBOX_KEY);
      if (!stored) return;
      const parsed: unknown = JSON.parse(stored);
      if (!Array.isArray(parsed)) return;
      const frames = parsed
        // `at: 0` for a bare string: written by a version that did not stamp them, so it is old,
        // which is the right reading for deciding what has gone stale.
        .map((entry): QueuedFrame | null =>
          typeof entry === 'string'
            ? { text: entry, at: 0 }
            : isQueuedFrame(entry)
              ? entry
              : null,
        )
        .filter((entry): entry is QueuedFrame => entry !== null);
      // Ahead of anything queued since the page loaded: they were typed first.
      this.outbox = [...frames, ...this.outbox].slice(0, OUTBOX_CAPACITY);
      this.persistOutbox();
      if (this.outbox.length > 0) {
        deviceEvents.emit('claw:ws:outbox', { pending: this.outbox.length });
      }
    } catch {
      localStorage.removeItem(OUTBOX_KEY);
    }
  }

  currentState(): string {
    return this.state;
  }

  private open(): void {
    if (!this.wanted) return;
    this.setState('connecting');
    // A connect while one is already live replaces it. Without this the old socket stayed open,
    // kept delivering frames into the same bus, and its retry loop fought the new one. The
    // native service has carried this guard from the start; the web port had not.
    const previous = this.socket;
    this.socket = null;
    previous?.close(1000, 'reconnecting');
    const generation = ++this.generation;
    const socket = new WebSocket(this.url);
    this.socket = socket;

    socket.onopen = () => {
      if (generation !== this.generation) {
        socket.close(1000, 'superseded');
        return;
      }
      // Deliberately not resetting the backoff here: an open socket is not yet a working one. The
      // reset happens on close, and only for a connection that lived long enough to count.
      this.openedAt = Date.now();
      this.setState('connected');
      this.drain();
      this.startHeartbeat();
    };
    socket.onmessage = event => {
      if (generation !== this.generation) return;
      const text = String(event.data);
      // Read before anything else and not forwarded: the pong answers the transport, not the app.
      if (text.includes('"pong"')) {
        this.notePong();
        if (text === '{"type":"pong"}') return;
      }
      deviceEvents.emit('claw:ws:message', { text });
    };
    socket.onclose = () => {
      if (this.socket !== socket) return;
      this.socket = null;
      this.stopHeartbeat();
      // A connection that died as soon as it opened never worked, whatever its close code says, so
      // the backoff has to keep growing. Resetting on open is what turned a server closing on
      // connect (it used to evict the previous socket of a device, and two tabs of one browser are
      // one device) into a reconnect every single second, forever.
      if (this.openedAt !== 0 && Date.now() - this.openedAt >= MIN_HEALTHY_MS) this.attempt = 0;
      this.openedAt = 0;
      this.setState('disconnected');
      this.scheduleRetry();
    };
    socket.onerror = () => {
      socket.close();
    };
  }

  /**
   * A browser cannot send a WebSocket ping from JS, and a socket killed by a NAT timeout or a
   * VPN switch stays `OPEN` forever: the page said "connected" while every frame fell in a hole.
   *
   * Draining was the first answer and it does not work. Fifteen bytes handed to a socket whose
   * peer is gone still reach the kernel buffer, `bufferedAmount` falls back to zero on the next
   * tick, and the check passes forever. So the ping is answered now (`pong`, server side), and
   * what is counted is the reply: two pings with no answer between them and the link is gone.
   */
  private startHeartbeat(): void {
    this.stopHeartbeat();
    this.unanswered = 0;
    this.heartbeatTimer = setInterval(() => {
      const socket = this.socket;
      if (!socket || socket.readyState !== WebSocket.OPEN) return;
      if (this.unanswered >= 2) {
        this.unanswered = 0;
        socket.close(4000, 'no pong');
        return;
      }
      this.unanswered += 1;
      socket.send(JSON.stringify({ type: 'ping' }));
    }, HEARTBEAT_MS);
  }

  /** The peer answered: whatever the socket claims, this link carried a frame both ways. */
  private notePong(): void {
    this.unanswered = 0;
  }

  private stopHeartbeat(): void {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = null;
  }

  private drain(): void {
    const queued = this.outbox;
    this.outbox = [];
    const now = Date.now();
    queued.forEach(entry => {
      // A stop, an approval or an undo only means anything to the run that was live when it was
      // typed. Sent on a reconnect an hour later it lands on whatever is running now: a stop that
      // kills an unrelated answer, or a decision on a sheet that timed out long ago.
      if (isPerishable(entry.text) && now - entry.at > PERISHABLE_MS) return;
      this.send(entry.text);
    });
    this.persistOutbox();
    deviceEvents.emit('claw:ws:outbox', { pending: this.outbox.length });
  }

  private scheduleRetry(): void {
    if (!this.wanted || this.retryTimer) return;
    const delay = Math.min(RECONNECT_MAX_MS, RECONNECT_MIN_MS * 2 ** this.attempt);
    this.attempt += 1;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      this.open();
    }, delay);
  }

  private setState(state: string): void {
    this.state = state;
    deviceEvents.emit('claw:ws:state', { state, pending: this.outbox.length });
  }
}

const connection = new WebConnection();

/** Phase 0 identity: whatever the pairing flow will later store, read from localStorage. */
function readDeviceInfo(): DeviceInfoNative {
  return {
    deviceId: localStorage.getItem('claw:deviceId') ?? '',
    token: localStorage.getItem('claw:token') ?? '',
  };
}

/** Emits the same progress events the native transfers do, so the UI needs no branch. */
function emitTransfer(id: string, bytes: number, total: number): void {
  deviceEvents.emit(TRANSFER_PROGRESS_EVENT, { id, bytes, total });
}

/**
 * Uploads with XMLHttpRequest rather than fetch: fetch has no upload progress event, and a
 * composer that shows nothing while a 40 MB video crawls is what the native side exists to avoid.
 */
function uploadWithProgress(
  blob: Blob,
  url: string,
  headers: Record<string, string>,
  transferId: string,
): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open('POST', url, true);
    // Same-origin: the session cookie rides along and no credential is built by hand.
    request.withCredentials = true;
    for (const [name, value] of Object.entries(headers)) request.setRequestHeader(name, value);
    request.upload.onprogress = event => emitTransfer(transferId, event.loaded, event.total || blob.size);
    request.onload = () => {
      emitTransfer(transferId, blob.size, blob.size);
      resolve({ status: request.status, body: request.responseText });
    };
    request.onerror = () => reject(new Error('upload failed'));
    request.onabort = () => reject(new Error('upload aborted'));
    request.send(blob);
  });
}

/** Streams a download so the progress bar is real, and hands back the bytes as a blob. */
async function fetchWithProgress(url: string, transferId: string): Promise<Blob> {
  const response = await fetch(url, { credentials: 'same-origin' });
  if (!response.ok) throw new Error(`download failed: HTTP ${response.status}`);
  const total = Number(response.headers.get('content-length') ?? 0);
  if (!response.body) return response.blob();

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      received += value.byteLength;
      emitTransfer(transferId, received, total || received);
    }
  }
  emitTransfer(transferId, received, total || received);
  return new Blob(chunks as BlobPart[], {
    type: response.headers.get('content-type') ?? 'application/octet-stream',
  });
}

/** The browser's own "save as": an anchor click, which is the only portable trigger. */
function saveBlob(blob: Blob, filename: string): void {
  const href = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = href;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  // Revoking immediately cancels the download in Firefox; one tick is enough.
  setTimeout(() => URL.revokeObjectURL(href), 10_000);
}

interface Recording {
  recorder: MediaRecorder;
  stream: MediaStream;
  context: AudioContext;
  chunks: BlobPart[];
  startedAt: number;
  levelTimer: ReturnType<typeof setInterval> | null;
  stoppedAt: number | null;
  cancelled: boolean;
  error: Error | null;
  finished: Promise<void>;
  finish: () => void;
  result: Promise<VoiceRecording | null> | null;
}

let recording: Recording | null = null;
let startingRecording: object | null = null;
let player: HTMLAudioElement | null = null;
let playerUri: string | null = null;

const WEB_RECORDING_TYPES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/ogg'];

function recordingMimeType(): string | undefined {
  if (typeof MediaRecorder.isTypeSupported !== 'function') return undefined;
  return WEB_RECORDING_TYPES.find(type => MediaRecorder.isTypeSupported(type));
}

function emitPlayback(playing: boolean): void {
  deviceEvents.emit(VOICE_PLAYBACK_EVENT, {
    uri: playerUri,
    playing,
    positionMs: Math.round((player?.currentTime ?? 0) * 1000),
    durationMs: Number.isFinite(player?.duration ?? NaN) ? Math.round((player?.duration ?? 0) * 1000) : 0,
  });
}

async function startWebRecording(): Promise<string> {
  if (recording || startingRecording) throw new Error('Recording already active');
  if (!navigator.mediaDevices?.getUserMedia) {
    // An insecure origin has no mediaDevices, even before asking for permission.
    throw new Error('NO_MIC_PERMISSION');
  }
  const request = {};
  startingRecording = request;
  let stream: MediaStream | null = null;
  let context: AudioContext | null = null;
  let current: Recording | null = null;

  try {
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      throw new Error('NO_MIC_PERMISSION');
    }
    if (startingRecording !== request) throw new Error('Recording cancelled');

    context = new AudioContext();
    const analyser = context.createAnalyser();
    analyser.fftSize = 1024;
    context.createMediaStreamSource(stream).connect(analyser);
    const samples = new Uint8Array(analyser.fftSize);
    const preferredMimeType = recordingMimeType();
    const recorder = preferredMimeType
      ? new MediaRecorder(stream, { mimeType: preferredMimeType })
      : new MediaRecorder(stream);
    let resolveFinished = (): void => {};
    const finished = new Promise<void>(resolve => { resolveFinished = resolve; });
    let released = false;
    const active: Recording = {
      recorder, stream, context, chunks: [], startedAt: Date.now(), levelTimer: null,
      stoppedAt: null, cancelled: false, error: null, finished, result: null,
      finish: () => {
        if (released) return;
        released = true;
        active.stoppedAt ??= Date.now();
        recorder.ondataavailable = null;
        recorder.onstop = null;
        recorder.onerror = null;
        releaseRecordingResources(active.stream, active.context, active.levelTimer);
        resolveFinished();
      },
    };
    current = active;
    recorder.ondataavailable = event => {
      if (event.data.size > 0) active.chunks.push(event.data);
    };
    recorder.onstop = active.finish;
    recorder.onerror = () => {
      active.error = new Error('Recording failed');
      active.finish();
    };
    recorder.start(1000);

    // Match the native waveform's roughly 16 Hz refresh rate.
    active.levelTimer = setInterval(() => {
      analyser.getByteTimeDomainData(samples);
      let sum = 0;
      for (const sample of samples) {
        const centred = (sample - 128) / 128;
        sum += centred * centred;
      }
      const rms = Math.sqrt(sum / samples.length);
      deviceEvents.emit(VOICE_LEVEL_EVENT, {
        level: Math.min(1, rms * 3),
        elapsedMs: Date.now() - active.startedAt,
      });
    }, 62);

    recording = active;
    return 'recording';
  } catch (error) {
    if (current) discardWebRecording(current);
    else releaseRecordingResources(stream, context, null);
    throw error;
  } finally {
    if (startingRecording === request) startingRecording = null;
  }
}

function releaseRecordingResources(
  stream: MediaStream | null,
  context: AudioContext | null,
  levelTimer: ReturnType<typeof setInterval> | null,
): void {
  if (levelTimer !== null) clearInterval(levelTimer);
  stream?.getTracks().forEach(track => track.stop());
  context?.close().catch(() => {});
}

function discardWebRecording(current: Recording): void {
  current.cancelled = true;
  current.chunks.length = 0;
  try {
    if (current.recorder.state !== 'inactive') current.recorder.stop();
  } catch {
    // A failed stop must not prevent releasing the microphone.
  } finally {
    current.finish();
  }
}

async function finishWebRecording(current: Recording): Promise<VoiceRecording | null> {
  try {
    current.stoppedAt ??= Date.now();
    if (current.recorder.state === 'inactive') current.finish();
    else current.recorder.stop();
    await current.finished;
    if (current.cancelled) return null;
    if (current.error) throw current.error;

    const mimeType = current.recorder.mimeType || 'audio/webm';
    const blob = new Blob(current.chunks, { type: mimeType });
    if (blob.size === 0) return null;
    return {
      uri: URL.createObjectURL(blob),
      durationMs: current.stoppedAt - current.startedAt,
      sizeBytes: blob.size,
      mimeType,
    };
  } finally {
    current.finish();
    if (recording === current) recording = null;
  }
}

function stopWebRecording(): Promise<VoiceRecording | null> {
  const current = recording;
  if (!current) {
    startingRecording = null;
    return Promise.resolve(null);
  }
  current.result ??= finishWebRecording(current);
  return current.result;
}

export const deviceBridge: DeviceBridgeNative = {
  connect: url => connection.connect(url),
  disconnect: () => connection.disconnect(),
  sendMessage: text => Promise.resolve(connection.send(text)),
  pendingCount: () => Promise.resolve(connection.pending()),
  clearOutbox: () => {
    connection.clearOutbox();
    return Promise.resolve();
  },
  getConnectionState: () => Promise.resolve(connection.currentState()),
  // A browser holds no credential to adopt: pairing hands it a cookie, never a token.
  adoptCredentials: () => Promise.resolve(false),
  // A browser is on the server that serves it: there is no other to switch to.
  setActiveServer: () => Promise.resolve(),
  forgetServer: () => Promise.resolve(),
  reloadApp: () => {},
  getDeviceInfo: () => Promise.resolve(readDeviceInfo()),
  getCapabilities: () =>
    Promise.resolve({
      wssConnection: true,
    }),
  getCurrentLocation: () =>
    new Promise((resolve, reject) => {
      if (!navigator.geolocation) {
        reject(new Error('Geolocation unavailable'));
        return;
      }
      navigator.geolocation.getCurrentPosition(
        position =>
          resolve({
            latitude: position.coords.latitude,
            longitude: position.coords.longitude,
            accuracyMeters: position.coords.accuracy,
            capturedAt: new Date(position.timestamp).toISOString(),
            altitudeMeters: position.coords.altitude ?? undefined,
            headingDegrees: position.coords.heading ?? undefined,
            speedMetersPerSecond: position.coords.speed ?? undefined,
          }),
        error => reject(new Error(error.message)),
        { enableHighAccuracy: true, timeout: 10000 },
      );
    }),
  prefsGetAll: () => {
    const out: Record<string, string> = {};
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key?.startsWith(PREFS_PREFIX)) {
        out[key.slice(PREFS_PREFIX.length)] = localStorage.getItem(key) ?? '';
      }
    }
    return Promise.resolve(out);
  },
  prefsSet: (key, value) => {
    if (value === null) localStorage.removeItem(PREFS_PREFIX + key);
    else localStorage.setItem(PREFS_PREFIX + key, value);
    return Promise.resolve();
  },
  getExitInfo: () => Promise.resolve({ versionName: '', exits: [] }),
  getAppVersion: () => Promise.resolve('web'),
  getAppVersionCode: () => Promise.resolve(0),
  appStore: () => Promise.resolve('web'),
  getNetworkType: () => Promise.resolve('other'),
  canInstallApk: () => Promise.resolve(false),
  openUnknownSourcesSettings: () => {},
  downloadApk: () => Promise.resolve(),
  installStagedApk: () => Promise.resolve(),
  stagedApkInfo: () => Promise.resolve({ staged: false, size: 0, version: '' }),
  clearStagedApk: () => Promise.resolve(),
  // A browser has no IME of its own to leave behind, and no shell padding built on it.
  keyboardVisible: () => Promise.resolve({ visible: false, height: 0 }),
  stagedApkJournal: () => Promise.resolve(''),
  drainInstallResult: () => {},
  cancelNotification: () => Promise.resolve(),
  getNotificationSounds: () => Promise.resolve(null),
  getNotificationChannelState: () => Promise.resolve(null),
  pickNotificationSound: () => Promise.resolve(null),
  previewNotificationSound: () => Promise.resolve(),
  resetNotificationSound: () => Promise.resolve(null),
  listImportedSounds: () => Promise.resolve([]),
  deleteImportedSound: () => Promise.resolve(null),
  pickFile: () =>
    new Promise(resolve => {
      const input = document.createElement('input');
      input.type = 'file';
      input.multiple = true;
      input.onchange = () => {
        const files = Array.from(input.files ?? []);
        resolve(
          files.map(file => ({
            uri: URL.createObjectURL(file),
            name: file.name,
            type: file.type || 'application/octet-stream',
            size: file.size,
          })),
        );
      };
      input.oncancel = () => resolve([]);
      input.click();
    }),
  /**
   * The clipboard cannot be inspected without reading it: `navigator.clipboard.read()` is the
   * only way in, it needs a user gesture, and Firefox does not give it to a page at all. So the
   * answer here is "the browser can be asked", and the menu entry reports an empty clipboard
   * once tapped rather than hiding itself. Ctrl+V stays the fast path, this is the fallback for
   * a tablet with no keyboard.
   */
  clipboardHasImage: () =>
    Promise.resolve(typeof navigator !== 'undefined' && typeof navigator.clipboard?.read === 'function'),
  clipboardImage: async () => {
    if (typeof navigator === 'undefined' || typeof navigator.clipboard?.read !== 'function') return null;
    const items = await navigator.clipboard.read();
    for (const item of items) {
      const type = item.types.find(candidate => candidate.startsWith('image/'));
      if (!type) continue;
      const blob = await item.getType(type);
      return { uri: URL.createObjectURL(blob), name: pastedName(type, Date.now()), type, size: blob.size };
    }
    return null;
  },
  // A blob URL is already local and readable: there is nothing to copy anywhere.
  prepareFile: async uri => {
    const blob = await readLocalUri(uri);
    return { uri, name: 'file', size: blob.size };
  },
  uploadFile: async (uri, url, filename, type, threadId, transferId) => {
    const blob = await readLocalUri(uri);
    return uploadWithProgress(
      blob,
      url,
      {
        'Content-Type': type || 'application/octet-stream',
        'X-Filename': encodeURIComponent(filename),
        // The media kind, not the MIME: the Android bridge sends the same header, and a claim the
        // server cannot read as one of its four kinds is a claim it has to throw away.
        'X-Type': type.split('/')[0] || 'file',
        'X-Thread-Id': threadId,
      },
      transferId,
    );
  },
  downloadFile: async (url, filename, _toGallery, transferId) => {
    // There is no gallery in a browser: everything lands wherever downloads land.
    const blob = await fetchWithProgress(url, transferId);
    saveBlob(blob, filename);
    return { path: filename };
  },
  cacheFile: async (url, filename, transferId) => {
    const blob = await fetchWithProgress(url, transferId);
    return { uri: URL.createObjectURL(blob), name: filename, size: blob.size };
  },
  saveFile: async (url, filename, transferId) => {
    const blob = await fetchWithProgress(url, transferId);
    saveBlob(blob, filename);
    return { path: filename };
  },
  startRecording: () => startWebRecording(),
  stopRecording: () => stopWebRecording(),
  cancelRecording: async () => {
    startingRecording = null;
    const current = recording;
    recording = null;
    if (current) discardWebRecording(current);
  },
  playAudio: (uri, rate) => {
    if (player && playerUri === uri) {
      player.playbackRate = rate;
      return player.play().then(() => emitPlayback(true));
    }
    player?.pause();
    player = new Audio(uri);
    player.playbackRate = rate;
    playerUri = uri;
    player.ontimeupdate = () => emitPlayback(true);
    player.onended = () => {
      emitPlayback(false);
      playerUri = null;
    };
    return player.play().then(() => emitPlayback(true));
  },
  setPlaybackRate: rate => {
    if (player) player.playbackRate = rate;
    return Promise.resolve();
  },
  pausePlayback: () => {
    player?.pause();
    emitPlayback(false);
    return Promise.resolve();
  },
  seekPlayback: positionMs => {
    if (player) player.currentTime = positionMs / 1000;
    emitPlayback(!player?.paused);
    return Promise.resolve();
  },
  stopPlayback: () => {
    player?.pause();
    if (player) player.currentTime = 0;
    playerUri = null;
    emitPlayback(false);
    return Promise.resolve();
  },
};
