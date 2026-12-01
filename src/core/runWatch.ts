import { chatStore } from './chat';
import { connection } from './connection';
import { encodeSessionList } from './protocol';

/**
 * A run's live state is frame-driven, and the last frame is the only witness the store keeps: a
 * run whose end frame never arrived (the server dropped it while the socket stayed open) holds its
 * thread live for good -- spinner, climbing clock, a fold the reader cannot close -- until some
 * unrelated page or listing happens to arrive (owner, 2026-12-01: items stuck at the bottom of the
 * thread that no input settles).
 *
 * So silence past a threshold is answered with the server's own view: a `session.list` re-seeds the
 * run flags (`seedRuns`), settling a run the server no longer holds exactly the way its lost end
 * frame would have. A run that is genuinely busy answers "still active" and the ladder backs off
 * (3 -> 6 -> 12 -> 15 min), so a silent-but-working run costs one cheap round trip per step, and
 * the first frame that arrives resets the ladder. The stamp the answer refreshes is the server
 * speaking too, so the silence is counted again from it.
 */

const FIRST_SILENCE_MS = 3 * 60_000;
const MAX_SILENCE_MS = 15 * 60_000;
const TICK_MS = 15_000;

let gap = FIRST_SILENCE_MS;
let nextAskAt = 0;
let timer: ReturnType<typeof setInterval> | null = null;

/**
 * Advances the watch once. The interval calls it with the clock; the tests call it with their own.
 */
export function runWatchCheck(now: number = Date.now()): void {
  const activity = chatStore.activeRunActivity();
  if (activity.size === 0) {
    gap = FIRST_SILENCE_MS;
    nextAskAt = 0;
    return;
  }
  const silent = [...activity.values()].some(at => now - at >= gap);
  if (!silent) {
    gap = FIRST_SILENCE_MS;
    nextAskAt = 0;
    return;
  }
  // One ask at a time, and the next one no sooner than the ladder says: the listing the first ask
  // triggers reseeds every thread's stamp at once, so without the floor a still-silent thread
  // would ask again on the very next tick.
  if (now < nextAskAt) return;
  nextAskAt = now + gap;
  gap = Math.min(gap * 2, MAX_SILENCE_MS);
  connection.send(encodeSessionList()).catch(() => {});
}

/** Starts the watch. Idempotent, so each surface that mounts can call it. */
export function startRunWatch(): void {
  if (timer !== null) return;
  timer = setInterval(() => runWatchCheck(), TICK_MS);
}

/** Returns the ladder to its first rung: the test seam, and the state the next mount inherits. */
export function resetRunWatch(): void {
  gap = FIRST_SILENCE_MS;
  nextAskAt = 0;
}
