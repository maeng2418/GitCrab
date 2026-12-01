import { useEffect, useMemo, useRef, useState } from "react";
import { hunkTail, mergeBlocker, parsePatch, runState, RUN_LABEL, threadComments, type GhCommit, type GhFile, type GhPull, type GhReviewComment, type GithubApi, type MergeMethod, type ReviewEvent } from "../../github";
import { useContextMenu, type MenuItem } from "../ContextMenu";
import { useDialogs } from "../Dialogs";
import { ColumnResizer, ago, Avatar, Body, CommentCard, Composer, errorText, LabelChip, Loading, SideSection, StatePill, useLoad, useRefresh, PanelToggle, useGhPanels, CloseToGraph } from "./shared";

export interface DetailProps {
  api: GithubApi;
  /** Login of the signed-in account; decides which comments can be edited. */
  me: string;
  number: number;
  /** The list should be read again (state, title or counts changed). */
  onChanged: () => void;
  onOpenUrl: (url: string) => void;
  onError: (message: string) => void;
}

const MERGE_LABEL: Record<MergeMethod, string> = { squash: "Squash and merge", merge: "Merge commit 만들기", rebase: "Rebase and merge" };
const REVIEW_LABEL: Record<string, string> = { APPROVED: "승인", CHANGES_REQUESTED: "변경 요청", COMMENTED: "코멘트", DISMISSED: "철회됨", PENDING: "작성 중" };

/** Opens a checklist menu at the clicked button. */
export function usePicker() {
  const openMenu = useContextMenu();
  return (anchor: HTMLElement, options: string[], selected: string[], onToggle: (name: string, on: boolean) => void, empty: string) => {
    const r = anchor.getBoundingClientRect();
    const items: MenuItem[] = options.length
      ? options.map((name) => ({ label: name, checked: selected.includes(name), onClick: () => onToggle(name, !selected.includes(name)) }))
      : [{ label: empty, disabled: true }];
    openMenu({ clientX: r.left, clientY: r.bottom + 2 }, items);
  };
}

/** The signed-in user's review: a comment and one of three verdicts, kept apart from merging. */
function ReviewBox(p: { own: boolean; mine: string | null; onSubmit: (event: ReviewEvent, body: string) => Promise<unknown> }) {
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState<ReviewEvent | null>(null);
  const [error, setError] = useState<string | null>(null);
  const submit = async (event: ReviewEvent) => {
    if (event !== "APPROVE" && !body.trim()) return setError("코멘트를 입력하세요");
    setBusy(event);
    setError(null);
    try {
      await p.onSubmit(event, body.trim());
      setBody("");
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(null);
    }
  };
  return (
    <section className="gh-review" aria-label="내 리뷰">
      <div className="gh-review-head">
        <strong>내 리뷰</strong>
        <span className={`gh-verdict ${p.mine?.toLowerCase() ?? ""}`}>{p.mine ? REVIEW_LABEL[p.mine] : "아직 제출 안 함"}</span>
      </div>
      <textarea className="input" rows={3} value={body} placeholder={p.own ? "리뷰 코멘트" : "리뷰 코멘트 (승인은 선택)"} aria-label="리뷰 코멘트" onChange={(e) => (setBody(e.target.value), setError(null))} />
      {error && (
        <div className="gh-error" role="alert">
          {error}
        </div>
      )}
      {/* GitHub does not let authors approve or request changes on their own pull request. */}
      {p.own ? (
        <button className="btn" disabled={!!busy} onClick={() => void submit("COMMENT")}>
          {busy === "COMMENT" ? "제출 중…" : "코멘트 남기기"}
        </button>
      ) : (
        <>
          <button className="btn gh-approve" disabled={!!busy} onClick={() => void submit("APPROVE")}>
            {busy === "APPROVE" ? "제출 중…" : "승인"}
          </button>
          <div className="gh-review-row">
            <button className="btn gh-request" disabled={!!busy} onClick={() => void submit("REQUEST_CHANGES")}>
              {busy === "REQUEST_CHANGES" ? "제출 중…" : "변경 요청"}
            </button>
            <button className="btn" disabled={!!busy} onClick={() => void submit("COMMENT")}>
              {busy === "COMMENT" ? "제출 중…" : "코멘트만"}
            </button>
          </div>
        </>
      )}
    </section>
  );
}

function Thread(p: {
  root: GhReviewComment;
  comments: GhReviewComment[];
  me: string;
  /** null when GitHub did not report the thread's state. */
  resolved: boolean | null;
  onReply: (body: string) => Promise<unknown>;
  onEdit: (id: number, body: string) => Promise<unknown>;
  onDelete: (id: number) => Promise<unknown>;
  onResolve?: () => void;
  onShowInFile: () => void;
}) {
  // A settled conversation folds to one row; an open one shows in full.
  const [open, setOpen] = useState(!p.resolved);
  const [replying, setReplying] = useState(false);
  useEffect(() => setOpen(!p.resolved), [p.resolved]);
  const lines = useMemo(() => hunkTail(p.root.diff_hunk), [p.root.diff_hunk]);
  const file = p.root.path.split("/").pop();
  const badge = p.resolved === null ? null : <span className={`gh-thread-state ${p.resolved ? "resolved" : "open"}`}>{p.resolved ? "해결됨" : "미해결"}</span>;
  if (!open) {
    return (
      <button className="gh-thread-folded" aria-expanded={false} onClick={() => setOpen(true)}>
        <span aria-hidden>▸</span>
        {badge}
        <span className="mono gh-thread-file" title={p.root.path}>
          {file}
        </span>
        <span className="dim">
          {p.root.line ? `${p.root.line}행 · ` : ""}코멘트 {p.comments.length}개 · {p.root.user.login}
        </span>
      </button>
    );
  }
  return (
    <div className={`gh-thread${p.resolved === false ? " open" : ""}`}>
      <div className="gh-thread-path">
        {p.resolved && (
          <button className="gh-link" aria-expanded onClick={() => setOpen(false)} aria-label="대화 접기">
            ▾
          </button>
        )}
        {badge}
        <span className="mono gh-thread-file" title={p.root.path}>
          {p.root.path}
        </span>
        {p.root.line && <span className="dim">{p.root.line}행</span>}
        <span className="spacer" />
        <button className="gh-link" onClick={p.onShowInFile}>
          파일에서 보기
        </button>
      </div>
      <div className="gh-hunk mono" aria-label="코멘트가 달린 코드">
        {lines.map((l, i) => (
          <div key={i} className={l.kind}>
            <span className="gh-hunk-no">{l.newLine ?? l.oldLine}</span>
            <span className="gh-patch-mark" aria-hidden>
              {l.kind === "add" ? "+" : l.kind === "del" ? "−" : " "}
            </span>
            <span className="gh-hunk-text">{l.text || " "}</span>
          </div>
        ))}
      </div>
      {p.comments.map((c) => (
        <CommentCard key={c.id} bare login={c.user.login} time={c.created_at} body={c.body} canEdit={c.user.login === p.me} onEdit={(body) => p.onEdit(c.id, body)} onDelete={() => p.onDelete(c.id)} />
      ))}
      <div className="gh-thread-reply">
        {replying ? (
          <Composer placeholder="답글 작성…" submitLabel="답글" rows={2} autoFocus onCancel={() => setReplying(false)} onSubmit={(body) => p.onReply(body).then(() => setReplying(false))} />
        ) : (
          <div className="gh-thread-actions">
            <button className="gh-reply-open" onClick={() => setReplying(true)}>
              답글 달기…
            </button>
            {p.onResolve && (
              <button className="btn" onClick={p.onResolve}>
                {p.resolved ? "해결 취소" : "대화 해결"}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function FileDiff(p: { file: GhFile; /** Omitted for a read-only diff (a single commit). */ onComment?: (line: number, side: "LEFT" | "RIGHT", body: string) => Promise<unknown>; /** Line to bring into view (from "파일에서 보기"); 0 means the file itself. */ focusLine?: number | null; focusSide?: "LEFT" | "RIGHT"; focusKey?: number }) {
  const lines = useMemo(() => (p.file.patch ? parsePatch(p.file.patch) : []), [p.file.patch]);
  const [at, setAt] = useState<number | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  // A comment on a removed line counts in the old file; otherwise the new file's numbering applies.
  const byNew = lines.findIndex((l) => l.newLine === p.focusLine);
  const byOld = lines.findIndex((l) => l.kind === "del" && l.oldLine === p.focusLine);
  const focused = !p.focusLine ? -1 : p.focusSide === "LEFT" ? (byOld >= 0 ? byOld : byNew) : byNew >= 0 ? byNew : byOld;
  useEffect(() => {
    if (p.focusLine === null || p.focusLine === undefined) return;
    const row = rootRef.current?.querySelector<HTMLElement>(".gh-patch-line.focused");
    (row ?? rootRef.current)?.scrollIntoView({ block: row ? "center" : "start" });
  }, [p.focusLine, p.focusKey]);
  return (
    <div className="gh-file" ref={rootRef}>
      <div className="gh-file-head">
        <span className="mono">{p.file.filename}</span>
        <span className="gh-add">+{p.file.additions}</span>
        <span className="gh-del">−{p.file.deletions}</span>
      </div>
      {!p.file.patch && <div className="gh-empty dim">diff를 표시할 수 없는 파일입니다 (바이너리이거나 너무 큼).</div>}
      <div className="gh-patch mono">
        {lines.map((l, i) => (
          <div key={i}>
            <div className={`gh-patch-line ${l.kind}${i === focused ? " focused" : ""}`}>
              {l.kind === "hunk" ? (
                <span className="gh-patch-gutter" />
              ) : !p.onComment ? (
                <span className="gh-patch-gutter">
                  <span>{l.oldLine ?? ""}</span>
                  <span>{l.newLine ?? ""}</span>
                </span>
              ) : (
                <button className="gh-patch-gutter" title="이 줄에 코멘트" aria-label={`${l.newLine ?? l.oldLine}행에 코멘트`} onClick={() => setAt(at === i ? null : i)}>
                  <span>{l.oldLine ?? ""}</span>
                  <span>{l.newLine ?? ""}</span>
                </button>
              )}
              <span className="gh-patch-mark" aria-hidden>
                {l.kind === "add" ? "+" : l.kind === "del" ? "−" : " "}
              </span>
              <span className="gh-patch-text">{l.text}</span>
            </div>
            {at === i && p.onComment && (
              <div className="gh-patch-compose">
                <Composer
                  placeholder="이 줄에 대한 리뷰 코멘트"
                  submitLabel="코멘트 달기"
                  rows={2}
                  autoFocus
                  onCancel={() => setAt(null)}
                  onSubmit={(body) => p.onComment!((l.kind === "del" ? l.oldLine : l.newLine)!, l.kind === "del" ? "LEFT" : "RIGHT", body).then(() => setAt(null))}
                />
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

/** A commit of the pull request; opens to its full message and the diff of that commit alone. */
function CommitRow({ api, commit }: { api: GithubApi; commit: GhCommit }) {
  const [open, setOpen] = useState(false);
  const detail = useLoad(() => (open ? api.commit(commit.sha) : Promise.resolve(null)), [open]);
  const [subject, ...rest] = commit.commit.message.split("\n");
  const body = rest.join("\n").trim();
  return (
    <li className="gh-commit">
      <button className={`gh-row${open ? " on" : ""}`} aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <span className="gh-commit-caret" aria-hidden>
          {open ? "▾" : "▸"}
        </span>
        <span className="mono dim">{commit.sha.slice(0, 7)}</span>
        <span className="gh-row-title">{subject}</span>
        <span className="dim small gh-row-end">
          {commit.commit.author.name} · {ago(commit.commit.author.date)}
        </span>
      </button>
      {open && (
        <div className="gh-commit-detail">
          {body && <pre className="gh-commit-message">{body}</pre>}
          {!detail.data ? <Loading error={detail.error} what="커밋 변경 내용을" /> : detail.data.files?.length ? detail.data.files.map((f) => <FileDiff key={f.filename} file={f} />) : <div className="gh-empty dim">변경된 파일이 없습니다.</div>}
        </div>
      )}
    </li>
  );
}

export function PullDetail({ api, me, number, onChanged, onOpenUrl, onError, onCheckout }: DetailProps & { onCheckout: (branch: string) => void }) {
  const [tab, setTab] = useState<"talk" | "commits" | "files" | "checks">("talk");
  const [filter, setFilter] = useState<"all" | "unresolved" | "code">("all");
  const [focus, setFocus] = useState<{ path: string; line: number; side?: "LEFT" | "RIGHT"; key: number } | null>(null);
  const panels = useGhPanels();
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const dialogs = useDialogs();
  const openMenu = useContextMenu();
  const pick = usePicker();

  const pull = useLoad(() => api.pull(number));
  const talk = useLoad(async () => {
    const [comments, reviews, reviewComments, threads, decision] = await Promise.all([api.comments(number), api.reviews(number), api.reviewComments(number), api.threads(number).catch(() => []), api.reviewDecision(number).catch(() => null)]);
    return { comments, reviews, reviewComments, threads, decision };
  });
  const sha = pull.data?.head.sha;
  const checks = useLoad(() => (sha ? api.checks(sha).then((c) => c.check_runs) : Promise.resolve([])), [sha]);
  const files = useLoad(() => (tab === "files" ? api.pullFiles(number) : Promise.resolve(null)), [tab === "files"]);
  const commits = useLoad(() => (tab === "commits" ? api.pullCommits(number) : Promise.resolve(null)), [tab === "commits"]);
  const repoInfo = useLoad(() => api.repo());
  useRefresh(pull.reload, talk.reload, checks.reload, files.reload, commits.reload);

  if (!pull.data) return <Loading error={pull.error} what="Pull Request를" />;
  const pr: GhPull = pull.data;
  const state = pr.merged ? "merged" : pr.state === "closed" ? "closed" : pr.draft ? "draft" : "open";
  const reloadAll = () => {
    pull.reload();
    talk.reload();
    onChanged();
  };
  /** Runs a change, then re-reads the pull request; errors go to the toast. */
  const act = async (work: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await work();
      reloadAll();
    } catch (e) {
      onError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const reviews = talk.data?.reviews.filter((r) => r.state !== "PENDING") ?? [];
  // Latest verdict per reviewer; plain comments do not replace an approval or a change request.
  const verdicts = new Map<string, string>();
  for (const r of reviews) if (r.state !== "COMMENTED" || !verdicts.has(r.user.login)) verdicts.set(r.user.login, r.state);
  const approvals = [...verdicts.values()].filter((s) => s === "APPROVED").length;
  const changes = [...verdicts.values()].filter((s) => s === "CHANGES_REQUESTED").length;
  const checkStates = (checks.data ?? []).map((c) => runState(c.status, c.conclusion));
  const failing = checkStates.filter((s) => s === "failure").length;
  const pending = checkStates.filter((s) => s === "running" || s === "waiting").length;
  const threads = threadComments(talk.data?.reviewComments ?? []);
  const threadOf = (rootId: number) => talk.data?.threads.find((t) => t.rootId === rootId) ?? null;

  const methods = (["squash", "merge", "rebase"] as MergeMethod[]).filter((m) => !repoInfo.data || (m === "squash" ? repoInfo.data.allow_squash_merge : m === "merge" ? repoInfo.data.allow_merge_commit : repoInfo.data.allow_rebase_merge) !== false);
  const merge = async (method: MergeMethod) => {
    const ok = await dialogs.confirm({ title: MERGE_LABEL[method], message: `#${pr.number} ${pr.title}\n${pr.head.ref} → ${pr.base.ref} 로 병합합니다. 되돌리려면 revert PR이 필요합니다.`, confirmLabel: "병합" });
    if (ok) void act(() => api.mergePull(number, method));
  };
  const closePull = async () => {
    const ok = await dialogs.confirm({ title: "Pull Request 닫기", message: `#${pr.number} ${pr.title}\n병합하지 않고 닫습니다. 닫은 뒤에도 "PR 다시 열기"로 되돌릴 수 있습니다.`, confirmLabel: "PR 닫기" });
    if (ok) void act(() => api.updatePull(number, { state: "closed" }));
  };
  const menuAt = (e: React.MouseEvent<HTMLElement>, items: MenuItem[]) => {
    const r = e.currentTarget.getBoundingClientRect();
    openMenu({ clientX: r.left, clientY: r.bottom + 2 }, items);
  };

  const known = (talk.data?.threads.length ?? 0) > 0;
  const isResolved = (t: GhReviewComment[]) => threadOf(t[0].id)?.isResolved ?? null;
  const unresolvedCount = known ? threads.filter((t) => isResolved(t) === false).length : 0;
  const resolvedCount = known ? threads.filter((t) => isResolved(t) === true).length : 0;
  const showInFile = (c: GhReviewComment) => {
    setFocus({ path: c.path, line: c.line ?? 0, side: c.side, key: Date.now() });
    setTab("files");
  };
  const threadNode = (t: GhReviewComment[]) => {
    const info = threadOf(t[0].id);
    return (
      <Thread
        key={`t${t[0].id}`}
        root={t[0]}
        comments={t}
        me={me}
        resolved={info?.isResolved ?? null}
        onReply={(body) => api.replyReviewComment(number, t[0].id, body).then(talk.reload)}
        onEdit={(id, body) => api.editReviewComment(id, body).then(talk.reload)}
        onDelete={(id) => api.deleteReviewComment(id).then(talk.reload)}
        onResolve={info ? () => void act(() => api.setThreadResolved(info.id, !info.isResolved)) : undefined}
        onShowInFile={() => showInFile(t[0])}
      />
    );
  };
  // Under a filter only code conversations show, and "unresolved" narrows them further.
  const wanted = (t: GhReviewComment[]) => filter !== "unresolved" || isResolved(t) === false;
  const reviewIds = new Set(reviews.map((r) => r.id));
  const timeline = [
    ...(filter === "all" ? (talk.data?.comments ?? []) : []).map((c) => ({ at: c.created_at, node: <CommentCard key={`c${c.id}`} login={c.user.login} time={c.created_at} body={c.body} canEdit={c.user.login === me} onEdit={(body) => api.editComment(c.id, body).then(talk.reload)} onDelete={() => api.deleteComment(c.id).then(talk.reload)} /> })),
    ...reviews.flatMap((r) => {
      const own = threads.filter((t) => t[0].pull_request_review_id === r.id).filter(wanted);
      const body = filter === "all" ? r.body.trim() : "";
      const state = r.state.toLowerCase();
      if (!body && own.length === 0) {
        // A reply is stored as an empty "commented" review: nothing to show for it.
        if (filter !== "all" || r.state === "COMMENTED") return [];
        return [
          {
            at: r.submitted_at,
            node: (
              <div key={`r${r.id}`} className="gh-event">
                <span className={`gh-event-dot ${state}`} aria-hidden>
                  {r.state === "APPROVED" ? "✓" : ""}
                </span>
                <span>
                  <strong>{r.user.login}</strong> 님의 리뷰: <span className={`gh-verdict ${state}`}>{REVIEW_LABEL[r.state]}</span> <span className="dim">· {ago(r.submitted_at)}</span>
                </span>
              </div>
            ),
          },
        ];
      }
      return [
        {
          at: r.submitted_at,
          node: (
            <section key={`r${r.id}`} className={`gh-review-card ${state}`}>
              <header className="gh-review-card-head">
                <Avatar login={r.user.login} size={28} />
                <strong>{r.user.login}</strong>
                <span className={`gh-review-badge ${state}`}>{REVIEW_LABEL[r.state]}</span>
                <span className="dim small">
                  {ago(r.submitted_at)}
                  {own.length > 0 && ` · 코드 코멘트 ${own.length}개`}
                </span>
              </header>
              {body && <Body text={body} />}
              {own.length > 0 && <div className="gh-review-threads">{own.map(threadNode)}</div>}
            </section>
          ),
        },
      ];
    }),
    // Conversations whose review is not in the list (for example one still being written).
    ...threads
      .filter((t) => !reviewIds.has(t[0].pull_request_review_id ?? -1))
      .filter(wanted)
      .map((t) => ({ at: t[0].created_at, node: threadNode(t) })),
  ].sort((a, b) => a.at.localeCompare(b.at));

  const blocker = mergeBlocker(pr, talk.data?.decision ?? null);
  const mergeBlocked = blocker !== null;
  return (
    <div className="gh-detail split">
      <div className="gh-detail-col">
      <header className="gh-detail-head">
        <div className="gh-title-row">
          <PanelToggle which="list" only="closed" />
          <StatePill kind={state}>{{ open: "Open", closed: "Closed", merged: "Merged", draft: "Draft" }[state]}</StatePill>
          <h2>
            {pr.title} <span className="dim">#{pr.number}</span>
          </h2>
          {pr.user.login === me && pr.state === "open" && (
            <button className="btn" onClick={() => setEditing((v) => !v)}>
              {editing ? "편집 취소" : "편집"}
            </button>
          )}
          <button className="btn" onClick={() => onOpenUrl(pr.html_url)}>
            브라우저에서 열기
          </button>
          <PanelToggle which="side" only="closed" />
          <CloseToGraph />
        </div>
        <div className="dim small">
          <strong className="gh-strong">{pr.user.login}</strong> 님이 <span className="mono gh-ref">{pr.head.ref}</span> → <span className="mono gh-ref">{pr.base.ref}</span> 으로 병합 요청 · 커밋 {pr.commits}개 · 파일 {pr.changed_files}개 <span className="gh-add">+{pr.additions}</span> <span className="gh-del">−{pr.deletions}</span>
        </div>
        <div className="gh-tabs" role="tablist">
          {(
            [
              ["talk", `대화 ${pr.comments + (talk.data?.reviewComments.length ?? 0)}`],
              ["commits", `커밋 ${pr.commits}`],
              ["files", `변경된 파일 ${pr.changed_files}`],
              ["checks", `체크 ${checks.data?.length ?? 0}`],
            ] as const
          ).map(([id, label]) => (
            <button key={id} role="tab" aria-selected={tab === id} className={`gh-tab${tab === id ? " on" : ""}`} onClick={() => setTab(id)}>
              {label}
            </button>
          ))}
        </div>
      </header>

      <div className="gh-detail-body">
        <div className="gh-main">
          {tab === "talk" && (
            <div className="gh-talk">
              <div className={`gh-merge${mergeBlocked ? "" : " ready"}`}>
                <ul className="gh-merge-facts">
                  <li className={failing ? "bad" : pending ? "wait" : "ok"}>{!checks.data?.length ? "실행된 체크 없음" : failing ? `체크 ${failing}개 실패` : pending ? `체크 ${pending}개 진행 중` : `체크 ${checks.data.length}개 통과`}</li>
                  <li className={changes ? "wait" : approvals ? "ok" : "none"}>
                    승인 {approvals}
                    {changes > 0 && ` · 변경 요청 ${changes}`}
                  </li>
                  <li className={pr.mergeable === false ? "bad" : pr.mergeable ? "ok" : "none"}>{pr.merged ? "병합됨" : pr.mergeable === false ? `${pr.base.ref} 와 충돌이 있습니다` : pr.mergeable ? `${pr.base.ref} 와 충돌 없음` : "병합 가능 여부 확인 중"}</li>
                  {blocker && pr.state === "open" && <li className="bad gh-merge-blocker">병합할 수 없음: {blocker}</li>}
                </ul>
                <div className="gh-merge-actions">
                  <span className="gh-merge-label">병합</span>
                  <span className="spacer" />
                  {!pr.merged && (
                    <button className={`btn${pr.state === "open" ? " danger" : ""}`} disabled={busy} onClick={() => void (pr.state === "open" ? closePull() : act(() => api.updatePull(number, { state: "open" })))}>
                      {pr.state === "open" ? "PR 닫기" : "PR 다시 열기"}
                    </button>
                  )}
                  {pr.state === "open" && (
                    <button className="btn gh-merge-btn" disabled={busy || mergeBlocked || methods.length === 0} title={blocker ?? undefined} onClick={(e) => (methods.length > 1 ? menuAt(e, methods.map((m) => ({ label: MERGE_LABEL[m], onClick: () => void merge(m) }))) : void merge(methods[0]))}>
                      {pr.draft ? "Draft 상태" : methods.length > 1 ? "병합 ▾" : MERGE_LABEL[methods[0] ?? "merge"]}
                    </button>
                  )}
                </div>
              </div>
              {editing ? (
                <EditTitleBody title={pr.title} body={pr.body ?? ""} onCancel={() => setEditing(false)} onSave={(title, body) => api.updatePull(number, { title, body }).then(() => (setEditing(false), reloadAll()))} />
              ) : (
                <CommentCard login={pr.user.login} time={pr.created_at} body={pr.body} canEdit={false} onTasks={(body) => api.updatePull(number, { body }).then(pull.reload)} />
              )}
              {!talk.data && <Loading error={talk.error} what="대화를" />}
              {threads.length > 0 && (
                <div className="gh-talk-bar">
                  <strong>리뷰 대화</strong>
                  {known && <span className="gh-thread-state open">미해결 {unresolvedCount}</span>}
                  {known && <span className="gh-thread-state resolved">해결됨 {resolvedCount}</span>}
                  <span className="spacer" />
                  {(
                    [
                      ["all", "전체"],
                      ["unresolved", "미해결만"],
                      ["code", "코드 코멘트만"],
                    ] as const
                  ).map(([id, label]) => (
                    <button key={id} className={`gh-chip${filter === id ? " on" : ""}`} aria-pressed={filter === id} disabled={id === "unresolved" && !known} onClick={() => setFilter(id)}>
                      {label}
                    </button>
                  ))}
                </div>
              )}
              {timeline.map((t) => t.node)}
              {filter !== "all" && timeline.length === 0 && <div className="gh-empty dim">{filter === "unresolved" ? "미해결 대화가 없습니다." : "코드 코멘트가 없습니다."}</div>}
              {pr.state === "open" && <Composer placeholder="댓글 작성…" submitLabel="댓글 달기" onSubmit={(body) => api.addComment(number, body).then(reloadAll)} />}

            </div>
          )}

          {tab === "commits" &&
            (commits.data ? (
              <ul className="gh-rows">
                {commits.data.map((c) => (
                  <CommitRow key={c.sha} api={api} commit={c} />
                ))}
              </ul>
            ) : (
              <Loading error={commits.error} what="커밋을" />
            ))}

          {tab === "files" &&
            (files.data ? (
              files.data.map((f) => <FileDiff key={f.filename} file={f} focusLine={focus?.path === f.filename ? focus.line : null} focusSide={focus?.side} focusKey={focus?.key} onComment={(line, side, body) => api.addReviewComment(number, { body, commit_id: pr.head.sha, path: f.filename, line, side }).then(talk.reload)} />)
            ) : (
              <Loading error={files.error} what="변경된 파일을" />
            ))}

          {tab === "checks" &&
            (checks.data ? (
              checks.data.length ? (
                <ul className="gh-rows">
                  {checks.data.map((c) => {
                    const s = runState(c.status, c.conclusion);
                    return (
                      <li key={c.id} className="gh-row static">
                        <span className={`gh-run-dot ${s}`} aria-hidden />
                        <span className="gh-row-title">{c.name}</span>
                        <span className={`gh-run-text ${s}`}>{RUN_LABEL[s]}</span>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <div className="gh-empty dim">이 커밋에서 실행된 체크가 없습니다.</div>
              )
            ) : (
              <Loading error={checks.error} what="체크를" />
            ))}
        </div>

      </div>
      </div>
        {panels.side && <ColumnResizer which="ghSide" />}
        <aside className="gh-side" hidden={!panels.side}>
          <div className="gh-side-top">
            <PanelToggle which="side" only="open" />
            <span>상세 정보</span>
          </div>
          {pr.state === "open" && <ReviewBox own={pr.user.login === me} mine={verdicts.get(me) ?? null} onSubmit={(event, body) => api.submitReview(number, event, body).then(reloadAll)} />}
          <SideSection
            title="리뷰어"
            action="요청"
            onAction={(e) => {
              const target = e.currentTarget;
              void api
                .assignable()
                .then((users) =>
                  pick(
                    target,
                    users.map((u) => u.login).filter((l) => l !== pr.user.login),
                    pr.requested_reviewers.map((u) => u.login),
                    (name, on) => void act(() => (on ? api.requestReviewers(number, [name]) : api.removeReviewers(number, [name]))),
                    "요청할 수 있는 사람이 없습니다",
                  ),
                )
                .catch((err) => onError(errorText(err)));
            }}
          >
            {[...verdicts.entries()].map(([login, s]) => (
              <div key={login} className="gh-side-row">
                <span>{login}</span>
                <span className={`gh-verdict ${s.toLowerCase()}`}>{REVIEW_LABEL[s]}</span>
              </div>
            ))}
            {pr.requested_reviewers
              .filter((u) => !verdicts.has(u.login))
              .map((u) => (
                <div key={u.login} className="gh-side-row">
                  <span>{u.login}</span>
                  <span className="dim">대기 중</span>
                </div>
              ))}
            {verdicts.size === 0 && pr.requested_reviewers.length === 0 && <div className="dim">없음</div>}
          </SideSection>
          <IssueSidebar api={api} issue={pr} act={act} onError={onError} />
          <SideSection title="브랜치">
            <button className="btn" onClick={() => onCheckout(pr.head.ref)}>
              이 PR 브랜치 체크아웃
            </button>
          </SideSection>
        </aside>
    </div>
  );
}

/** Assignees and labels: shared by pull requests and issues. */
export function IssueSidebar({ api, issue, act, onError }: { api: GithubApi; issue: { number: number; assignees: { login: string }[]; labels: { name: string; color: string }[] }; act: (work: () => Promise<unknown>) => Promise<void>; onError: (m: string) => void }) {
  const pick = usePicker();
  const assignees = issue.assignees.map((a) => a.login);
  const labels = issue.labels.map((l) => l.name);
  const toggle = (list: string[], name: string, on: boolean) => (on ? [...list, name] : list.filter((x) => x !== name));
  const open = (e: React.MouseEvent<HTMLButtonElement>, load: () => Promise<string[]>, selected: string[], onToggle: (name: string, on: boolean) => void, empty: string) => {
    const target = e.currentTarget;
    void load()
      .then((options) => pick(target, options, selected, onToggle, empty))
      .catch((err) => onError(errorText(err)));
  };
  return (
    <>
      <SideSection title="담당자" action="변경" onAction={(e) => open(e, () => api.assignable().then((u) => u.map((x) => x.login)), assignees, (name, on) => void act(() => api.setAssignees(issue.number, toggle(assignees, name, on))), "지정할 수 있는 사람이 없습니다")}>
        {assignees.length ? (
          assignees.map((a) => (
            <div key={a} className="gh-side-row">
              <span className="gh-user">
                <Avatar login={a} size={18} />
                {a}
              </span>
            </div>
          ))
        ) : (
          <div className="dim">없음</div>
        )}
      </SideSection>
      <SideSection title="라벨" action="추가" onAction={(e) => open(e, () => api.repoLabels().then((l) => l.map((x) => x.name)), labels, (name, on) => void act(() => api.setLabels(issue.number, toggle(labels, name, on))), "저장소에 라벨이 없습니다")}>
        {issue.labels.length ? (
          <div className="gh-chips">
            {issue.labels.map((l) => (
              <LabelChip key={l.name} label={l} />
            ))}
          </div>
        ) : (
          <div className="dim">없음</div>
        )}
      </SideSection>
    </>
  );
}

export function EditTitleBody(p: { title: string; body: string; onSave: (title: string, body: string) => Promise<unknown>; onCancel: () => void }) {
  const [title, setTitle] = useState(p.title);
  return (
    <div className="gh-form">
      <label className="gh-field">
        <span>제목</span>
        <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} />
      </label>
      <Composer placeholder="설명" submitLabel="저장" rows={6} initial={p.body} allowEmpty onCancel={p.onCancel} onSubmit={(body) => (title.trim() ? p.onSave(title.trim(), body) : Promise.reject(new Error("제목을 입력하세요")))} />
    </div>
  );
}

/** Form for opening a pull request from a pushed branch. */
export function NewPull(p: { api: GithubApi; head: string | null; branches: string[]; onCreated: (number: number) => void; onCancel: () => void }) {
  const repo = useLoad(() => p.api.repo());
  const [title, setTitle] = useState("");
  const [head, setHead] = useState(p.head ?? "");
  const [base, setBase] = useState("");
  const [draft, setDraft] = useState(false);
  const target = base || repo.data?.default_branch || "";
  return (
    <div className="gh-detail">
      <header className="gh-detail-head">
        <div className="gh-title-row">
          <PanelToggle which="list" only="closed" />
          <h2>새 Pull Request</h2>
          <CloseToGraph />
        </div>
        <div className="dim small">GitHub에 push된 브랜치만 PR로 만들 수 있습니다.</div>
      </header>
      <div className="gh-detail-body">
        <div className="gh-main">
          <div className="gh-form">
            <div className="gh-form-row">
              <label className="gh-field">
                <span>가져올 브랜치 (head)</span>
                <select className="input" value={head} onChange={(e) => setHead(e.target.value)}>
                  {!p.branches.includes(head) && <option value={head}>{head || "선택"}</option>}
                  {p.branches.map((b) => (
                    <option key={b}>{b}</option>
                  ))}
                </select>
              </label>
              <label className="gh-field">
                <span>병합할 브랜치 (base)</span>
                <input className="input mono" value={target} onChange={(e) => setBase(e.target.value)} />
              </label>
            </div>
            <label className="gh-field">
              <span>제목</span>
              <input className="input" value={title} autoFocus onChange={(e) => setTitle(e.target.value)} />
            </label>
            <Composer
              placeholder="설명 (무엇을, 왜 바꿨는지)"
              submitLabel={draft ? "Draft PR 만들기" : "PR 만들기"}
              rows={8}
              allowEmpty
              onCancel={p.onCancel}
              extra={
                <label className="check">
                  <input type="checkbox" checked={draft} onChange={(e) => setDraft(e.target.checked)} /> Draft
                </label>
              }
              onSubmit={(body) => {
                if (!title.trim()) return Promise.reject(new Error("제목을 입력하세요"));
                if (!head || !target) return Promise.reject(new Error("브랜치를 선택하세요"));
                if (head === target) return Promise.reject(new Error("head와 base가 같습니다"));
                return p.api.createPull({ title: title.trim(), body, head, base: target, draft }).then((pr) => p.onCreated(pr.number));
              }}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
