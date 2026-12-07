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
