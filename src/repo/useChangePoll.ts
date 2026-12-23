import { useEffect, useRef, type RefObject } from "react";
import type { BusyGate } from "../busyGate";
import { pollDelay } from "../pollDelay";
import type { Fingerprint } from "../types";

interface Options {
  active: boolean;
  /** No poll while a git operation holds it. */
  gate: BusyGate;
  /** Null until the first load is done. */
  fingerprint: RefObject<Fingerprint | null>;
  /** Reloads what changed and returns the cost of the check in ms. */
  syncIfChanged: () => Promise<number>;
}

/** Pick up changes made outside the app while this tab is visible. One setTimeout chain: 4s when focused,
 * slower in the background or on slow repositories, stopped while hidden (see pollDelay). */
export function useChangePoll({ active, gate, fingerprint, syncIfChanged }: Options) {
  const polling = useRef(false);

  useEffect(() => {
    if (!active) return;
    let stopped = false;
    let inFlight = false;
    let lastMs = 0;
    let timer: number | undefined;
    const schedule = () => {
      if (stopped) return;
      const delay = pollDelay({ focused: document.hasFocus(), hidden: document.hidden, lastMs });
      if (delay != null) timer = window.setTimeout(tick, delay);
    };
    async function tick() {
      timer = undefined;
      if (stopped || inFlight) return;
      // Wait for the initial load (it fills fp) so the first poll cannot trigger a second full load.
      if (!document.hidden && fingerprint.current && !polling.current && !gate.held()) {
        inFlight = true;
        polling.current = true;
        try {
          lastMs = await syncIfChanged();
        } catch {
          /* reported by the next explicit refresh */
        } finally {
          polling.current = false;
          inFlight = false;
        }
      }
      schedule();
    }
    // Poll now and continue the chain from there; an in-flight poll reschedules itself.
    const restart = () => {
      if (stopped || inFlight) return;
      window.clearTimeout(timer);
      timer = undefined;
      void tick();
    };
    const onVisibility = () => {
      if (document.hidden) {
        window.clearTimeout(timer);
        timer = undefined;
      } else restart();
    };
    void tick();
    window.addEventListener("focus", restart);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      window.removeEventListener("focus", restart);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [active, gate, fingerprint, syncIfChanged]);
}
