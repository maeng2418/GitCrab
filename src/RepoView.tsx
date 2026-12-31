import { useCallback, useMemo, useRef, useState } from "react";
import { clsx } from "clsx";
import { api } from "./api";
import { usePrefs } from "./prefs";
import { t } from "./i18n";
import { createBusyGate } from "./busyGate";
import type { FileChange, GraphRow, RebaseStep } from "./types";
import { useEvent } from "./useEvent";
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
import { Toolbar, type PullChoice } from "./components/Toolbar";
import { useDialogs } from "./components/Dialogs";
import { appAuthor, useProfiles } from "./profiles";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { GithubPanel } from "./components/github/GithubPanel";
import { GH_REFRESH, GhActive } from "./components/github/shared";
import { errorText } from "./errors";
import { FileHistoryDialog } from "./components/FileHistoryDialog";
import { FileBlameDialog } from "./components/FileBlameDialog";
import { FileEditDialog } from "./components/FileEditDialog";
import { RemoteDialog } from "./components/RemoteDialog";
import { OperationBanner } from "./repo/OperationBanner";
import { Toasts } from "./repo/Toasts";
import { useAutoFetch } from "./repo/useAutoFetch";
import { useChangePoll } from "./repo/useChangePoll";
import { useCommitDetail } from "./repo/useCommitDetail";
import { useDiff } from "./repo/useDiff";
import { useGitActions } from "./repo/useGitActions";
import { useIdentity } from "./repo/useIdentity";
import { useLeftPanel } from "./repo/useLeftPanel";
import { useRefMenus } from "./repo/useRefMenus";
import { useRepoGithub } from "./repo/useRepoGithub";
import { useRepoShortcuts } from "./repo/useRepoShortcuts";
import { useRepoState } from "./repo/useRepoState";
import { useToasts } from "./repo/useToasts";
import { useVisibility } from "./repo/useVisibility";
import { useWorkingFiles } from "./repo/useWorkingFiles";
import { WIP } from "./repo/wip";

// Shared empty default so GraphView's `rows` prop keeps its identity before the graph loads.
const EMPTY_ROWS: GraphRow[] = [];

interface Props {
  repo: string;
  active: boolean;
  /** The repo could not be loaded at all (moved/deleted). */
  onUnavailable: (error: string) => void;
}

export function RepoView({ repo, active, onUnavailable }: Props) {
  const { prefs, update } = usePrefs();
  const dialogs = useDialogs();
  const { active: profile, syncGitConfig } = useProfiles();
  const { authorName, authorEmail } = appAuthor(profile, syncGitConfig);
  const account = profile?.github?.trim() || null;
  const { gh, route: ghRoute, setRoute: setGhRoute, nav: githubNav, redetect } = useRepoGithub({ repo, active, account });
  const [selected, setSelected] = useState<string | null>(null);
  const { visibility, soloed, hidden, toggleSolo, toggleHidden, clearSolo } = useVisibility(repo);
  const [filter, setFilter] = useState("");
  const [hoverSha, setHoverSha] = useState<string | null>(null);
  const [search, setSearch] = useState<{ query: string; focusKey: number } | null>(null);
  // Lives here so the WIP row and the staging panel edit the same message, and it survives switching commits.
  const [draft, setDraft] = useState<CommitDraft>(() => templateDraft(prefs));
  const [rebaseBase, setRebaseBase] = useState<string | null>(null);
  // Connecting a remote; `push` when a push asked for it and continues afterwards.
  const [remoteDialog, setRemoteDialog] = useState<{ push: boolean } | null>(null);
  const filterRef = useRef<HTMLInputElement>(null);
  // One git operation at a time. Synchronous, unlike the busy state: a follow-up (push after
  // commit) starts the moment the previous finally releases the gate. The background loops read it too.
  const [gate] = useState(createBusyGate);

  const { toasts, notify, dismiss } = useToasts();

  const { graph, status, refs, undoState, fingerprint, loadingMore, loadMore, refresh, refreshStatus, syncIfChanged } = useRepoState({
    repo,
    pageSize: prefs.graphCommitLimit,
    visibility,
    notify,
    onUnavailable,
    onGraph: ({ rows }) => setSelected((cur) => (cur && rows.some((row) => row.sha === cur) ? cur : (rows[0]?.sha ?? null))),
    onStatus: () => statusApplied(),
  });

  const me = useIdentity({ repo, active, authorName, authorEmail });

  useChangePoll({ active, gate, fingerprint, syncIfChanged });

  useAutoFetch({
    repo,
    active,
    minutes: prefs.autoFetchMinutes,
    prune: prefs.autoPrune,
    hasRemotes: !!refs?.remoteNames.length,
    gate,
    syncIfChanged,
    notify,
  });

  const { busy, cancel, cancelAction, run, runOp, undoRedo } = useGitActions({
    repo,
    active,
    gate,
    undoState,
    refresh,
    refreshStatus,
    notify,
    dialogs,
    onConflicts: () => setSelected(WIP),
    onNoRemote: () => setRemoteDialog({ push: true }),
  });

  const current = graph?.branch ?? null;
  const refMenus = useRefMenus({ graph, refs, run, dialogs, notify, visibility: { soloed, hidden, toggleSolo, toggleHidden }, interactiveRebase: setRebaseBase });
  const f = refMenus.flows;

  const { detail, error: detailError, retry: retryDetail } = useCommitDetail({ repo, selected, notify });

  const {
    target: diffTarget,
    setTarget: setDiffTarget,
    full: diffFull,
    setFull: setDiffFull,
    epoch: diffEpoch,
    diff,
    loading: diffLoading,
    error: diffError,
    statusApplied,
  } = useDiff({ repo, active, status, notify });

  const selectRow = useCallback(
    (sha: string) => {
      setSelected(sha);
      setDiffTarget((t) => (t && (sha === WIP ? t.kind === "working" : t.kind === "commit" && t.sha === sha) ? t : null));
    },
    [setDiffTarget],
  );

  const jumpTo = useCallback(
    (sha: string) => {
      if (graph?.rows.some((r) => r.sha === sha)) selectRow(sha);
      else notify("warn", t("repo.graph.message.commitHidden"));
    },
    [graph, selectRow, notify],
  );

  const files = useWorkingFiles({ repo, gate, status, target: diffTarget, setTarget: setDiffTarget, run, runOp, refreshStatus, dialogs, notify });
  const { fileDialog, setFileDialog, stageAll, unstageAll } = files;

  const pull = useCallback(
    (choice: PullChoice, makeDefault: boolean) => {
      if (makeDefault) update({ defaultPull: choice });
      void run(choice === "fetch" ? { type: "fetch", prune: prefs.autoPrune } : { type: "pull", mode: choice });
    },
    [run, update, prefs.autoPrune],
  );

  const external = useCallback(
    (kind: "editor" | "terminal" | "folder") => {
      const command = kind === "editor" ? prefs.editorCommand : kind === "terminal" ? prefs.terminalApp : undefined;
      api.openExternal(repo, kind, command).catch((e) => notify("error", errorText(e)));
    },
    [repo, prefs.editorCommand, prefs.terminalApp, notify],
  );

  const { leftShown, toggleLeft } = useLeftPanel(!!diffTarget && !(ghRoute && gh));

  // Find-in-graph (Cmd/Ctrl+F): the graph must be showing, so an open diff is closed.
  const openSearch = useCallback(() => {
    setDiffTarget(null);
    setSearch((s) => ({ query: s?.query ?? "", focusKey: (s?.focusKey ?? 0) + 1 }));
  }, [setDiffTarget]);
  const matches = useMemo(() => (search && graph ? searchRows(graph.rows, search.query) : []), [search?.query, graph]); // eslint-disable-line react-hooks/exhaustive-deps
  const matchSet = useMemo(() => (search?.query.trim() ? new Set(matches) : null), [matches, search?.query]);

  const createBranch = useEvent(() => void f.createBranch("HEAD", current ?? "HEAD"));
  const fetch = useEvent(() => void run({ type: "fetch", prune: prefs.autoPrune }));
  const focusFilter = useEvent(() => filterRef.current?.focus());
  const onCloseDiff = useEvent(() => setDiffTarget(null));
  useRepoShortcuts({
    active,
    graph,
    selected,
    diffOpen: !!diffTarget,
    leftShown,
    stageAll,
    unstageAll,
    createBranch,
    fetch,
    toggleLeft,
    openSearch,
    focusFilter,
    closeDiff: onCloseDiff,
    selectRow,
  });

  // Stable callbacks for the memoized panels: identity never changes, the latest closure is always called.
  const rowMenu = useEvent((e: React.MouseEvent, row: GraphRow) => {
    selectRow(row.sha);
    refMenus.onRowMenu(e, row, stageAll, unstageAll);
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
  const onAddRemote = useEvent(() => setRemoteDialog({ push: false }));
  const onLoadMore = useEvent(() => loadMore());
  const onWipSummary = useEvent((summary: string) => setDraft((d) => ({ ...d, summary })));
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
          onBranch={createBranch}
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
        {op && <OperationBanner operation={op} conflicts={status!.conflicted.length} busy={!!busy} run={run} />}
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
              onToggleSolo={refMenus.onToggleSolo}
              onToggleHidden={refMenus.onToggleHidden}
              onSelectSha={onSelectSha}
              onAddRemote={onAddRemote}
              onCheckoutLocal={refMenus.onCheckoutLocal}
              onCheckoutRemote={refMenus.onCheckoutRemote}
              onLocalMenu={refMenus.onLocalMenu}
              onRemoteMenu={refMenus.onRemoteMenu}
              onTagMenu={refMenus.onTagMenu}
              onStashMenu={refMenus.onStashMenu}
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
                    <button className="btn small" onClick={clearSolo}>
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
                    onResolved={files.onFile}
                    onMergeTool={files.onConflictMergeTool}
                    onConfirmRestore={files.onConfirmRestore}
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
                    onFull={setDiffFull}
                    onClose={onCloseDiff}
                    onExternal={files.onExternal}
                    onHunk={diffTarget.kind === "working" ? files.onHunk : undefined}
                    onFile={diffTarget.kind === "working" ? files.onFile : undefined}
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
                    onRefDoubleClick={refMenus.onRefDoubleClick}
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
                    onOpenFile={files.onOpenWorkingFile}
                    onStage={files.onStage}
                    onUnstage={files.onUnstage}
                    onStageAll={files.onStageAll}
                    onUnstageAll={files.onUnstageAll}
                    onCommit={files.onCommit}
                    draft={draft}
                    onDraft={setDraft}
                    onDiscardAll={files.onDiscardAll}
                    onMergeTool={files.onMergeTool}
                    onFileMenu={files.onFileMenu}
                  />
                ) : selected && selected !== WIP ? (
                  <CommitPanel
                    repo={repo}
                    detail={detail}
                    detailError={detailError}
                    onRetryDetail={retryDetail}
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
        {fileDialog?.kind === "edit" && <FileEditDialog repo={repo} path={fileDialog.path} onClose={() => setFileDialog(null)} onSaved={files.onFileEdited} />}
        {remoteDialog && (
          <RemoteDialog
            repo={repo}
            account={account}
            push={remoteDialog.push}
            onCancel={() => setRemoteDialog(null)}
            onDone={() => {
              setRemoteDialog(null);
              redetect();
              void run(remoteDialog.push ? { type: "push" } : { type: "fetch", prune: false });
            }}
          />
        )}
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
        <Toasts toasts={toasts} dismiss={dismiss} />
      </div>
    </GhActive.Provider>
  );
}
