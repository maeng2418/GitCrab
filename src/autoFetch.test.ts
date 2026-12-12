import { expect, test } from "vitest";
import { failuresBeforeWarning, fetchRound, isNetworkFailure, kickAction, nextFetchDelay, KICK_RETRY_MS } from "./autoFetch";

test("tells connection trouble from other failures", () => {
  for (const out of [
    "fatal: unable to access 'https://github.com/o/r.git/': Recv failure: Operation timed out",
    "fatal: unable to access 'https://github.com/o/r.git/': Could not resolve host: github.com",
    "fatal: unable to access 'https://github.com/o/r.git/': Failed to connect to github.com port 443",
    "ssh: connect to host github.com port 22: Operation timed out\nfatal: Could not read from remote repository.",
    "error: RPC failed; curl 56 Recv failure: Connection reset by peer",
  ]) {
    expect(isNetworkFailure(out), out).toBe(true);
    expect(failuresBeforeWarning(out)).toBe(5);
  }
  for (const out of [
    "fatal: unable to access 'https://github.com/o/r.git/': The requested URL returned error: 403",
    "remote: Repository not found.\nfatal: repository 'https://github.com/o/r.git/' not found",
    "git@github.com: Permission denied (publickey).\nfatal: Could not read from remote repository.",
  ]) {
    expect(isNetworkFailure(out), out).toBe(false);
    expect(failuresBeforeWarning(out)).toBe(2);
  }
});

test("waits once after a wake, then fetches", () => {
  const base = { lateMs: 0, settled: false, online: true, busy: false, hasRemotes: true };
  expect(fetchRound(base)).toBe("fetch");
  expect(fetchRound({ ...base, lateMs: 60_000 })).toBe("settle");
  expect(fetchRound({ ...base, lateMs: 60_000, settled: true })).toBe("fetch");
});

test("skips a round while offline, busy or without remotes", () => {
  const base = { lateMs: 0, settled: false, online: true, busy: false, hasRemotes: true };
  expect(fetchRound({ ...base, online: false })).toBe("skip");
  expect(fetchRound({ ...base, busy: true })).toBe("skip");
  expect(fetchRound({ ...base, hasRemotes: false })).toBe("skip");
});

test("a kick fetches now, defers to a running fetch, ignores a stopped loop", () => {
  expect(kickAction({ stopped: false, inFlight: false })).toBe("now");
  expect(kickAction({ stopped: false, inFlight: true })).toBe("defer");
  expect(kickAction({ stopped: true, inFlight: false })).toBe("ignore");
  expect(kickAction({ stopped: true, inFlight: true })).toBe("ignore");
});

test("without a pending kick the interval continues, or the loop sleeps when it is off", () => {
  expect(nextFetchDelay({ pendingKick: false, every: 60_000, fetched: true, hasRemotes: true })).toBe(60_000);
  expect(nextFetchDelay({ pendingKick: false, every: 60_000, fetched: false, hasRemotes: true })).toBe(60_000);
  expect(nextFetchDelay({ pendingKick: false, every: 0, fetched: true, hasRemotes: true })).toBeNull();
});

test("a pending kick is owed a fetch: at once after one, after a backoff when skipped", () => {
  expect(nextFetchDelay({ pendingKick: true, every: 60_000, fetched: true, hasRemotes: true })).toBe(0);
  expect(nextFetchDelay({ pendingKick: true, every: 0, fetched: true, hasRemotes: true })).toBe(0);
  expect(nextFetchDelay({ pendingKick: true, every: 0, fetched: false, hasRemotes: true })).toBe(KICK_RETRY_MS);
  expect(nextFetchDelay({ pendingKick: true, every: 60_000, fetched: false, hasRemotes: true })).toBe(KICK_RETRY_MS);
});

test("without remotes a pending kick is dropped, not retried forever", () => {
  expect(nextFetchDelay({ pendingKick: true, every: 0, fetched: false, hasRemotes: false })).toBeNull();
  expect(nextFetchDelay({ pendingKick: true, every: 60_000, fetched: false, hasRemotes: false })).toBe(60_000);
});
