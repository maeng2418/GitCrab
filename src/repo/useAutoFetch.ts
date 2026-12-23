import { useEffect, useRef } from "react";
import { api } from "../api";
import { failuresBeforeWarning, fetchRound, kickAction, kickStillOwed, nextFetchDelay, WAKE_SETTLE_MS } from "../autoFetch";
import type { BusyGate } from "../busyGate";
import { FETCH_NOW } from "../components/github/shared";
import { errorText } from "../errors";
import { t } from "../i18n";
import type { Notify } from "./useToasts";

interface Options {
  repo: string;
  active: boolean;
  /** Between two fetches; 0 turns the interval off. */
  minutes: number;
  prune: boolean;
  hasRemotes: boolean;
  /** A round is skipped while a git operation holds it. */
  gate: BusyGate;
  syncIfChanged: () => Promise<unknown>;
  notify: Notify;
}

/** The line of git's output that says what went wrong. */
export function fetchFailureReason(output: string): string {
  const lines = output
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  return lines.find((l) => /^(fatal|error):/i.test(l)) ?? lines[lines.length - 1] ?? t("repo.autoFetch.error.unknown");
}

/** Auto-fetch (Preferences > General). Silent unless it keeps failing. One timer chain, so a slow
 * fetch is never joined by a second one (see autoFetch.ts for the decisions). FETCH_NOW (a pull
 * request merged) kicks the chain right away, even with the interval turned off, and retries if
 * skipped or failed. */
export function useAutoFetch({ repo, active, minutes, prune, hasRemotes, gate, syncIfChanged, notify }: Options) {
  const autoFetchFailures = useRef(0);
  // A kick (a merge) stays owed across effect re-runs — refs finishing loading flips hasRemotes, prefs
  // change — so it is honored once the loop can fetch instead of being lost with the old closure.
  const pendingKick = useRef(false);
  useEffect(() => {
    autoFetchFailures.current = 0;
    pendingKick.current = false;
  }, [repo]);
  useEffect(() => {
    if (!active) return;
    const every = minutes * 60_000;
    let stopped = false;
    let inFlight = false;
    let timer: number | undefined;
    let due = 0;
    const schedule = (delay: number) => {
      if (stopped) return;
      due = Date.now() + delay;
      timer = window.setTimeout(tick, delay);
    };
    let settled = false;
    async function tick() {
      timer = undefined;
      if (stopped || inFlight) return;
      const round = fetchRound({ lateMs: Date.now() - due, settled, online: navigator.onLine, busy: gate.held(), hasRemotes });
      if (round === "settle") {
        settled = true;
        schedule(WAKE_SETTLE_MS);
        return;
      }
      settled = false;
      let fetchedOk = false;
      if (round === "fetch") {
        const kicked = pendingKick.current;
        pendingKick.current = false;
        inFlight = true;
        try {
          await api.action(repo, { type: "fetch", prune: prune, background: true });
          fetchedOk = true;
          autoFetchFailures.current = 0;
          // Reload only if the fetch changed something (new remote commits move the refs fingerprint).
          // Awaited so a kick arriving during the reload waits for it rather than starting a second fetch.
          if (!stopped) await syncIfChanged().catch(() => {});
        } catch (e) {
          // One miss is usually another git client fetching at the same moment or a network blip;
          // the next round retries. Speak up only when it keeps failing, and say why.
          const output = errorText(e);
          const failures = ++autoFetchFailures.current;
          const warnAt = failuresBeforeWarning(output);
          // A failed kick is still owed: back off and retry until the warning fires, so a transient
          // miss does not lose the merge fetch with the interval off.
          if (!stopped && kickStillOwed({ kicked, failures, warnAt })) pendingKick.current = true;
          if (!stopped && failures === warnAt) notify("warn", t("repo.autoFetch.error.repeated", { reason: fetchFailureReason(output) }));
        } finally {
          inFlight = false;
        }
      }
      const delay = nextFetchDelay({ pendingKick: pendingKick.current, every, fetched: fetchedOk, hasRemotes });
      if (delay != null) schedule(delay);
    }
    const kick = () => {
      const action = kickAction({ stopped, inFlight });
      if (action === "ignore") return;
      pendingKick.current = true;
      if (action === "defer") return;
      window.clearTimeout(timer);
      due = Date.now();
      void tick();
    };
    window.addEventListener(FETCH_NOW, kick);
    // Honor a kick owed from a previous run of this effect (refs just loaded, prefs changed, tab returned).
    if (pendingKick.current && hasRemotes) {
      due = Date.now();
      void tick();
    } else if (every > 0) schedule(every);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      window.removeEventListener(FETCH_NOW, kick);
    };
  }, [active, repo, minutes, prune, hasRemotes, gate, syncIfChanged, notify]);
}
