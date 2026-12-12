/** Decisions of the background fetch loop (RepoView), kept apart so they can be tested. */

const NETWORK_FAILURE =
  /Could not resolve host|timed out|Recv failure|Send failure|Failed to connect|Couldn't connect|Connection (reset|refused|closed)|Network is (unreachable|down)|No route to host|SSL_ERROR_SYSCALL|unexpected disconnect|early EOF|RPC failed|transfer rate|kex_exchange/i;

/** True when git failed to reach the remote at all (sleep, VPN, Wi-Fi change), not because of the repository or the account. */
export const isNetworkFailure = (output: string) => NETWORK_FAILURE.test(output);

/** Consecutive failures before the user is told: connection trouble usually passes by itself, anything else does not. */
export const failuresBeforeWarning = (output: string) => (isNetworkFailure(output) ? 5 : 2);

/** A timer that fires this late was held back by system sleep; the network needs a moment after waking. */
export const WAKE_LATENESS_MS = 10_000;
export const WAKE_SETTLE_MS = 20_000;

/**
 * What to do when the fetch timer fires. `lateMs` is how long after its due time it fired.
 * "settle" waits for the network after a wake; "skip" leaves this round out without counting it as a failure.
 */
export function fetchRound(s: { lateMs: number; settled: boolean; online: boolean; busy: boolean; hasRemotes: boolean }): "fetch" | "settle" | "skip" {
  if (s.lateMs > WAKE_LATENESS_MS && !s.settled) return "settle";
  return s.online && !s.busy && s.hasRemotes ? "fetch" : "skip";
}

/** How to react to a kick (a pull request merged) given the loop's state: fetch now, wait for the running fetch, or ignore. */
export function kickAction(s: { stopped: boolean; inFlight: boolean }): "ignore" | "defer" | "now" {
  if (s.stopped) return "ignore";
  return s.inFlight ? "defer" : "now";
}

/** Backoff before retrying a kick whose round was skipped (offline / busy) or failed, so it is not lost with the interval off. */
export const KICK_RETRY_MS = 5_000;

/**
 * Whether a failed fetch round leaves the kick owed: retry with a backoff until the repeated-failure
 * warning fires, so a transient miss (another git client fetching, a network blip) does not lose the
 * merge fetch, while a persistently failing remote does not get hammered forever with the interval off.
 */
export function kickStillOwed(s: { kicked: boolean; failures: number; warnAt: number }): boolean {
  return s.kicked && s.failures < s.warnAt;
}

/**
 * Delay until the next fetch round, or null to sleep until a kick. A pending kick is owed a fetch:
 * right away if we just fetched successfully (the change may have landed mid-fetch), after a backoff
 * if the round was skipped or failed. Without remotes there is nothing to fetch, so the loop sleeps
 * instead of retrying forever.
 */
export function nextFetchDelay(s: { pendingKick: boolean; every: number; fetched: boolean; hasRemotes: boolean }): number | null {
  if (s.pendingKick && s.hasRemotes) return s.fetched ? 0 : KICK_RETRY_MS;
  return s.every > 0 ? s.every : null;
}
