import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "./api";
import { usePrefs } from "./prefs";
import type { Action, UndoState, CommitDetail, DiffTarget, FileChange, FileDiff, Graph, GraphRow, Operation, Refs, Status, Visibility } from "./types";
import { GraphView } from "./components/GraphView";
import { CommitSearch } from "./components/CommitSearch";
import { searchRows } from "./commitSearch";
import { StagingPanel, templateDraft, type CommitDraft } from "./components/StagingPanel";
import { CommitPanel } from "./components/CommitPanel";
import { DiffView } from "./components/DiffView";
import { LeftPanel } from "./components/LeftPanel";
import { Resizer } from "./components/Resizer";
import { InteractiveRebase } from "./components/InteractiveRebase";
import { DEFAULT_PREFS } from "./prefs";
import { Toolbar, type PullChoice } from "./components/Toolbar";
import { useContextMenu } from "./components/ContextMenu";
import { useDialogs } from "./components/Dialogs";
import type { Identity } from "./authors";
import { effectiveIdentity, IDENTITY_EVENT } from "./profiles";
import { commitMenu, flows, localBranchMenu, remoteBranchMenu, stashMenu, tagMenu, type MenuContext, type RunResult } from "./repoMenus";

const WIP = "WIP";
const POLL_MS = 4000;

const errorText = (e: unknown) => (typeof e === "string" ? e : e instanceof Error ? e.message : String(e));

const OPERATION_LABEL: Record<Operation, string> = {
  merge: "머지",
  rebase: "리베이스",
  "cherry-pick": "체리픽",
  revert: "리버트",
};

const BUSY_LABEL: Partial<Record<Action["type"], string>> = {
  fetch: "Fetch 중",
  pull: "Pull 중",
  push: "Push 중",
  merge: "머지 중",
  rebase: "리베이스 중",
  interactiveRebase: "리베이스 중",
  discardAll: "변경 버리는 중",
  checkout: "체크아웃 중",
  checkoutRemote: "체크아웃 중",
  deleteRemoteBranch: "원격 브랜치 삭제 중",
};

interface Toast {
  id: number;
  kind: "info" | "warn" | "error";
  message: string;
}

function loadVisibility(repo: string): Visibility {
  try {
    const v = JSON.parse(localStorage.getItem(`gitcrab.vis:${repo}`) ?? "{}");
    return { solo: v.solo ?? [], hidden: v.hidden ?? [] };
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
  const [graph, setGraph] = useState<Graph | null>(null);
  const [status, setStatus] = useState<Status | null>(null);
  const [refs, setRefs] = useState<Refs | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [detail, setDetail] = useState<CommitDetail | null>(null);
  const [diffTarget, setDiffTarget] = useState<DiffTarget | null>(null);
  const [diff, setDiff] = useState<FileDiff | null>(null);
  const [diffLoading, setDiffLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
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
  const [undoState, setUndoState] = useState<UndoState>({ undo: null, redo: null });
  const filterRef = useRef<HTMLInputElement>(null);
  const signature = useRef("");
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

  const refresh = useCallback(async () => {
    try {
      const [g, s, r, u] = await Promise.all([
        api.graph(repo, commitLimit, visibility),
        api.status(repo),
        api.refs(repo),
        api.undoState(repo),
      ]);
      setUndoState(u);
      signature.current = JSON.stringify([s, r]);
      loaded.current = true;
      setGraph(g);
      setStatus(s);
      setRefs(r);
      setSelected((cur) => (cur && g.rows.some((row) => row.sha === cur) ? cur : (g.rows[0]?.sha ?? null)));
    } catch (e) {
      if (!loaded.current) onUnavailable(errorText(e));
      else notify("error", errorText(e));
    } finally {
      setLoadingMore(false);
    }
  }, [repo, commitLimit, visibility, notify, onUnavailable]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // Effective author identity (local config overrides global); re-read when the tab gains focus.
  useEffect(() => {
    if (!active) return;
    const read = () =>
      api
        .gitConfig(repo)
        .then((c) => setMe(effectiveIdentity(c)))
        .catch(() => setMe(null));
    void read();
    // A profile switch changes who "me" is.
    window.addEventListener(IDENTITY_EVENT, read);
    return () => window.removeEventListener(IDENTITY_EVENT, read);
  }, [repo, active]);

  // Pick up changes made outside the app while this tab is visible.
  useEffect(() => {
    if (!active) return;
    const check = async () => {
      try {
        const [s, r] = await Promise.all([api.status(repo), api.refs(repo)]);
        if (JSON.stringify([s, r]) !== signature.current) void refresh();
      } catch {
        /* reported by the next explicit refresh */
      }
    };
    void check();
    const id = window.setInterval(check, POLL_MS);
    window.addEventListener("focus", check);
    return () => {
      window.clearInterval(id);
      window.removeEventListener("focus", check);
    };
  }, [active, repo, refresh]);

  const busyRef = useRef(busy);
  busyRef.current = busy;

  // Auto-fetch (Preferences > General). Silent unless it fails.
  useEffect(() => {
    if (!active || prefs.autoFetchMinutes <= 0) return;
    const id = window.setInterval(async () => {
      if (busyRef.current || !refs?.remoteNames.length) return;
      try {
        await api.action(repo, { type: "fetch", prune: prefs.autoPrune });
        void refresh();
      } catch {
        notify("warn", "자동 fetch에 실패했습니다. 직접 fetch해서 자세한 내용을 확인하세요.");
      }
    }, prefs.autoFetchMinutes * 60_000);
    return () => window.clearInterval(id);
  }, [active, repo, prefs.autoFetchMinutes, prefs.autoPrune, refs?.remoteNames.length, refresh, notify]);

  const run = useCallback(
    async (action: Action, opts?: { silent?: boolean }): Promise<RunResult> => {
      setBusy(BUSY_LABEL[action.type] ?? "작업 중");
      try {
        const outcome = await api.action(repo, action);
        notify(outcome.conflicts ? "warn" : "info", outcome.message);
        if (outcome.conflicts) setSelected(WIP);
        return { ok: true, outcome };
      } catch (e) {
        const error = errorText(e);
        if (!opts?.silent) notify("error", error);
        return { ok: false, error };
      } finally {
        await refresh();
        setBusy(null);
      }
    },
    [repo, notify, refresh],
  );

  const runOp = useCallback(
    async (op: () => Promise<unknown>, label = "작업 중") => {
      setBusy(label);
      try {
        await op();
        return true;
      } catch (e) {
        notify("error", errorText(e));
        return false;
      } finally {
        await refresh();
        setBusy(null);
      }
    },
    [notify, refresh],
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
    (full: string) =>
      saveVisibility({ ...visibility, solo: soloed.has(full) ? visibility.solo.filter((r) => r !== full) : [...visibility.solo, full] }),
    [visibility, soloed, saveVisibility],
  );
  const toggleHidden = useCallback(
    (full: string) =>
      saveVisibility({ ...visibility, hidden: hidden.has(full) ? visibility.hidden.filter((r) => r !== full) : [...visibility.hidden, full] }),
    [visibility, hidden, saveVisibility],
  );

  const current = graph?.branch ?? null;
  const menuCtx: MenuContext = useMemo(
    () => ({
      current,
      head: graph?.head ?? null,
      run,
      dialogs,
      copy: (text, what) => {
        void navigator.clipboard.writeText(text);
        notify("info", `${what} 복사됨`);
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
    if (!selected || selected === WIP) {
      setDetail(null);
      return;
    }
    let stale = false;
    setDetail(null);
    api
      .commitDetail(repo, selected)
      .then((d) => !stale && setDetail(d))
      .catch((e) => !stale && notify("error", errorText(e)));
    return () => {
      stale = true;
    };
  }, [repo, selected, notify]);

  // Diff for the open file; re-runs after each refresh so hunks match the index.
  useEffect(() => {
    if (!diffTarget) {
      setDiff(null);
      return;
    }
    let stale = false;
    setDiffLoading(true);
    const req =
      diffTarget.kind === "working"
        ? api.workingDiff(repo, diffTarget.file.path, diffTarget.staged, diffTarget.file.status === "?")
        : diffTarget.file.status === ""
          ? api.fileAt(repo, diffTarget.sha, diffTarget.file.path)
          : api.commitDiff(repo, diffTarget.sha, diffTarget.file.path, diffTarget.file.origPath);
    req
      .then((d) => !stale && setDiff(d))
      .catch((e) => !stale && notify("error", errorText(e)))
      .finally(() => !stale && setDiffLoading(false));
    return () => {
      stale = true;
    };
  }, [repo, diffTarget, status, notify]);

  // When staging moves a file between lists, follow it or close the diff.
  useEffect(() => {
    if (!status || diffTarget?.kind !== "working") return;
    const { file, staged } = diffTarget;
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
      else notify("warn", "그래프에 보이지 않는 커밋입니다. Solo/숨김 설정이나 커밋 수 제한을 확인하세요.");
    },
    [graph, selectRow, notify],
  );

  const undoRedo = useCallback(
    async (redo: boolean) => {
      if (busyRef.current) return;
      if (!(redo ? undoState.redo : undoState.undo)) {
        notify("info", redo ? "다시 실행할 작업이 없습니다" : "실행 취소할 작업이 없습니다");
        return;
      }
      setBusy(redo ? "다시 실행 중" : "실행 취소 중");
      try {
        notify("info", await (redo ? api.redo(repo) : api.undo(repo)));
      } catch (e) {
        notify("error", errorText(e));
      } finally {
        await refresh();
        setBusy(null);
      }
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

  const stageAll = useCallback(() => void runOp(() => api.stageAll(repo)), [repo, runOp]);
  const unstageAll = useCallback(() => void runOp(() => api.unstageAll(repo)), [repo, runOp]);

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
      }, "커밋 중");
      if (ok) {
        notify("info", "커밋 완료");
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

  const toggleLeft = useCallback(() => {
    setLeftOpen((o) => {
      localStorage.setItem("gitcrab.leftPanel", o ? "closed" : "open");
      return !o;
    });
  }, []);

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
      if (document.querySelector(".dialog-backdrop, .ctx-backdrop, .prefs")) return;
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
        if (!leftOpen) toggleLeft();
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
  }, [active, graph, selected, diffTarget, stageAll, unstageAll, selectRow, f, current, run, prefs.autoPrune, toggleLeft, leftOpen, openSearch]);

  const rowMenu = (e: React.MouseEvent, row: GraphRow) => {
    selectRow(row.sha);
    openMenu(e, commitMenu(menuCtx, row, stageAll, unstageAll));
  };

  const op = status?.operation ?? null;
  const repoName = repo.split("/").pop() ?? repo;
  const soloLabels = visibility.solo.map((r) => r.replace(/^refs\/(heads|remotes|tags)\//, ""));

  return (
    <div className={`repo-view${busy ? " busy" : ""}`} aria-busy={!!busy}>
      <Toolbar
        repoName={repoName}
        repoPath={repo}
        branch={current}
        detached={!current && !!graph?.head}
        busy={busy}
        showLabels={prefs.showToolbarLabels}
        defaultPull={prefs.defaultPull}
        stashCount={refs?.stashes.length ?? 0}
        leftOpen={leftOpen}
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
        onRefresh={() => void refresh()}
        onSearch={openSearch}
      />
      {op && (
        <div className="op-banner" role="status">
          <strong>{OPERATION_LABEL[op]} 진행 중</strong>
          <span>
            {status!.conflicted.length > 0
              ? `충돌 파일 ${status!.conflicted.length}개를 해결하고 스테이징하세요.`
              : op === "merge"
                ? "충돌이 해결되었습니다. 커밋하면 머지가 완료됩니다."
                : "충돌이 해결되었습니다. 계속 진행할 수 있습니다."}
          </span>
          <span className="spacer" />
          {op !== "merge" && (
            <button className="btn small primary" disabled={!!busy} onClick={() => void run({ type: "continueOperation" })}>
              {OPERATION_LABEL[op]} 계속
            </button>
          )}
          <button
            className="btn small"
            disabled={!!busy}
            onClick={async () => {
              const ok = await dialogs.confirm({
                title: `${OPERATION_LABEL[op]}를 중단할까요?`,
                message: "작업 시작 전 상태로 돌아갑니다. 해결한 충돌 내용도 사라집니다.",
                confirmLabel: `${OPERATION_LABEL[op]} 중단`,
                danger: true,
              });
              if (ok) await run({ type: "abortOperation" });
            }}
          >
            {OPERATION_LABEL[op]} 중단
          </button>
        </div>
      )}
      <main className="main" style={{ ["--left-w" as string]: `${prefs.layout.left}px`, ["--side-w" as string]: `${prefs.layout.side}px` }}>
        {leftOpen && (
          <LeftPanel
            ref={filterRef}
            refs={refs}
            shownCommits={graph?.rows.filter((r) => !r.isWip).length ?? 0}
            filter={filter}
            onFilter={setFilter}
            soloed={soloed}
            hidden={hidden}
            onToggleSolo={toggleSolo}
            onToggleHidden={toggleHidden}
            onSelectSha={jumpTo}
            onCheckoutLocal={(b) => void run({ type: "checkout", target: b.name })}
            onCheckoutRemote={(r) => void run({ type: "checkoutRemote", remote: r.remote, branch: r.branch })}
            onLocalMenu={(e, b) => openMenu(e, localBranchMenu(menuCtx, b))}
            onRemoteMenu={(e, r) => openMenu(e, remoteBranchMenu(menuCtx, r))}
            onTagMenu={(e, t) => openMenu(e, tagMenu(menuCtx, t))}
            onStashMenu={(e, s) => openMenu(e, stashMenu(menuCtx, s))}
            onHoverSha={setHoverSha}
          />
        )}
        {leftOpen && (
          <Resizer
            className="panel-resizer"
            label="왼쪽 패널 너비"
            value={prefs.layout.left}
            min={160}
            max={520}
            onChange={(left) => update({ layout: { ...prefs.layout, left } })}
            onReset={() => update({ layout: { ...prefs.layout, left: DEFAULT_PREFS.layout.left } })}
          />
        )}
        <div className="center">
          {visibility.solo.length > 0 && !diffTarget && (
            <div className="solo-banner">
              <span>
                Solo: <strong>{soloLabels.join(", ")}</strong>
              </span>
              <button className="btn small" onClick={() => saveVisibility({ ...visibility, solo: [] })}>
                Solo 해제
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
          {diffTarget ? (
            <DiffView
              target={diffTarget}
              diff={diff}
              loading={diffLoading}
              busy={!!busy}
              onClose={() => setDiffTarget(null)}
              onExternal={() =>
                api
                  .openDiffTool(
                    repo,
                    prefs.diffTool,
                    diffTarget.kind === "working"
                      ? { kind: "working", path: diffTarget.file.path, staged: diffTarget.staged }
                      : { kind: "commit", sha: diffTarget.sha, path: diffTarget.file.path },
                  )
                  .catch((e) => notify("error", errorText(e)))
              }
              onHunk={
                diffTarget.kind === "working"
                  ? (i) => void runOp(() => api.applyHunk(repo, diffTarget.file.path, i, diffTarget.staged))
                  : undefined
              }
              onFile={
                diffTarget.kind === "working"
                  ? () =>
                      void runOp(() =>
                        diffTarget.staged ? api.unstage(repo, [diffTarget.file.path]) : api.stage(repo, [diffTarget.file.path]),
                      )
                  : undefined
              }
            />
          ) : (
            <GraphView
              rows={graph?.rows ?? []}
              columns={graph?.columns ?? 1}
              head={graph?.head ?? null}
              status={status}
              selected={selected}
              onSelect={selectRow}
              onRowContextMenu={rowMenu}
              onRefDoubleClick={(ref) => {
                if (ref.kind === "local" && !ref.isHead) void run({ type: "checkout", target: ref.name });
                else if (ref.kind === "remote") {
                  const r = refs?.remotes.find((x) => x.name === ref.name);
                  if (r) void run({ type: "checkoutRemote", remote: r.remote, branch: r.branch });
                }
              }}
              truncated={graph?.truncated ?? false}
              loadingMore={loadingMore}
              onLoadMore={loadMore}
              me={me}
              linked={hoverSha}
              matches={matchSet}
              wipSummary={draft.summary}
              onWipSummary={(summary) => setDraft((d) => ({ ...d, summary }))}
            />
          )}
        </div>
        <Resizer
          className="panel-resizer"
          label="오른쪽 패널 너비"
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
              activePath={diffTarget?.kind === "working" ? { path: diffTarget.file.path, staged: diffTarget.staged } : null}
              onOpenFile={(file: FileChange, staged) => setDiffTarget({ kind: "working", file, staged })}
              onStage={(paths) => void runOp(() => api.stage(repo, paths))}
              onUnstage={(paths) => void runOp(() => api.unstage(repo, paths))}
              onStageAll={stageAll}
              onUnstageAll={unstageAll}
              onCommit={commit}
              draft={draft}
              onDraft={setDraft}
              onDiscardAll={async () => {
                const n = new Set([...status.staged, ...status.unstaged, ...status.conflicted].map((f) => f.path)).size;
                const ok = await dialogs.confirm({
                  title: `변경된 파일 ${n}개를 모두 버릴까요?`,
                  message: "staged·unstaged 변경과 새로 만든 파일이 전부 삭제됩니다. 이 작업은 되돌릴 수 없습니다. (.gitignore로 무시되는 파일은 남습니다.)",
                  confirmLabel: "모두 버리기",
                  danger: true,
                });
                if (ok) {
                  setDiffTarget(null);
                  await run({ type: "discardAll" });
                }
              }}
              onMergeTool={(path) => {
                notify("info", "머지 도구를 여는 중… 저장하고 닫으면 해결로 표시됩니다.");
                api.openMergeTool(repo, prefs.mergeTool, path).catch((e) => notify("error", errorText(e)));
              }}
            />
          ) : selected && selected !== WIP ? (
            <CommitPanel
              repo={repo}
              detail={detail}
              activePath={diffTarget?.kind === "commit" ? diffTarget.file.path : null}
              onOpenFile={(file) => setDiffTarget({ kind: "commit", sha: selected, file })}
              onSelectCommit={jumpTo}
              wipCount={status ? new Set([...status.staged, ...status.unstaged, ...status.conflicted].map((f) => f.path)).size : 0}
              onViewChanges={() => selectRow(WIP)}
              busy={!!busy}
              head={graph?.head ?? null}
              onReword={(base, steps) => void run({ type: "interactiveRebase", base, steps })}
            />
          ) : (
            <div className="panel">
              <div className="empty">{graph ? "작업 트리가 깨끗합니다." : "불러오는 중…"}</div>
            </div>
          )}
        </aside>
      </main>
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
          <div key={t.id} className={`toast ${t.kind}`} role={t.kind === "error" ? "alert" : "status"}>
            <pre>{t.message}</pre>
            <button className="btn ghost small" onClick={() => setToasts((all) => all.filter((x) => x.id !== t.id))}>
              ✕
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

