import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api";
import { errorText } from "../errors";
import { latestOnly } from "../latestOnly";
import { planRefresh, wipFlipped } from "../refreshPlan";
import type { Fingerprint, Graph, Refs, Status, UndoState, Visibility } from "../types";
import { useEvent } from "../useEvent";
import type { Notify } from "./useToasts";

interface Options {
  repo: string;
  /** Commits loaded at first, and the least added by each `loadMore`. */
  pageSize: number;
  visibility: Visibility;
  notify: Notify;
  /** The repo could not be loaded at all (moved/deleted). */
  onUnavailable: (error: string) => void;
  /** A new graph is applied, in the same batch as the state. */
  onGraph: (graph: Graph) => void;
  /** A new status is applied, in the same batch as the state. */
  onStatus: () => void;
}

/** The loaded state of one repository, and the ways to bring it up to date. */
export function useRepoState({ repo, pageSize, visibility, notify, onUnavailable, onGraph, onStatus }: Options) {
  const [graph, setGraph] = useState<Graph | null>(null);
  const [status, setStatus] = useState<Status | null>(null);
  const [refs, setRefs] = useState<Refs | null>(null);
  const [undoState, setUndoState] = useState<UndoState>({ undo: null, redo: null });
  // Fingerprint of the last loaded state; the poll compares against it.
  const fp = useRef<Fingerprint | null>(null);
  const statusRef = useRef<Status | null>(null);
  // Overlapping refreshes apply only the newest response; a late older one is dropped whole.
  const refreshSeq = useRef(latestOnly());
  const loaded = useRef(false);
  const graphLoaded = useEvent(onGraph);
  const statusApplied = useEvent(onStatus);

  // Like GitKraken: start with the configured number of commits, then grow the window
  // by the same amount each time the graph is scrolled to its end.
  const [commitLimit, setCommitLimit] = useState(pageSize);
  const [loadingMore, setLoadingMore] = useState(false);
  useEffect(() => setCommitLimit(pageSize), [pageSize, repo]);
  const loadMore = useCallback(() => {
    setLoadingMore(true);
    setCommitLimit((n) => n + Math.max(pageSize, 500));
  }, [pageSize]);

  const applyStatus = useCallback(
    (st: Status) => {
      statusRef.current = st;
      setStatus(st);
      statusApplied();
    },
    [statusApplied],
  );

  // Identity-stable: Shell passes an inline closure, which must not retrigger refresh, the poll or auto-fetch.
  const reportUnavailable = useEvent(onUnavailable);

  // `passive` (background poll / auto-fetch follow-up) avoids git calls that rewrite the index.
  const refresh = useCallback(
    async (passive = false) => {
      const ticket = refreshSeq.current.take();
      try {
        const state = await api.repoState(repo, commitLimit, visibility, passive);
        // A newer refresh started while this one ran: drop the old response whole, so the
        // graph, status, refs and fingerprint always come from one response.
        if (!refreshSeq.current.isLatest(ticket)) return;
        setUndoState(state.undo);
        fp.current = state.fingerprint;
        loaded.current = true;
        setGraph(state.graph);
        applyStatus(state.status);
        setRefs(state.refs);
        graphLoaded(state.graph);
      } catch (e) {
        if (!refreshSeq.current.isLatest(ticket)) return;
        if (!loaded.current) reportUnavailable(errorText(e));
        else notify("error", errorText(e));
      } finally {
        if (refreshSeq.current.isLatest(ticket)) setLoadingMore(false);
      }
    },
    [repo, commitLimit, visibility, notify, reportUnavailable, applyStatus, graphLoaded],
  );

  // Status only: skips the graph and refs. Promotes to a full refresh when the WIP row appears or disappears.
  // `silent` is for the background poll: a failure is reported by the next explicit refresh, not on every tick.
  // `passive` is kept separate from `silent` (they coincide today); a promoted full refresh inherits it.
  const refreshStatus = useCallback(
    async (silent = false, passive = false) => {
      // Shares the counter with refresh: a status-only response that started before a full
      // refresh must not overwrite the newer status.
      const ticket = refreshSeq.current.take();
      try {
        const next = await api.statusState(repo, passive);
        if (!refreshSeq.current.isLatest(ticket)) return;
        if (wipFlipped(statusRef.current, next.status)) {
          await refresh(passive);
          return;
        }
        applyStatus(next.status);
        if (fp.current) fp.current = { ...fp.current, status: next.fingerprint };
      } catch (e) {
        if (!refreshSeq.current.isLatest(ticket)) return;
        if (!silent) notify("error", errorText(e));
      }
    },
    [repo, refresh, applyStatus, notify],
  );

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // Compare the cheap fingerprint with the last loaded state and reload only what changed.
  // Returns the wall-clock cost of the fingerprint call (one poll's git cost). Throws if the fingerprint fails.
  const syncIfChanged = useCallback(async () => {
    const t0 = performance.now();
    const next = await api.fingerprint(repo);
    const cost = performance.now() - t0;
    const plan = planRefresh(fp.current, next);
    if (plan === "status") await refreshStatus(true, true);
    else if (plan === "full") await refresh(true);
    return cost;
  }, [repo, refresh, refreshStatus]);

  return { graph, status, refs, undoState, fingerprint: fp, loadingMore, loadMore, refresh, refreshStatus, syncIfChanged };
}
