import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { clsx } from "clsx";
import { save } from "@tauri-apps/plugin-dialog";
import { api } from "./api";
import { usePrefs } from "./prefs";
import { t, type Key } from "./i18n";
import { planRefresh, wipFlipped } from "./refreshPlan";
import { isOverlayOpen } from "./overlayGuard";
import { createBusyGate, runGuarded } from "./busyGate";
import { nextDiffState, sameDiffTarget } from "./diffState";
import { latestOnly } from "./latestOnly";
import type {
  Action,
  UndoState,
  CommitDetail,
  DiffTarget,
  FileChange,
  FileDiff,
  Graph,
  GraphRow,
  LocalBranch,
  Operation,
  RebaseStep,
  RefLabel,
  Refs,
  RemoteBranch,
  Stash,
  Status,
  Tag,
  Visibility,
  Fingerprint,
} from "./types";
import { useEvent } from "./useEvent";
import { LruCache } from "./lruCache";
import { GraphView } from "./components/GraphView";
import { CommitSearch } from "./components/CommitSearch";
import { searchRows } from "./commitSearch";
import { StagingPanel, templateDraft, type CommitDraft } from "./components/StagingPanel";
import { CommitPanel } from "./components/CommitPanel";
import { ConflictView } from "./components/ConflictView";
import { DiffView } from "./components/DiffView";
import { LeftPanel } from "./components/LeftPanel";
import { Resizer } from "./components/Resizer";
import { InteractiveRebase } from "./components/InteractiveRebase";
import { DEFAULT_PREFS } from "./prefs";
import { pollDelay } from "./pollDelay";
import { Toolbar, type PullChoice } from "./components/Toolbar";
import { useContextMenu } from "./components/ContextMenu";
import { useDialogs } from "./components/Dialogs";
import type { Identity } from "./authors";
import { appAuthor, effectiveIdentity, IDENTITY_EVENT, useProfiles } from "./profiles";
import { canonicalRepo, githubRepo, type Gh } from "./github";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { GithubNav, GithubPanel, type GhRoute } from "./components/github/GithubPanel";
import { failuresBeforeWarning, fetchRound, kickAction, kickStillOwed, nextFetchDelay, WAKE_SETTLE_MS } from "./autoFetch";
import { FETCH_NOW, GH_REFRESH, GhActive } from "./components/github/shared";
import { errorText } from "./errors";
import { VisibilitySchema } from "./schemas";
import { commitMenu, flows, localBranchMenu, remoteBranchMenu, stashMenu, tagMenu, type MenuContext, type RunResult } from "./repoMenus";
import { fileMenu, type FileMenuContext } from "./fileMenus";
import { FileHistoryDialog } from "./components/FileHistoryDialog";
import { FileBlameDialog } from "./components/FileBlameDialog";
import { FileEditDialog } from "./components/FileEditDialog";

const WIP = "WIP";
// Shared empty default so GraphView's `rows` prop keeps its identity before the graph loads.
const EMPTY_ROWS: GraphRow[] = [];

/** The line of git's output that says what went wrong. */
export function fetchFailureReason(output: string): string {
  const lines = output
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  return lines.find((l) => /^(fatal|error):/i.test(l)) ?? lines[lines.length - 1] ?? t("repo.autoFetch.error.unknown");
}

// One whole sentence per operation: word order and particles differ by language.
const OPERATION_STATUS: Record<Operation, Key> = {
  merge: "repo.operation.status.merge",
  rebase: "repo.operation.status.rebase",
  "cherry-pick": "repo.operation.status.cherryPick",
  revert: "repo.operation.status.revert",
};

/** A merge has no "continue": committing completes it. */
const OPERATION_CONTINUE: Record<Exclude<Operation, "merge">, Key> = {
  rebase: "repo.operation.action.continueRebase",
  "cherry-pick": "repo.operation.action.continueCherryPick",
  revert: "repo.operation.action.continueRevert",
};

const OPERATION_ABORT: Record<Operation, Key> = {
  merge: "repo.operation.action.abortMerge",
  rebase: "repo.operation.action.abortRebase",
  "cherry-pick": "repo.operation.action.abortCherryPick",
  revert: "repo.operation.action.abortRevert",
};

const OPERATION_ABORT_CONFIRM: Record<Operation, Key> = {
  merge: "repo.operation.confirm.abortMerge",
  rebase: "repo.operation.confirm.abortRebase",
  "cherry-pick": "repo.operation.confirm.abortCherryPick",
  revert: "repo.operation.confirm.abortRevert",
};

const BUSY_LABEL: Partial<Record<Action["type"], Key>> = {
  fetch: "repo.busy.status.fetch",
  pull: "repo.busy.status.pull",
  push: "repo.busy.status.push",
  merge: "repo.busy.status.merge",
  rebase: "repo.busy.status.rebase",
  interactiveRebase: "repo.busy.status.rebase",
  discardAll: "repo.busy.status.discardAll",
  checkout: "repo.busy.status.checkout",
  checkoutRemote: "repo.busy.status.checkout",
  deleteRemoteBranch: "repo.busy.status.deleteRemoteBranch",
};

/** Actions that talk to a remote: a dead connection can hold them, so they offer a Cancel button. */
const CANCELLABLE: ReadonlySet<Action["type"]> = new Set(["fetch", "pull", "push", "deleteRemoteBranch"]);

interface Toast {
  id: number;
  kind: "info" | "warn" | "error";
  message: string;
}

function loadVisibility(repo: string): Visibility {
  try {
    const v = VisibilitySchema.safeParse(JSON.parse(localStorage.getItem(`gitcrab.vis:${repo}`) ?? "{}"));
    return v.success ? v.data : { solo: [], hidden: [] };
  } catch {
    return { solo: [], hidden: [] };
  }
}

interface Props {
  repo: string;
  active: boolean;
  /** The repo could not be loaded at all (moved/deleted). */
  onUnavailable: (error: string) => void;
}

export function RepoView({ repo, active, onUnavailable }: Props) {
  const { prefs, update } = usePrefs();
  const openMenu = useContextMenu();
  const dialogs = useDialogs();
  // GitHub screens (pull requests, issues, Actions) replace the graph while a route is set.
  const { active: profile, syncGitConfig } = useProfiles();
  const { authorName, authorEmail } = appAuthor(profile, syncGitConfig);
  const [slug, setSlug] = useState<[string, string] | null>(null);
  const [ghRoute, setGhRoute] = useState<GhRoute | null>(null);
  useEffect(() => {
    let stale = false;
    githubRepo(repo)
      .then((s) => !stale && setSlug(s))
      .catch(() => {});
    return () => {
      stale = true;
    };
  }, [repo]);
  const githubAccount = profile?.github?.trim() || null;
  // The remote URL may predate a rename; ask GitHub for the current name before using it.
  const [canonical, setCanonical] = useState<{ from: string; slug: [string, string] } | null>(null);
  const slugKey = slug ? `${slug[0]}/${slug[1]}@${githubAccount ?? ""}` : "";
  useEffect(() => {
    if (!slug) return;
    let stale = false;
    canonicalRepo({ owner: slug[0], name: slug[1], account: githubAccount })
      .then((current) => !stale && setCanonical({ from: slugKey, slug: current }))
      .catch(() => {});
    return () => {
      stale = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slugKey]);
  const resolved = canonical?.from === slugKey ? canonical.slug : slug;
  const [ghOwner, ghName] = resolved ?? ["", ""];
  const gh = useMemo<Gh | null>(() => (ghOwner ? { owner: ghOwner, name: ghName, account: githubAccount } : null), [ghOwner, ghName, githubAccount]);
  // Stable element: the left panel is memoised and must not re-render on every graph update.
  const githubNav = useMemo(() => (gh ? <GithubNav gh={gh} route={ghRoute} onRoute={setGhRoute} /> : undefined), [gh, ghRoute]);
  useEffect(() => {
    if (!ghRoute || !active) return;
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      // Escape inside a field belongs to that field; the top overlay (Preferences included) closes itself.
      if (e.key === "Escape" && !isOverlayOpen() && !el?.closest("input, textarea, select")) setGhRoute(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [ghRoute, active]);
  const [graph, setGraph] = useState<Graph | null>(null);
  const [status, setStatus] = useState<Status | null>(null);
  const [refs, setRefs] = useState<Refs | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [detail, setDetail] = useState<CommitDetail | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  // Bumped by the panel's Retry button to re-run the detail effect.
  const [detailEpoch, setDetailEpoch] = useState(0);
  const [diffTarget, setDiffTarget] = useState<DiffTarget | null>(null);
  const [diff, setDiff] = useState<FileDiff | null>(null);
  const [diffLoading, setDiffLoading] = useState(false);
  const [diffError, setDiffError] = useState<string | null>(null);
  // Whole file around the changes (the default), or only a few lines of context. Kept across diffs and restarts.
  const [diffFull, setDiffFull] = useState(() => localStorage.getItem("gitcrab.diffRange") !== "changes");
  const [busy, setBusy] = useState<string | null>(null);
  // Null while nothing can be cancelled; "requested" once the user asked and git is shutting down.
  const [cancel, setCancel] = useState<"offered" | "requested" | null>(null);
  const cancelRequested = useRef(false);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [visibility, setVisibility] = useState<Visibility>(() => loadVisibility(repo));
  const [leftOpen, setLeftOpen] = useState(() => localStorage.getItem("gitcrab.leftPanel") !== "closed");
  const [filter, setFilter] = useState("");
  const [me, setMe] = useState<Identity | null>(null);
  const [hoverSha, setHoverSha] = useState<string | null>(null);
  const [search, setSearch] = useState<{ query: string; focusKey: number } | null>(null);
  // Lives here so the WIP row and the staging panel edit the same message, and it survives switching commits.
  const [draft, setDraft] = useState<CommitDraft>(() => templateDraft(prefs));
  const [rebaseBase, setRebaseBase] = useState<string | null>(null);
  // File History / File Blame / Edit file, opened from a changed file's context menu.
  const [fileDialog, setFileDialog] = useState<{ kind: "history" | "blame" | "edit"; path: string } | null>(null);
  const [undoState, setUndoState] = useState<UndoState>({ undo: null, redo: null });
  const filterRef = useRef<HTMLInputElement>(null);
  // Fingerprint of the last loaded state; the poll compares against it.
  const fp = useRef<Fingerprint | null>(null);
  const statusRef = useRef<Status | null>(null);
  const diffTargetRef = useRef<DiffTarget | null>(null);
  // The target whose diff is on screen; a different target clears the panel before its request.
  const shownDiffTarget = useRef<DiffTarget | null>(null);
  // Per-repo caches (one RepoView per repo); a sha's details and per-file diff are immutable.
  const detailCache = useRef(new LruCache<string, CommitDetail>(200));
  const commitDiffCache = useRef(new LruCache<string, FileDiff>(30));
  const polling = useRef(false);
  // Overlapping refreshes apply only the newest response; a late older one is dropped whole.
  const refreshSeq = useRef(latestOnly());
  // One git operation at a time. Synchronous, unlike the busy state: a follow-up (push after
  // commit) starts the moment the previous finally releases the gate. The background loops read it too.
  const gateRef = useRef(createBusyGate());
  // Bumped to refetch the working-tree diff; commit diffs only refetch when the target changes.
  const [diffEpoch, setDiffEpoch] = useState(0);
  diffTargetRef.current = diffTarget;
  const loaded = useRef(false);

  const notify = useCallback((kind: Toast["kind"], message: string) => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t.slice(-3), { id, kind, message }]);
    window.setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === "info" ? 2500 : 8000);
  }, []);

  // Like GitKraken: start with the configured number of commits, then grow the window
  // by the same amount each time the graph is scrolled to its end.
  const [commitLimit, setCommitLimit] = useState(prefs.graphCommitLimit);
  const [loadingMore, setLoadingMore] = useState(false);
  useEffect(() => setCommitLimit(prefs.graphCommitLimit), [prefs.graphCommitLimit, repo]);
  const loadMore = useCallback(() => {
    setLoadingMore(true);
    setCommitLimit((n) => n + Math.max(prefs.graphCommitLimit, 500));
  }, [prefs.graphCommitLimit]);

  const applyStatus = useCallback((st: Status) => {
    statusRef.current = st;
    setStatus(st);
    if (diffTargetRef.current?.kind === "working") {
      setDiffEpoch((n) => n + 1);
      // Same batch as the epoch bump: the refetch effect runs after paint, and until then the old
      // hunks must not be clickable (their indexes no longer match the index file).
      setDiffLoading(true);
    }
  }, []);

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
        setSelected((cur) => (cur && state.graph.rows.some((row) => row.sha === cur) ? cur : (state.graph.rows[0]?.sha ?? null)));
      } catch (e) {
        if (!refreshSeq.current.isLatest(ticket)) return;
        if (!loaded.current) reportUnavailable(errorText(e));
        else notify("error", errorText(e));
      } finally {
        if (refreshSeq.current.isLatest(ticket)) setLoadingMore(false);
      }
    },
    [repo, commitLimit, visibility, notify, reportUnavailable, applyStatus],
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

  // Effective author identity (local config overrides global); re-read when the tab gains focus.
  useEffect(() => {
    if (!active) return;
    const read = () =>
      api
        .gitConfig(repo)
        .then((c) => setMe(effectiveIdentity(c, { authorName, authorEmail })))
        .catch(() => setMe(null));
    void read();
    // A profile switch changes who "me" is.
    window.addEventListener(IDENTITY_EVENT, read);
    return () => window.removeEventListener(IDENTITY_EVENT, read);
  }, [repo, active, authorName, authorEmail]);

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

  // Pick up changes made outside the app while this tab is visible. One setTimeout chain: 4s when focused,
  // slower in the background or on slow repositories, stopped while hidden (see pollDelay).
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
      if (!document.hidden && fp.current && !polling.current && !gateRef.current.held()) {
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
  }, [active, syncIfChanged]);

  // The working diff can change on disk without the status changing; refetch it when the window regains focus.
  useEffect(() => {
    if (!active) return;
    const onFocus = () => {
      if (diffTargetRef.current?.kind === "working") setDiffEpoch((n) => n + 1);
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [active]);

  const autoFetchFailures = useRef(0);
  // A kick (a merge) stays owed across effect re-runs — refs finishing loading flips hasRemotes, prefs
  // change — so it is honored once the loop can fetch instead of being lost with the old closure.
  const pendingKick = useRef(false);
  useEffect(() => {
    autoFetchFailures.current = 0;
    pendingKick.current = false;
  }, [repo]);
  // Auto-fetch (Preferences > General). Silent unless it keeps failing. One timer chain, so a slow
  // fetch is never joined by a second one (see autoFetch.ts for the decisions). FETCH_NOW (a pull
  // request merged) kicks the chain right away, even with the interval turned off, and retries if
  // skipped or failed.
  const hasRemotes = !!refs?.remoteNames.length;
  useEffect(() => {
    if (!active) return;
    const every = prefs.autoFetchMinutes * 60_000;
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
      const round = fetchRound({ lateMs: Date.now() - due, settled, online: navigator.onLine, busy: gateRef.current.held(), hasRemotes });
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
          await api.action(repo, { type: "fetch", prune: prefs.autoPrune, background: true });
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
  }, [active, repo, prefs.autoFetchMinutes, prefs.autoPrune, hasRemotes, syncIfChanged, notify]);

  const run = useCallback(
    (action: Action, opts?: { silent?: boolean }): Promise<RunResult> =>
      // The gate guards the outer run only: the force-push flow below calls exec twice on purpose.
      runGuarded(
        gateRef.current,
        async () => {
          const exec = async (a: Action): Promise<RunResult> => {
            setBusy(t(BUSY_LABEL[a.type] ?? "repo.busy.status.working"));
            cancelRequested.current = false;
            if (CANCELLABLE.has(a.type)) setCancel("offered");
            try {
              return { ok: true, outcome: await api.action(repo, a) };
            } catch (e) {
              const error = errorText(e);
              // Ending because the user said so is not a failure.
              if (!opts?.silent) notify(cancelRequested.current ? "info" : "error", error);
              return { ok: false, error };
            } finally {
              setCancel(null);
              await refresh();
              setBusy(null);
            }
          };
          const first = await exec(action);
          // A push rejected by a diverged remote is a question ("force push?"), not a dead end.
          if (first.ok && first.outcome.forcePush && action.type === "push") {
            // Name the repository, branch and remote: the dialog is app-wide and can open over
            // another tab, long after the click that started the push.
            const offer = first.outcome.forcePush;
            const ok = await dialogs.confirm({
              title: t("repo.forcePush.confirm", { repo: repo.split("/").pop() ?? repo, branch: offer.branch, remote: offer.remote, target: offer.target }),
              message: t("repo.forcePush.help"),
              confirmLabel: t("repo.forcePush.action"),
              danger: true,
              defaultCancel: true,
            });
            if (!ok) {
              // Declining the overwrite must not hide the way out: the remote has commits to pull.
              notify("warn", t("repo.forcePush.message.skipped", { remote: offer.remote, target: offer.target }));
              return { ok: false, error: first.outcome.message };
            }
            const forced = await exec({ type: "push", force: offer });
            if (forced.ok) notify("info", forced.outcome.message);
            return forced;
          }
          if (first.ok) {
            notify(first.outcome.conflicts ? "warn" : "info", first.outcome.message);
            if (first.outcome.conflicts) setSelected(WIP);
          }
          return first;
        },
        () => {
          const error = t("repo.busy.message.anotherRunning");
          notify("info", error);
          return { ok: false, error };
        },
      ),
    [repo, notify, refresh, dialogs],
  );

  const cancelAction = useCallback(() => {
    cancelRequested.current = true;
    setCancel("requested");
    void api.cancelAction(repo).catch((e) => notify("error", errorText(e)));
  }, [repo, notify]);

  const runOp = useCallback(
    (op: () => Promise<unknown>, label = t("repo.busy.status.working"), scope: "status" | "full" = "full"): Promise<boolean> =>
      runGuarded(
        gateRef.current,
        async () => {
          setBusy(label);
          try {
            await op();
            return true;
          } catch (e) {
            notify("error", errorText(e));
            return false;
          } finally {
            await (scope === "status" ? refreshStatus() : refresh());
            setBusy(null);
          }
        },
        () => {
          notify("info", t("repo.busy.message.anotherRunning"));
          return false;
        },
      ),
    [notify, refresh, refreshStatus],
  );

  const saveVisibility = useCallback(
    (next: Visibility) => {
      localStorage.setItem(`gitcrab.vis:${repo}`, JSON.stringify(next));
      setVisibility(next);
    },
    [repo],
  );
  const soloed = useMemo(() => new Set(visibility.solo), [visibility]);
  const hidden = useMemo(() => new Set(visibility.hidden), [visibility]);
  const toggleSolo = useCallback(
    (full: string) => saveVisibility({ ...visibility, solo: soloed.has(full) ? visibility.solo.filter((r) => r !== full) : [...visibility.solo, full] }),
    [visibility, soloed, saveVisibility],
  );
  const toggleHidden = useCallback(
    (full: string) => saveVisibility({ ...visibility, hidden: hidden.has(full) ? visibility.hidden.filter((r) => r !== full) : [...visibility.hidden, full] }),
    [visibility, hidden, saveVisibility],
  );

  const current = graph?.branch ?? null;
  const menuCtx: MenuContext = useMemo(
    () => ({
      current,
      head: graph?.head ?? null,
      run,
      dialogs,
      copy: (text, message) => {
        void navigator.clipboard.writeText(text);
        notify("info", message);
      },
      isSoloed: (r) => soloed.has(r),
      isHidden: (r) => hidden.has(r),
      toggleSolo,
      toggleHidden,
      interactiveRebase: setRebaseBase,
    }),
    [current, graph?.head, run, dialogs, notify, soloed, hidden, toggleSolo, toggleHidden],
  );
  const f = useMemo(() => flows(menuCtx), [menuCtx]);

  // Commit details for the selected row.
  useEffect(() => {
    setDetailError(null);
    if (!selected || selected === WIP) {
      setDetail(null);
      return;
    }
    const hit = detailCache.current.get(selected);
    if (hit) {
      setDetail(hit);
      return;
    }
    let stale = false;
    setDetail(null);
    // Wait briefly so commits passed over during key-repeat are never requested.
    const timer = setTimeout(() => {
      api
        .commitDetail(repo, selected)
        .then((d) => {
          detailCache.current.set(selected, d);
          if (!stale) setDetail(d);
        })
        .catch((e) => {
          if (stale) return;
          const message = errorText(e);
          notify("error", message);
          // Without this the panel would say "Loading" forever: show the error with a retry.
          setDetailError(message);
        });
    }, 60);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [repo, selected, detailEpoch, notify]);

  // Diff for the open file; working diffs refetch on diffEpoch so hunks match the index.
  useEffect(() => {
    setDiffError(null);
    if (!diffTarget) {
      shownDiffTarget.current = null;
      setDiff(null);
      return;
    }
    // Conflicted files open in the conflict editor, which reads the file itself.
    if (diffTarget.kind === "working" && diffTarget.file.status === "U") {
      shownDiffTarget.current = null;
      setDiff(null);
      setDiffLoading(false);
      return;
    }
    // A different target starts empty: if its load fails, the previous file's hunks must not
    // stay under the new header. A refetch of the same target (epoch, full range) keeps them.
    const prev = shownDiffTarget.current;
    const same = sameDiffTarget(prev, diffTarget);
    if (!same) setDiff(null);
    shownDiffTarget.current = diffTarget;
    // A commit's per-file diff never changes for a given sha; working-tree diffs and whole-file views
    // (status "", full file contents) are never cached.
    const cacheKey =
      diffTarget.kind === "commit" && diffTarget.file.status !== "" ? `${diffTarget.sha}\n${diffTarget.file.path}\n${diffTarget.file.status}\n${diffFull ? "full" : ""}` : null;
    const hit = cacheKey !== null ? commitDiffCache.current.get(cacheKey) : undefined;
    if (hit) {
      setDiff(hit);
      setDiffLoading(false);
      return;
    }
    let stale = false;
    setDiffLoading(true);
    const req =
      diffTarget.kind === "working"
        ? api.workingDiff(repo, diffTarget.file.path, diffTarget.staged, diffTarget.file.status === "?", diffFull)
        : diffTarget.file.status === ""
          ? api.fileAt(repo, diffTarget.sha, diffTarget.file.path)
          : api.commitDiff(repo, diffTarget.sha, diffTarget.file.path, diffTarget.file.origPath, diffFull);
    req
      .then((d) => {
        if (cacheKey !== null) commitDiffCache.current.set(cacheKey, d);
        if (!stale) setDiff(d);
      })
      .catch((e) => {
        if (stale) return;
        const message = errorText(e);
        notify("error", message);
        setDiff((cur) => nextDiffState(prev, diffTarget, { ok: false }, cur));
        // A failed load of a new target leaves an empty panel: say why in place.
        if (!same) setDiffError(message);
      })
      .finally(() => !stale && setDiffLoading(false));
    return () => {
      stale = true;
    };
  }, [repo, diffTarget, diffEpoch, diffFull, notify]);

  // When staging moves a file between lists, follow it or close the diff.
  useEffect(() => {
    if (!status || diffTarget?.kind !== "working") return;
    const { file, staged } = diffTarget;
    // A conflicted file is in neither list until it is resolved.
    const conflicted = status.conflicted.find((x) => x.path === file.path);
    if (conflicted) {
      if (file.status !== "U" || staged) setDiffTarget({ kind: "working", file: conflicted, staged: false });
      return;
    }
    const here = (staged ? status.staged : status.unstaged).find((x) => x.path === file.path);
    if (here) {
      if (here.status !== file.status) setDiffTarget({ kind: "working", file: here, staged });
      return;
    }
    const other = (staged ? status.unstaged : status.staged).find((x) => x.path === file.path);
    setDiffTarget(other ? { kind: "working", file: other, staged: !staged } : null);
  }, [status, diffTarget]);

  const selectRow = useCallback((sha: string) => {
    setSelected(sha);
    setDiffTarget((t) => (t && (sha === WIP ? t.kind === "working" : t.kind === "commit" && t.sha === sha) ? t : null));
  }, []);

  const jumpTo = useCallback(
    (sha: string) => {
      if (graph?.rows.some((r) => r.sha === sha)) selectRow(sha);
      else notify("warn", t("repo.graph.message.commitHidden"));
    },
    [graph, selectRow, notify],
  );

  const undoRedo = useCallback(
    async (redo: boolean) => {
      if (!(redo ? undoState.redo : undoState.undo)) {
        notify("info", redo ? t("repo.undo.message.nothingToRedo") : t("repo.undo.message.nothingToUndo"));
        return;
      }
      await runGuarded(
        gateRef.current,
        async () => {
          setBusy(redo ? t("repo.busy.status.redo") : t("repo.busy.status.undo"));
          try {
            notify("info", await (redo ? api.redo(repo) : api.undo(repo)));
          } catch (e) {
            notify("error", errorText(e));
          } finally {
            await refresh();
            setBusy(null);
          }
        },
        () => notify("info", t("repo.busy.message.anotherRunning")),
      );
    },
    [repo, undoState, notify, refresh],
  );

  // Cmd+Z / Cmd+Shift+Z arrive from the app menu (see App) as window events.
  useEffect(() => {
    if (!active) return;
    const onUndo = () => void undoRedo(false);
    const onRedo = () => void undoRedo(true);
    window.addEventListener("gitcrab:undo", onUndo);
    window.addEventListener("gitcrab:redo", onRedo);
    return () => {
      window.removeEventListener("gitcrab:undo", onUndo);
      window.removeEventListener("gitcrab:redo", onRedo);
    };
  }, [active, undoRedo]);

  const stageAll = useCallback(() => void runOp(() => api.stageAll(repo), undefined, "status"), [repo, runOp]);
  const unstageAll = useCallback(() => void runOp(() => api.unstageAll(repo), undefined, "status"), [repo, runOp]);

  const pull = useCallback(
    (choice: PullChoice, makeDefault: boolean) => {
      if (makeDefault) update({ defaultPull: choice });
      void run(choice === "fetch" ? { type: "fetch", prune: prefs.autoPrune } : { type: "pull", mode: choice });
    },
    [run, update, prefs.autoPrune],
  );

  const commit = useCallback(
    async (message: string, stageAllFirst: boolean) => {
      const ok = await runOp(async () => {
        if (stageAllFirst) await api.stageAll(repo);
        await api.commit(repo, message, { noVerify: prefs.skipHooks, stripComments: prefs.stripComments });
        setDiffTarget(null);
      }, t("repo.busy.status.commit"));
      if (ok) {
        notify("info", t("repo.commit.message.done"));
        if (prefs.pushAfterCommit) await run({ type: "push" });
      }
      return ok;
    },
    [repo, runOp, run, notify, prefs.skipHooks, prefs.stripComments, prefs.pushAfterCommit],
  );

  const external = useCallback(
    (kind: "editor" | "terminal" | "folder") => {
      const command = kind === "editor" ? prefs.editorCommand : kind === "terminal" ? prefs.terminalApp : undefined;
      api.openExternal(repo, kind, command).catch((e) => notify("error", errorText(e)));
    },
    [repo, prefs.editorCommand, prefs.terminalApp, notify],
  );

  // An open diff takes the left panel's room; closing it brings the panel back unless the user had
  // closed it themselves. Toggling while a diff shows only lasts for that diff.
  const diffShowing = !!diffTarget && !(ghRoute && gh);
  const [leftOverDiff, setLeftOverDiff] = useState(false);
  if (!diffShowing && leftOverDiff) setLeftOverDiff(false);
  const leftShown = diffShowing ? leftOverDiff : leftOpen;
  const toggleLeft = useEvent(() => {
    if (diffShowing) return setLeftOverDiff((o) => !o);
    setLeftOpen((o) => {
      localStorage.setItem("gitcrab.leftPanel", o ? "closed" : "open");
      return !o;
    });
  });

  // Find-in-graph (Cmd/Ctrl+F): the graph must be showing, so an open diff is closed.
  const openSearch = useCallback(() => {
    setDiffTarget(null);
    setSearch((s) => ({ query: s?.query ?? "", focusKey: (s?.focusKey ?? 0) + 1 }));
  }, []);
  const matches = useMemo(() => (search && graph ? searchRows(graph.rows, search.query) : []), [search?.query, graph]); // eslint-disable-line react-hooks/exhaustive-deps
  const matchSet = useMemo(() => (search?.query.trim() ? new Set(matches) : null), [matches, search?.query]);

  // Shortcuts for the visible tab (mirroring the analysed git client keymap).
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if (isOverlayOpen()) return;
      const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement;
      const mod = e.metaKey || e.ctrlKey;
      const key = e.key.toLowerCase();
      if (mod && e.shiftKey && key === "s") {
        e.preventDefault();
        stageAll();
      } else if (mod && e.shiftKey && key === "u") {
        e.preventDefault();
        unstageAll();
      } else if (mod && !e.shiftKey && key === "b") {
        e.preventDefault();
        void f.createBranch("HEAD", current ?? "HEAD");
      } else if (mod && !e.shiftKey && key === "l") {
        e.preventDefault();
        void run({ type: "fetch", prune: prefs.autoPrune });
      } else if (mod && !e.shiftKey && key === "j") {
        e.preventDefault();
        toggleLeft();
      } else if (mod && !e.altKey && !e.shiftKey && key === "f") {
        e.preventDefault();
        openSearch();
      } else if (mod && e.altKey && e.code === "KeyF") {
        e.preventDefault();
        if (!leftShown) toggleLeft();
        window.setTimeout(() => filterRef.current?.focus(), 0);
      } else if (e.key === "Escape" && diffTarget && !typing) {
        setDiffTarget(null);
      } else if (!typing && !mod && graph && ["ArrowDown", "ArrowUp", "j", "k"].includes(e.key)) {
        e.preventDefault();
        const idx = graph.rows.findIndex((r) => r.sha === selected);
        const step = e.key === "ArrowDown" || e.key === "j" ? 1 : -1;
        const next = graph.rows[Math.min(graph.rows.length - 1, Math.max(0, idx + step))];
        if (next) selectRow(next.sha);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, graph, selected, diffTarget, stageAll, unstageAll, selectRow, f, current, run, prefs.autoPrune, toggleLeft, leftShown, openSearch]);

  // Stable callbacks for the memoized panels: identity never changes, the latest closure is always called.
  const rowMenu = useEvent((e: React.MouseEvent, row: GraphRow) => {
    selectRow(row.sha);
    // A stash row is not a commit to branch from or cherry-pick: it gets the stash actions.
    if (row.stash != null) openMenu(e, stashMenu(menuCtx, { index: row.stash, sha: row.sha, message: row.subject }));
    else openMenu(e, commitMenu(menuCtx, row, stageAll, unstageAll));
  });
  // Picking a branch, tag or stash in the left panel means "show me the graph", also from a GitHub screen.
  const onSelectSha = useEvent((sha: string) => {
    setGhRoute(null);
    jumpTo(sha);
  });
  // From File History / Blame: a commit the graph has not loaded only warns, so the list stays to pick another.
  const onFileCommit = useEvent((sha: string) => {
    if (graph?.rows.some((r) => r.sha === sha)) setFileDialog(null);
    onSelectSha(sha);
  });
  const onCheckoutLocal = useEvent((b: LocalBranch) => void run({ type: "checkout", target: b.name }));
  const onCheckoutRemote = useEvent((r: RemoteBranch) => void run({ type: "checkoutRemote", remote: r.remote, branch: r.branch }));
  const onLocalMenu = useEvent((e: React.MouseEvent, b: LocalBranch) => openMenu(e, localBranchMenu(menuCtx, b)));
  const onRemoteMenu = useEvent((e: React.MouseEvent, r: RemoteBranch) => openMenu(e, remoteBranchMenu(menuCtx, r)));
  const onTagMenu = useEvent((e: React.MouseEvent, t: Tag) => openMenu(e, tagMenu(menuCtx, t)));
  const onStashMenu = useEvent((e: React.MouseEvent, s: Stash) => openMenu(e, stashMenu(menuCtx, s)));
  const onToggleSolo = useEvent((full: string) => toggleSolo(full));
  const onToggleHidden = useEvent((full: string) => toggleHidden(full));
  const onRefDoubleClick = useEvent((ref: RefLabel) => {
    if (ref.kind === "local" && !ref.isHead) void run({ type: "checkout", target: ref.name });
    else if (ref.kind === "remote") {
      const r = refs?.remotes.find((x) => x.name === ref.name);
      if (r) void run({ type: "checkoutRemote", remote: r.remote, branch: r.branch });
    }
  });
  const onLoadMore = useEvent(() => loadMore());
  const onWipSummary = useEvent((summary: string) => setDraft((d) => ({ ...d, summary })));
  const onCloseDiff = useEvent(() => setDiffTarget(null));
  const onDiffFull = useEvent((full: boolean) => {
    localStorage.setItem("gitcrab.diffRange", full ? "full" : "changes");
    setDiffFull(full);
  });
  const onExternal = useEvent(() => {
    if (!diffTarget) return;
    api
      .openDiffTool(
        repo,
        prefs.diffTool,
        diffTarget.kind === "working"
          ? { kind: "working", path: diffTarget.file.path, staged: diffTarget.staged }
          : { kind: "commit", sha: diffTarget.sha, path: diffTarget.file.path },
      )
      .catch((e) => notify("error", errorText(e)));
  });
  const onHunk = useEvent((i: number) => {
    if (diffTarget?.kind !== "working") return;
    void runOp(() => api.applyHunk(repo, diffTarget.file.path, i, diffTarget.staged), undefined, "status");
  });
  const onFile = useEvent(() => {
    if (diffTarget?.kind !== "working") return;
    void runOp(() => (diffTarget.staged ? api.unstage(repo, [diffTarget.file.path]) : api.stage(repo, [diffTarget.file.path])), undefined, "status");
  });
  const onOpenWorkingFile = useEvent((file: FileChange, staged: boolean) => setDiffTarget({ kind: "working", file, staged }));
  const onStage = useEvent((paths: string[]) => void runOp(() => api.stage(repo, paths), undefined, "status"));
  const onUnstage = useEvent((paths: string[]) => void runOp(() => api.unstage(repo, paths), undefined, "status"));
  const onStageAll = useEvent(() => stageAll());
  const onUnstageAll = useEvent(() => unstageAll());
  const onCommit = useEvent((message: string, stageAllFirst: boolean) => commit(message, stageAllFirst));
  const onDiscardAll = useEvent(async () => {
    if (!status) return;
    const n = new Set([...status.staged, ...status.unstaged, ...status.conflicted].map((f) => f.path)).size;
    const ok = await dialogs.confirm({
      title: t("repo.discardAll.confirm", { n }),
      message: t("repo.discardAll.help"),
      confirmLabel: t("repo.discardAll.action"),
      danger: true,
    });
    if (ok) {
      setDiffTarget(null);
      await run({ type: "discardAll" });
    }
  });
  const onMergeTool = useEvent((path: string) => {
    notify("info", t("repo.mergeTool.message.opening"));
    api.openMergeTool(repo, prefs.mergeTool, path).catch((e) => notify("error", errorText(e)));
  });
  const onIgnore = useEvent((patterns: string[]) =>
    runOp(
      async () => {
        await api.ignoreFiles(repo, patterns);
        notify("info", t("menu.file.message.ignored", { pattern: patterns.join(", ") }));
      },
      undefined,
      "status",
    ),
  );
  const onDeleteFile = useEvent((path: string) => runOp(() => api.deleteFile(repo, path), undefined, "status"));
  const onSavePatch = useEvent(async (path: string, untracked: boolean) => {
    const name = path.split("/").pop() ?? path;
    try {
      const dest = await save({ defaultPath: `${name}.patch`, filters: [{ name: "Patch", extensions: ["patch", "diff"] }] });
      if (!dest) return;
      await api.saveFilePatch(repo, path, untracked, dest);
      notify("info", t("menu.file.message.patchSaved", { path: dest }));
    } catch (e) {
      notify("error", errorText(e));
    }
  });
  const fileMenuCtx: FileMenuContext = useMemo(
    () => ({
      repo,
      run,
      dialogs,
      copy: (text, message) => {
        void navigator.clipboard.writeText(text);
        notify("info", message);
      },
      stage: (paths) => onStage(paths),
      unstage: (paths) => onUnstage(paths),
      runOp: (op) => runOp(op, undefined, "status"),
      ignore: (patterns) => onIgnore(patterns),
      deleteFile: (path) => void onDeleteFile(path),
      savePatch: (path, untracked) => void onSavePatch(path, untracked),
      openDiffTool: (path, staged) => api.openDiffTool(repo, prefs.diffTool, { kind: "working", path, staged }).catch((e) => notify("error", errorText(e))),
      openExternal: (path, kind) => api.openFileExternal(repo, path, kind, kind === "editor" ? prefs.editorCommand : undefined).catch((e) => notify("error", errorText(e))),
      openHistory: (path) => setFileDialog({ kind: "history", path }),
      openBlame: (path) => setFileDialog({ kind: "blame", path }),
      openEdit: (path) => setFileDialog({ kind: "edit", path }),
    }),
    [repo, run, dialogs, notify, runOp, onStage, onUnstage, onIgnore, onDeleteFile, onSavePatch, prefs.diffTool, prefs.editorCommand],
  );
  const onFileMenu = useEvent((e: React.MouseEvent, file: FileChange, staged: boolean) => {
    openMenu(e, fileMenu(fileMenuCtx, file, staged, !!statusRef.current?.operation, gateRef.current.held()));
  });
  const onFileEdited = useEvent(() => {
    notify("info", t("file.edit.message.saved", { path: fileDialog?.path ?? "" }));
    void refreshStatus();
  });
  const onConflictMergeTool = useEvent(() => {
    if (diffTarget) onMergeTool(diffTarget.file.path);
  });
  const onConfirmRestore = useEvent(() =>
    dialogs.confirm({
      title: t("repo.restoreConflict.confirm"),
      message: t("repo.restoreConflict.help"),
      confirmLabel: t("repo.restoreConflict.action"),
      danger: true,
    }),
  );
  const onToastError = useEvent((message: string) => notify("error", message));
  const onOpenCommitFile = useEvent((file: FileChange) => {
    if (selected) setDiffTarget({ kind: "commit", sha: selected, file });
  });
  const onViewChanges = useEvent(() => selectRow(WIP));
  const onReword = useEvent((base: string, steps: RebaseStep[]) => void run({ type: "interactiveRebase", base, steps }));

  // Derived props with stable identity while their data is unchanged.
  const rows = graph?.rows ?? EMPTY_ROWS;
  const shownCommits = useMemo(() => rows.filter((r) => !r.isWip).length, [rows]);
  const stagingActivePath = useMemo(() => (diffTarget?.kind === "working" ? { path: diffTarget.file.path, staged: diffTarget.staged } : null), [diffTarget]);
  const wipCount = useMemo(() => (status ? new Set([...status.staged, ...status.unstaged, ...status.conflicted].map((f) => f.path)).size : 0), [status]);
  const commitActivePath = diffTarget?.kind === "commit" ? diffTarget.file.path : null;

  const op = status?.operation ?? null;
  const repoName = repo.split("/").pop() ?? repo;
  const soloLabels = visibility.solo.map((r) => r.replace(/^refs\/(heads|remotes|tags)\//, ""));

  return (
    <GhActive.Provider value={active}>
      <div className={clsx("repo-view", busy && "busy")} aria-busy={!!busy}>
        <Toolbar
          repoName={repoName}
          repoPath={repo}
          branch={current}
          detached={!current && !!graph?.head}
          busy={busy}
          cancel={cancel}
          onCancel={cancelAction}
          showLabels={prefs.showToolbarLabels}
          defaultPull={prefs.defaultPull}
          stashCount={refs?.stashes.length ?? 0}
          leftOpen={leftShown}
          onToggleLeft={toggleLeft}
          undoLabel={undoState.undo}
          redoLabel={undoState.redo}
          onUndo={() => void undoRedo(false)}
          onRedo={() => void undoRedo(true)}
          onPull={pull}
          onPush={() => void run({ type: "push" })}
          onBranch={() => void f.createBranch("HEAD", current ?? "HEAD")}
          onStash={() => void f.stashSave()}
          onPop={() => void run({ type: "stashPop", index: 0 })}
          onTerminal={() => external("terminal")}
          onEditor={() => external("editor")}
          onFolder={() => external("folder")}
          onRefresh={() => {
            void refresh();
            // The same button re-reads pull requests, issues and Actions.
            window.dispatchEvent(new Event(GH_REFRESH));
          }}
          onSearch={openSearch}
        />
        {op && (
          <div className="op-banner" role="status">
            <strong>{t(OPERATION_STATUS[op])}</strong>
            <span>
              {status!.conflicted.length > 0
                ? t("repo.operation.help.conflicts", { n: status!.conflicted.length })
                : op === "merge"
                  ? t("repo.operation.help.resolvedMerge")
                  : t("repo.operation.help.resolved")}
            </span>
            <span className="spacer" />
            {op !== "merge" && (
              <button className="btn small primary" disabled={!!busy} onClick={() => void run({ type: "continueOperation" })}>
                {t(OPERATION_CONTINUE[op])}
              </button>
            )}
            <button
              className="btn small"
              disabled={!!busy}
              onClick={async () => {
                const ok = await dialogs.confirm({
                  title: t(OPERATION_ABORT_CONFIRM[op]),
                  message: t("repo.operation.help.abort"),
                  confirmLabel: t(OPERATION_ABORT[op]),
                  danger: true,
                });
                if (ok) await run({ type: "abortOperation" });
              }}
            >
              {t(OPERATION_ABORT[op])}
            </button>
          </div>
        )}
        <main className="main" style={{ ["--left-w" as string]: `${prefs.layout.left}px`, ["--side-w" as string]: `${prefs.layout.side}px` }}>
          {leftShown && (
            <LeftPanel
              ref={filterRef}
              refs={refs}
              shownCommits={shownCommits}
              filter={filter}
              onFilter={setFilter}
              soloed={soloed}
              hidden={hidden}
              onToggleSolo={onToggleSolo}
              onToggleHidden={onToggleHidden}
              onSelectSha={onSelectSha}
              onCheckoutLocal={onCheckoutLocal}
              onCheckoutRemote={onCheckoutRemote}
              onLocalMenu={onLocalMenu}
              onRemoteMenu={onRemoteMenu}
              onTagMenu={onTagMenu}
              onStashMenu={onStashMenu}
              onHoverSha={setHoverSha}
              github={githubNav}
            />
          )}
          {leftShown && (
            <Resizer
              className="panel-resizer"
              label={t("repo.layout.aria.leftWidth")}
              value={prefs.layout.left}
              min={160}
              max={520}
              onChange={(left) => update({ layout: { ...prefs.layout, left } })}
              onReset={() => update({ layout: { ...prefs.layout, left: DEFAULT_PREFS.layout.left } })}
            />
          )}
          {ghRoute && gh ? (
            <ErrorBoundary title="common.crash.title.github" action="common.ui.action.retry" resetKey={`${ghRoute.kind}/${ghRoute.id ?? ""}`}>
              <GithubPanel
                gh={gh}
                route={ghRoute}
                onRoute={setGhRoute}
                branch={current}
                localBranches={refs?.locals.map((b) => b.name) ?? []}
                onError={(m) => notify("error", m)}
                onCheckout={(branch) => {
                  setGhRoute(null);
                  // The pull request's branch may not have been fetched yet.
                  void run({ type: "fetch", prune: prefs.autoPrune }).then(() => run({ type: "checkoutRemote", remote: "origin", branch }));
                }}
              />
            </ErrorBoundary>
          ) : (
            <>
              <div className="center">
                {visibility.solo.length > 0 && !diffTarget && (
                  <div className="solo-banner">
                    <span>
                      Solo: <strong>{soloLabels.join(", ")}</strong>
                    </span>
                    <button className="btn small" onClick={() => saveVisibility({ ...visibility, solo: [] })}>
                      {t("repo.solo.action.clear")}
                    </button>
                  </div>
                )}
                {search && !diffTarget && (
                  <CommitSearch
                    query={search.query}
                    onQuery={(query) => setSearch((s) => (s ? { ...s, query } : s))}
                    matches={matches}
                    selected={selected}
                    onSelect={selectRow}
                    onClose={() => setSearch(null)}
                    searched={graph?.rows.filter((r) => !r.isWip).length ?? 0}
                    truncated={graph?.truncated ?? false}
                    focusKey={search.focusKey}
                  />
                )}
                {diffTarget?.kind === "working" && diffTarget.file.status === "U" ? (
                  <ConflictView
                    key={diffTarget.file.path}
                    repo={repo}
                    file={diffTarget.file}
                    epoch={diffEpoch}
                    busy={!!busy}
                    onClose={onCloseDiff}
                    onResolved={onFile}
                    onMergeTool={onConflictMergeTool}
                    onConfirmRestore={onConfirmRestore}
                    onError={onToastError}
                  />
                ) : diffTarget ? (
                  <DiffView
                    repo={repo}
                    target={diffTarget}
                    epoch={diffEpoch}
                    diff={diff}
                    loading={diffLoading}
                    error={diffError}
                    busy={!!busy}
                    full={diffFull}
                    onFull={onDiffFull}
                    onClose={onCloseDiff}
                    onExternal={onExternal}
                    onHunk={diffTarget.kind === "working" ? onHunk : undefined}
                    onFile={diffTarget.kind === "working" ? onFile : undefined}
                  />
                ) : (
                  <GraphView
                    rows={rows}
                    loading={graph === null}
                    columns={graph?.columns ?? 1}
                    head={graph?.head ?? null}
                    status={status}
                    selected={selected}
                    onSelect={selectRow}
                    onRowContextMenu={rowMenu}
                    onRefDoubleClick={onRefDoubleClick}
                    truncated={graph?.truncated ?? false}
                    loadingMore={loadingMore}
                    onLoadMore={onLoadMore}
                    me={me}
                    linked={hoverSha}
                    matches={matchSet}
                    wipSummary={draft.summary}
                    onWipSummary={onWipSummary}
                  />
                )}
              </div>
              <Resizer
                className="panel-resizer"
                label={t("repo.layout.aria.rightWidth")}
                value={prefs.layout.side}
                min={260}
                max={760}
                invert
                onChange={(side) => update({ layout: { ...prefs.layout, side } })}
                onReset={() => update({ layout: { ...prefs.layout, side: DEFAULT_PREFS.layout.side } })}
              />
              <aside className="side">
                {selected === WIP && status ? (
                  <StagingPanel
                    status={status}
                    branch={current}
                    busy={!!busy}
                    activePath={stagingActivePath}
                    onOpenFile={onOpenWorkingFile}
                    onStage={onStage}
                    onUnstage={onUnstage}
                    onStageAll={onStageAll}
                    onUnstageAll={onUnstageAll}
                    onCommit={onCommit}
                    draft={draft}
                    onDraft={setDraft}
                    onDiscardAll={onDiscardAll}
                    onMergeTool={onMergeTool}
                    onFileMenu={onFileMenu}
                  />
                ) : selected && selected !== WIP ? (
                  <CommitPanel
                    repo={repo}
                    detail={detail}
                    detailError={detailError}
                    onRetryDetail={() => setDetailEpoch((n) => n + 1)}
                    activePath={commitActivePath}
                    onOpenFile={onOpenCommitFile}
                    onSelectCommit={onSelectSha}
                    wipCount={wipCount}
                    onViewChanges={onViewChanges}
                    busy={!!busy}
                    head={graph?.head ?? null}
                    onReword={onReword}
                  />
                ) : (
                  <div className="panel">
                    <div className="empty">{graph ? t("repo.workingTree.empty") : t("common.ui.status.loading")}</div>
                  </div>
                )}
              </aside>
            </>
          )}
        </main>
        {fileDialog?.kind === "history" && <FileHistoryDialog repo={repo} path={fileDialog.path} onClose={() => setFileDialog(null)} onSelect={onFileCommit} />}
        {fileDialog?.kind === "blame" && <FileBlameDialog repo={repo} path={fileDialog.path} onClose={() => setFileDialog(null)} onSelect={onFileCommit} />}
        {fileDialog?.kind === "edit" && <FileEditDialog repo={repo} path={fileDialog.path} onClose={() => setFileDialog(null)} onSaved={onFileEdited} />}
        {rebaseBase && (
          <InteractiveRebase
            repo={repo}
            base={rebaseBase}
            onCancel={() => setRebaseBase(null)}
            onStart={(steps) => {
              setRebaseBase(null);
              void run({ type: "interactiveRebase", base: rebaseBase, steps });
            }}
          />
        )}
        <div className="toasts" aria-live="polite">
          {toasts.map((t) => (
            <div key={t.id} className={clsx("toast", t.kind)} role={t.kind === "error" ? "alert" : "status"}>
              <pre>{t.message}</pre>
              <button className="btn ghost small" onClick={() => setToasts((all) => all.filter((x) => x.id !== t.id))}>
                ✕
              </button>
            </div>
          ))}
        </div>
      </div>
    </GhActive.Provider>
  );
}
