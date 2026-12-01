# Run liveness

A run's live state is frame-driven: the store marks a thread active on `chat.run.start`, and only
three doors close it -- the `chat.run.end` frame, a page served with no active run, and
`session.list` no longer listing the thread. All three are things the *server sends*. When the end
frame never arrives (the server dropped the run while the socket stayed open, the process died
between the run's end and its announcement), the thread is held active for good: the last group of
the run stays the live segment -- spinner, climbing clock, a fold the reader cannot close, tool
cards frozen `running` -- and only an unrelated page or reconnect happens to settle it (owner,
2026-12-01: items stuck at the bottom of the thread that no input settles).

The silence itself is the tell. A run that is genuinely busy is silent too (a long tool, a
provider being retried, a turn waiting on a sub-agent), so silence alone cannot settle anything --
but it can *ask*.

## The stamp

`chatStore.noteThreadActivity(threadId)` records when the server last spoke about a thread. The
router calls it once, on every frame that carries a `threadId`, before the switch: one line covers
every frame type present and future, and a frame about the thread is the server speaking about it
by definition. The store also stamps when it *learns* a run is active (`startRun`,
`runForLiveItem`, `seedRuns`), so the silence is counted from the opening and never from the
middle of a run.

`activeRunActivity()` exposes the pair the watch reads: every thread believed active, and its last
stamp.

## The watch

`core/runWatch.ts`, started once by the shell (`startRunWatch`, idempotent). Every 15 s it asks
the store whether any active thread has been silent past the current rung of the ladder
(3 -> 6 -> 12 -> 15 min, doubling, capped). Silent past the rung: it sends `session.list`, and
`seedRuns` reconciles -- a run the server no longer holds is settled exactly the way its lost end
frame would have, spinner down, fold free, in-flight cards interrupted.

The ladder is the cost control, in both directions:

- A genuinely busy run answers "still active" and the next rung is double: a silent-but-working
  run (a 10-minute build, a quota hold on another thread's provider) costs one cheap round trip
  per rung, not one per tick.
- The first frame that names the thread resets the ladder to its first rung: activity is the
  proof the run is alive, and the proof is fresh again.

One ask at a time (`nextAskAt`): the listing the ask triggers reseeds every active thread's stamp
at once, so without a floor a still-silent thread would ask again on the very next tick.

Why a listing rather than a dedicated frame: `seedRuns` already *is* the reconciliation path --
it is what a reconnect uses, what a phone's rename uses, and it settles runs the server no longer
holds through the same `sealRun` the end frame goes through. The watch only adds a fourth door
that opens on a timer instead of on an event.

## What the listing must not settle

A sub-agent's thread is never in the listing: `session.list` walks conversations only. Left
as-is, any listing that arrived while a child was running (a reconnect's resume, a rename on the
phone, this watch) read the child's absence as its run's end and dropped its live state mid-run --
spinner gone, fold half-open -- until the next frame re-opened it. `seedRuns` keeps sub-agent
threads exactly as they stand (`isSubAgentThread`, moved to `core/threadIds.ts` so the store can
read it without importing the router). A child's lifecycle is frame-driven end to end: its
`chat.run.end` always travels the same socket its work did, and its stuck case is out of the
watch's scope -- reopening its chat settles it through the page.

## Tests

`src/core/__tests__/runWatch.test.ts` -- the threshold, the backoff and its floor, the reset on
activity, the ask-less idle store, and the two listing rules: a sub-agent run survives a list that
never names it, a conversation the list no longer holds is settled.

`src/core/__tests__/stopMark.test.ts` and `interruptedRun.test.ts` still pin the settled paths
(the end frame, the list, the page): the watch adds a door, it does not change what the doors do.
