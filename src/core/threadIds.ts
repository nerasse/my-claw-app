/**
 * A sub-agent handle is a thread id, but it is not a conversation: it must never be listed in the
 * drawer nor restored at boot, because reached that way it would open as a plain chat -- no parent
 * to go back to, and a send with no `parentThreadId`, which a private sub-agent refuses outright.
 *
 * Lives apart from the router because the store needs it too (a listing walks conversations only,
 * `seedRuns` must not read a child's absence as its run's end) and the router imports the store,
 * not the other way round.
 */
export function isSubAgentThread(threadId: string): boolean {
  return /^sub-[0-9a-f]{16}$/.test(threadId);
}
