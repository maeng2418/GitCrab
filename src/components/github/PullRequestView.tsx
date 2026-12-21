import { useEffect, useMemo, useRef, useState } from "react";
import { clsx } from "clsx";
import { Controller, useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import {
  hunkTail,
  mergeBlocker,
  parsePatch,
  runState,
  RUN_LABEL,
  threadComments,
  type GhCommit,
  type GhFile,
  type GhPull,
  type GhReviewComment,
  type GithubApi,
  type MergeMethod,
  type ReviewEvent,
} from "../../github";
import { t, tn, type Key } from "../../i18n";
import { usePrefs } from "../../prefs";
import { ChevronDown, ChevronRight } from "../icons";
import { useContextMenu, type MenuItem } from "../ContextMenu";
import { useDialogs } from "../Dialogs";
import {
  ColumnResizer,
  ago,
  Avatar,
  Body,
  CommentCard,
  Composer,
  errorText,
  FETCH_NOW,
  LabelChip,
  Loading,
  SideSection,
  StatePill,
  useLoad,
  PanelToggle,
  useGhPanels,
  CloseToGraph,
} from "./shared";
import { useAct } from "./useAct";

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

const MERGE_LABEL: Record<MergeMethod, Key> = { squash: "pull.mergeBox.option.squash", merge: "pull.mergeBox.option.merge", rebase: "pull.mergeBox.option.rebase" };
const REVIEW_LABEL: Record<string, Key> = {
  APPROVED: "pull.review.status.approved",
  CHANGES_REQUESTED: "pull.review.status.changesRequested",
  COMMENTED: "pull.review.status.commented",
  DISMISSED: "pull.review.status.dismissed",
  PENDING: "pull.review.status.pending",
};

/** The signed-in user's review: a comment and one of three verdicts, kept apart from merging. */
function ReviewBox(p: { own: boolean; mine: string | null; onSubmit: (event: ReviewEvent, body: string) => Promise<unknown> }) {
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState<ReviewEvent | null>(null);
  const [error, setError] = useState<string | null>(null);
  const submit = async (event: ReviewEvent) => {
    if (event !== "APPROVE" && !body.trim()) return setError(t("pull.reviewBox.error.bodyRequired"));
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
    <section className="gh-review" aria-label={t("pull.reviewBox.title")}>
      <div className="gh-review-head">
        <strong>{t("pull.reviewBox.title")}</strong>
        <span className={clsx("gh-verdict", p.mine?.toLowerCase())}>{p.mine ? t(REVIEW_LABEL[p.mine]) : t("pull.reviewBox.status.notSubmitted")}</span>
      </div>
      <textarea
        className="input"
        rows={3}
        value={body}
        placeholder={p.own ? t("pull.reviewBox.placeholder.body") : t("pull.reviewBox.placeholder.bodyOptional")}
        aria-label={t("pull.reviewBox.placeholder.body")}
        onChange={(e) => (setBody(e.target.value), setError(null))}
      />
      {error && (
        <div className="gh-error" role="alert">
          {error}
        </div>
      )}
      {/* GitHub does not let authors approve or request changes on their own pull request. */}
      {p.own ? (
        <button className="btn" disabled={!!busy} onClick={() => void submit("COMMENT")}>
          {busy === "COMMENT" ? t("pull.reviewBox.status.submitting") : t("pull.reviewBox.action.comment")}
        </button>
      ) : (
        <>
          <button className="btn gh-approve" disabled={!!busy} onClick={() => void submit("APPROVE")}>
            {busy === "APPROVE" ? t("pull.reviewBox.status.submitting") : t("pull.reviewBox.action.approve")}
          </button>
          <div className="gh-review-row">
            <button className="btn gh-request" disabled={!!busy} onClick={() => void submit("REQUEST_CHANGES")}>
              {busy === "REQUEST_CHANGES" ? t("pull.reviewBox.status.submitting") : t("pull.reviewBox.action.requestChanges")}
            </button>
            <button className="btn" disabled={!!busy} onClick={() => void submit("COMMENT")}>
              {busy === "COMMENT" ? t("pull.reviewBox.status.submitting") : t("pull.reviewBox.action.commentOnly")}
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
  const badge =
    p.resolved === null ? null : (
      <span className={clsx("gh-thread-state", p.resolved ? "resolved" : "open")}>{p.resolved ? t("pull.thread.status.resolved") : t("pull.thread.status.unresolved")}</span>
    );
  if (!open) {
    return (
      <button className="gh-thread-folded" aria-expanded={false} onClick={() => setOpen(true)}>
        <span aria-hidden>▸</span>
        {badge}
        <span className="mono gh-thread-file" title={p.root.path}>
          {file}
        </span>
        <span className="dim">
          {p.root.line ? `${t("pull.thread.label.line", { line: p.root.line })} · ` : ""}
          {t("pull.thread.status.commentCount", { n: p.comments.length })} · {p.root.user?.login ?? "ghost"}
        </span>
      </button>
    );
  }
  return (
    <div className={clsx("gh-thread", p.resolved === false && "open")}>
      <div className="gh-thread-path">
        {p.resolved && (
          <button className="gh-link" aria-expanded onClick={() => setOpen(false)} aria-label={t("pull.thread.aria.fold")}>
            ▾
          </button>
        )}
        {badge}
        <span className="mono gh-thread-file" title={p.root.path}>
          {p.root.path}
        </span>
        {p.root.line && <span className="dim">{t("pull.thread.label.line", { line: p.root.line })}</span>}
        <span className="spacer" />
        <button className="gh-link" onClick={p.onShowInFile}>
          {t("pull.thread.action.showInFile")}
        </button>
      </div>
      <div className="gh-hunk mono" aria-label={t("pull.thread.aria.code")}>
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
        <CommentCard
          key={c.id}
          bare
          login={c.user?.login ?? "ghost"}
          time={c.created_at}
          body={c.body}
          canEdit={c.user?.login === p.me}
          onEdit={(body) => p.onEdit(c.id, body)}
          onDelete={() => p.onDelete(c.id)}
        />
      ))}
      <div className="gh-thread-reply">
        {replying ? (
          <Composer
            placeholder={t("pull.thread.placeholder.reply")}
            submitLabel={t("pull.thread.action.reply")}
            rows={2}
            autoFocus
            onCancel={() => setReplying(false)}
            onSubmit={(body) => p.onReply(body).then(() => setReplying(false))}
          />
        ) : (
          <div className="gh-thread-actions">
            <button className="gh-reply-open" onClick={() => setReplying(true)}>
              {t("pull.thread.action.openReply")}
            </button>
            {p.onResolve && (
              <button className="btn" onClick={p.onResolve}>
                {p.resolved ? t("pull.thread.action.unresolve") : t("pull.thread.action.resolve")}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function FileDiff(p: {
  file: GhFile;
  /** Omitted for a read-only diff (a single commit). */ onComment?: (line: number, side: "LEFT" | "RIGHT", body: string) => Promise<unknown>;
  /** Line to bring into view (from "파일에서 보기"); 0 means the file itself. */ focusLine?: number | null;
  focusSide?: "LEFT" | "RIGHT";
  focusKey?: number;
}) {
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
      {!p.file.patch && <div className="gh-empty dim">{t("pull.fileDiff.empty")}</div>}
      <div className="gh-patch mono">
        {lines.map((l, i) => (
          <div key={i}>
            <div className={clsx("gh-patch-line", l.kind, i === focused && "focused")}>
              {l.kind === "hunk" ? (
                <span className="gh-patch-gutter" />
              ) : !p.onComment ? (
                <span className="gh-patch-gutter">
                  <span>{l.oldLine ?? ""}</span>
                  <span>{l.newLine ?? ""}</span>
                </span>
              ) : (
                <button
                  className="gh-patch-gutter"
                  title={t("pull.fileDiff.tooltip.comment")}
                  aria-label={t("pull.fileDiff.aria.comment", { line: l.newLine ?? l.oldLine ?? "" })}
                  onClick={() => setAt(at === i ? null : i)}
                >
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
                  placeholder={t("pull.fileDiff.placeholder.comment")}
                  submitLabel={t("pull.fileDiff.action.comment")}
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
  const detail = useLoad(() => api.commit(commit.sha), ["commit", commit.sha], { enabled: open });
  const [subject, ...rest] = commit.commit.message.split("\n");
  const body = rest.join("\n").trim();
  return (
    <li className="gh-commit">
      <button className={clsx("gh-row", open && "on")} aria-expanded={open} onClick={() => setOpen((v) => !v)}>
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
          {!detail.data ? (
            <Loading error={detail.error} loading="pull.commitDetail.status.loading" failed="pull.commitDetail.error.load" />
          ) : detail.data.files?.length ? (
            detail.data.files.map((f) => <FileDiff key={f.filename} file={f} />)
          ) : (
            <div className="gh-empty dim">{t("pull.commitDetail.empty")}</div>
          )}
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
  const { prefs, update } = usePrefs();
  const [editing, setEditing] = useState(false);
  const dialogs = useDialogs();
  const openMenu = useContextMenu();

  const pull = useLoad(() => api.pull(number), ["pull", number]);
  const talk = useLoad(async () => {
    const [comments, reviews, reviewComments, threads, decision] = await Promise.all([
      api.comments(number),
      api.reviews(number),
      api.reviewComments(number),
      api.threads(number).catch(() => []),
      api.reviewDecision(number).catch(() => null),
    ]);
    return { comments, reviews, reviewComments, threads, decision };
  }, ["talk", number]);
  const sha = pull.data?.head.sha;
  const checks = useLoad(() => api.checks(sha!), ["checks", sha], { enabled: !!sha });
  const files = useLoad(() => api.pullFiles(number), ["files", number], { enabled: tab === "files" });
  const commits = useLoad(() => api.pullCommits(number), ["commits", number], { enabled: tab === "commits" });
  const repoInfo = useLoad(() => api.repo(), ["repo"]);
  const reloadAll = () => {
    pull.reload();
    talk.reload();
    onChanged();
  };
  const { run: act, busy } = useAct({ onError, onSuccess: reloadAll });

  if (!pull.data) return <Loading error={pull.error} loading="pull.detail.status.loading" failed="pull.detail.error.load" />;
  const pr: GhPull = pull.data;
  const state = pr.merged ? "merged" : pr.state === "closed" ? "closed" : pr.draft ? "draft" : "open";

  /** Like `act`, but the error goes back to the caller (a picker shows it and restores its state). */
  const apply = (work: () => Promise<unknown>) => work().then(reloadAll);
  const reviews = talk.data?.reviews.filter((r) => r.state !== "PENDING") ?? [];
  // Latest verdict per reviewer; plain comments do not replace an approval or a change request.
  const verdicts = new Map<string, string>();
  for (const r of reviews) {
    const login = r.user?.login ?? "ghost";
    if (r.state !== "COMMENTED" || !verdicts.has(login)) verdicts.set(login, r.state);
  }
  const approvals = [...verdicts.values()].filter((s) => s === "APPROVED").length;
  const changes = [...verdicts.values()].filter((s) => s === "CHANGES_REQUESTED").length;
  const checkStates = (checks.data ?? []).map((c) => runState(c.status, c.conclusion));
  const failing = checkStates.filter((s) => s === "failure").length;
  const pending = checkStates.filter((s) => s === "running" || s === "waiting").length;
  const threads = threadComments(talk.data?.reviewComments ?? []);
  const threadOf = (rootId: number) => talk.data?.threads.find((t) => t.rootId === rootId) ?? null;

  const methods = (["squash", "merge", "rebase"] as MergeMethod[]).filter(
    (m) => !repoInfo.data || (m === "squash" ? repoInfo.data.allow_squash_merge : m === "merge" ? repoInfo.data.allow_merge_commit : repoInfo.data.allow_rebase_merge) !== false,
  );
  const merge = async (method: MergeMethod) => {
    const ok = await dialogs.confirm({
      title: t(MERGE_LABEL[method]),
      message: t("pull.mergeBox.confirm.merge", { number: pr.number, title: pr.title, head: pr.head.ref, base: pr.base.ref }),
      confirmLabel: t("pull.mergeBox.action.merge"),
    });
    if (ok)
      void act(async () => {
        await api.mergePull(number, method);
        // The merge moved refs on origin; the graph should show it without waiting for the next auto-fetch.
        window.dispatchEvent(new Event(FETCH_NOW));
      });
  };
  const closePull = async () => {
    const ok = await dialogs.confirm({
      title: t("pull.closeDialog.title"),
      message: t("pull.closeDialog.confirm", { number: pr.number, title: pr.title }),
      confirmLabel: t("pull.mergeBox.action.close"),
    });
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
    ...(filter === "all" ? (talk.data?.comments ?? []) : []).map((c) => ({
      at: c.created_at,
      node: (
        <CommentCard
          key={`c${c.id}`}
          login={c.user?.login ?? "ghost"}
          time={c.created_at}
          body={c.body}
          canEdit={c.user?.login === me}
          onEdit={(body) => api.editComment(c.id, body).then(talk.reload)}
          onDelete={() => api.deleteComment(c.id).then(talk.reload)}
        />
      ),
    })),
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
                <span className={clsx("gh-event-dot", state)} aria-hidden>
                  {r.state === "APPROVED" ? "✓" : ""}
                </span>
                <span>
                  {tn("pull.timeline.message.review", {
                    user: <strong>{r.user?.login ?? "ghost"}</strong>,
                    verdict: <span className={clsx("gh-verdict", state)}>{t(REVIEW_LABEL[r.state])}</span>,
                  })}{" "}
                  <span className="dim">· {ago(r.submitted_at)}</span>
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
            <section key={`r${r.id}`} className={clsx("gh-review-card", state)}>
              <header className="gh-review-card-head">
                <Avatar login={r.user?.login ?? "ghost"} size={28} />
                <strong>{r.user?.login ?? "ghost"}</strong>
                <span className={clsx("gh-review-badge", state)}>{t(REVIEW_LABEL[r.state])}</span>
                <span className="dim small">
                  {ago(r.submitted_at)}
                  {own.length > 0 && ` · ${t("pull.timeline.status.codeCommentCount", { n: own.length })}`}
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
  const mergeFacts = [
    {
      id: "checks",
      tone: failing ? "bad" : pending ? "wait" : "ok",
      text: !checks.data?.length
        ? t("pull.mergeBox.status.noChecks")
        : failing
          ? t("pull.mergeBox.status.checksFailed", { n: failing })
          : pending
            ? t("pull.mergeBox.status.checksPending", { n: pending })
            : t("pull.mergeBox.status.checksPassed", { n: checks.data.length }),
    },
    {
      id: "reviews",
      tone: changes ? "wait" : approvals ? "ok" : "none",
      text: t("pull.mergeBox.status.approvals", { n: approvals }) + (changes > 0 ? ` · ${t("pull.mergeBox.status.changesRequested", { n: changes })}` : ""),
    },
    {
      id: "conflicts",
      tone: pr.mergeable === false ? "bad" : pr.mergeable ? "ok" : "none",
      text: pr.merged
        ? t("pull.mergeBox.status.merged")
        : pr.mergeable === false
          ? t("pull.mergeBox.status.conflict", { base: pr.base.ref })
          : pr.mergeable
            ? t("pull.mergeBox.status.noConflict", { base: pr.base.ref })
            : t("pull.mergeBox.status.checking"),
    },
  ];
  /** The box's edge colour: what the pull request needs before it can merge. */
  const mergeTone = pr.state !== "open" ? "idle" : blocker ? "blocked" : "ready";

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
            {pr.user?.login === me && pr.state === "open" && (
              <button className="btn" onClick={() => setEditing((v) => !v)}>
                {editing ? t("pull.detail.action.cancelEdit") : t("pull.detail.action.edit")}
              </button>
            )}
            <button className="btn" onClick={() => onOpenUrl(pr.html_url)}>
              {t("pull.detail.action.openInBrowser")}
            </button>
            <PanelToggle which="side" only="closed" />
            <CloseToGraph />
          </div>
          <div className="dim small">
            {tn("pull.detail.status.mergeRequest", {
              user: <strong className="gh-strong">{pr.user?.login ?? "ghost"}</strong>,
              head: <span className="mono gh-ref">{pr.head.ref}</span>,
              base: <span className="mono gh-ref">{pr.base.ref}</span>,
            })}{" "}
            · {t("pull.detail.status.commitCount", { n: pr.commits })} · {t("pull.detail.status.fileCount", { n: pr.changed_files })}{" "}
            <span className="gh-add">+{pr.additions}</span> <span className="gh-del">−{pr.deletions}</span>
          </div>
          <div className="gh-tabs" role="tablist">
            {(
              [
                ["talk", t("pull.tabs.label.talk", { n: pr.comments + (talk.data?.reviewComments.length ?? 0) })],
                ["commits", t("pull.tabs.label.commits", { n: pr.commits })],
                ["files", t("pull.tabs.label.files", { n: pr.changed_files })],
                ["checks", t("pull.tabs.label.checks", { n: checks.data?.length ?? 0 })],
              ] as const
            ).map(([id, label]) => (
              <button key={id} role="tab" aria-selected={tab === id} className={clsx("gh-tab", tab === id && "on")} onClick={() => setTab(id)}>
                {label}
              </button>
            ))}
          </div>
        </header>

        <div className="gh-detail-body">
          <div className="gh-main">
            {tab === "talk" && (
              <div className="gh-talk">
                <div className={clsx("gh-merge", mergeTone, prefs.ghMergeOpen && "open")}>
                  {/* One line: the state that matters, a summary, and the actions. The rest unfolds below. */}
                  <div className="gh-merge-head" onClick={() => update({ ghMergeOpen: !prefs.ghMergeOpen })}>
                    <button className="gh-merge-toggle" aria-expanded={prefs.ghMergeOpen} aria-label={t("pull.mergeBox.aria.details")}>
                      {prefs.ghMergeOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                    </button>
                    <span className="gh-merge-lead">
                      {pr.merged
                        ? t("pull.mergeBox.status.merged")
                        : pr.state !== "open"
                          ? t("pull.mergeBox.status.closed")
                          : blocker
                            ? tn("pull.mergeBox.status.blocked", { reason: <span className="gh-merge-reason">{blocker}</span> })
                            : t("pull.mergeBox.status.ready")}
                    </span>
                    {/* Always present so the buttons stay at the right edge; empty while unfolded. */}
                    <span className="gh-merge-summary">
                      {!prefs.ghMergeOpen &&
                        mergeFacts.map((f) => (
                          <span key={f.id} className={f.tone}>
                            {f.text}
                          </span>
                        ))}
                    </span>
                    <span className="gh-merge-actions" onClick={(e) => e.stopPropagation()}>
                      {!pr.merged && (
                        <button
                          className={clsx("btn", pr.state === "open" && "danger")}
                          disabled={busy}
                          onClick={() => void (pr.state === "open" ? closePull() : act(() => api.updatePull(number, { state: "open" })))}
                        >
                          {pr.state === "open" ? t("pull.mergeBox.action.close") : t("pull.mergeBox.action.reopen")}
                        </button>
                      )}
                      {pr.state === "open" && (
                        <button
                          className="btn gh-merge-btn"
                          disabled={busy || mergeBlocked || methods.length === 0}
                          title={blocker ?? undefined}
                          onClick={(e) =>
                            methods.length > 1
                              ? menuAt(
                                  e,
                                  methods.map((m) => ({ label: t(MERGE_LABEL[m]), onClick: () => void merge(m) })),
                                )
                              : void merge(methods[0])
                          }
                        >
                          {pr.draft ? t("pull.mergeBox.status.draft") : methods.length > 1 ? t("pull.mergeBox.action.mergeMenu") : t(MERGE_LABEL[methods[0] ?? "merge"])}
                        </button>
                      )}
                    </span>
                  </div>
                  {prefs.ghMergeOpen && (
                    <ul className="gh-merge-facts">
                      {mergeFacts.map((f) => (
                        <li key={f.id} className={f.tone}>
                          {f.text}
                        </li>
                      ))}
                      {blocker && pr.state === "open" && <li className="bad gh-merge-blocker">{t("pull.mergeBox.status.blocked", { reason: blocker })}</li>}
                    </ul>
                  )}
                </div>
                {editing ? (
                  <EditTitleBody
                    title={pr.title}
                    body={pr.body ?? ""}
                    onCancel={() => setEditing(false)}
                    onSave={(title, body) => api.updatePull(number, { title, body }).then(() => (setEditing(false), reloadAll()))}
                  />
                ) : (
                  <CommentCard
                    login={pr.user?.login ?? "ghost"}
                    time={pr.created_at}
                    body={pr.body}
                    canEdit={false}
                    onTasks={(body) => api.updatePull(number, { body }).then(pull.reload)}
                  />
                )}
                {!talk.data && <Loading error={talk.error} loading="pull.talk.status.loading" failed="pull.talk.error.load" />}
                {threads.length > 0 && (
                  <div className="gh-talk-bar">
                    <strong>{t("pull.talk.title")}</strong>
                    {known && <span className="gh-thread-state open">{t("pull.talk.status.unresolvedCount", { n: unresolvedCount })}</span>}
                    {known && <span className="gh-thread-state resolved">{t("pull.talk.status.resolvedCount", { n: resolvedCount })}</span>}
                    <span className="spacer" />
                    {(
                      [
                        ["all", t("pull.talk.option.all")],
                        ["unresolved", t("pull.talk.option.unresolved")],
                        ["code", t("pull.talk.option.code")],
                      ] as const
                    ).map(([id, label]) => (
                      <button
                        key={id}
                        className={clsx("gh-chip", filter === id && "on")}
                        aria-pressed={filter === id}
                        disabled={id === "unresolved" && !known}
                        onClick={() => setFilter(id)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                )}
                {timeline.map((t) => t.node)}
                {filter !== "all" && timeline.length === 0 && (
                  <div className="gh-empty dim">{filter === "unresolved" ? t("pull.talk.empty.unresolved") : t("pull.talk.empty.code")}</div>
                )}
                {pr.state === "open" && (
                  <Composer
                    placeholder={t("pull.talk.placeholder.comment")}
                    submitLabel={t("pull.talk.action.comment")}
                    onSubmit={(body) => api.addComment(number, body).then(reloadAll)}
                  />
                )}
              </div>
            )}

            {tab === "commits" &&
              (commits.data ? (
                <>
                  {commits.data.length >= 250 && <p className="hint">{t("pull.commits.message.ceiling")}</p>}
                  <ul className="gh-rows">
                    {commits.data.map((c) => (
                      <CommitRow key={c.sha} api={api} commit={c} />
                    ))}
                  </ul>
                </>
              ) : (
                <Loading error={commits.error} loading="pull.commits.status.loading" failed="pull.commits.error.load" />
              ))}

            {tab === "files" &&
              (files.data ? (
                <>
                  {files.data.length >= 3000 && <p className="hint">{t("pull.files.message.ceiling")}</p>}
                  {files.data.map((f) => (
                    <FileDiff
                      key={f.filename}
                      file={f}
                      focusLine={focus?.path === f.filename ? focus.line : null}
                      focusSide={focus?.side}
                      focusKey={focus?.key}
                      onComment={(line, side, body) => api.addReviewComment(number, { body, commit_id: pr.head.sha, path: f.filename, line, side }).then(talk.reload)}
                    />
                  ))}
                </>
              ) : (
                <Loading error={files.error} loading="pull.files.status.loading" failed="pull.files.error.load" />
              ))}

            {tab === "checks" &&
              (checks.data ? (
                checks.data.length ? (
                  <ul className="gh-rows">
                    {checks.data.map((c) => {
                      const s = runState(c.status, c.conclusion);
                      return (
                        <li key={c.id} className="gh-row static">
                          <span className={clsx("gh-run-dot", s)} aria-hidden />
                          <span className="gh-row-title">{c.name}</span>
                          <span className={clsx("gh-run-text", s)}>{t(RUN_LABEL[s])}</span>
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <div className="gh-empty dim">{t("pull.checks.empty")}</div>
                )
              ) : (
                <Loading error={checks.error} loading="pull.checks.status.loading" failed="pull.checks.error.load" />
              ))}
          </div>
        </div>
      </div>
      {panels.side && <ColumnResizer which="ghSide" />}
      <aside className="gh-side" hidden={!panels.side}>
        <div className="gh-side-top">
          <PanelToggle which="side" only="open" />
          <span>{t("pull.sidebar.title")}</span>
        </div>
        {pr.state === "open" && (
          <ReviewBox own={pr.user?.login === me} mine={verdicts.get(me) ?? null} onSubmit={(event, body) => api.submitReview(number, event, body).then(reloadAll)} />
        )}
        <SideSection
          title={t("pull.reviewers.title")}
          action={t("pull.reviewers.action.request")}
          picker={{
            placeholder: t("pull.reviewers.placeholder.search"),
            empty: t("pull.reviewers.empty"),
            load: () => api.assignable().then((users) => users.map((u) => u.login).filter((l) => l !== pr.user?.login)),
            selected: pr.requested_reviewers.map((u) => u.login),
            onChange: (_next, name, on) => apply(() => (on ? api.requestReviewers(number, [name]) : api.removeReviewers(number, [name]))),
          }}
        >
          {[...verdicts.entries()].map(([login, s]) => (
            <div key={login} className="gh-side-row">
              <span>{login}</span>
              <span className={clsx("gh-verdict", s.toLowerCase())}>{t(REVIEW_LABEL[s])}</span>
            </div>
          ))}
          {pr.requested_reviewers
            .filter((u) => !verdicts.has(u.login))
            .map((u) => (
              <div key={u.login} className="gh-side-row">
                <span>{u.login}</span>
                <span className="dim">{t("pull.reviewers.status.waiting")}</span>
              </div>
            ))}
          {verdicts.size === 0 && pr.requested_reviewers.length === 0 && <div className="dim">{t("pull.reviewers.status.none")}</div>}
        </SideSection>
        <IssueSidebar api={api} issue={pr} onChanged={reloadAll} />
        <SideSection title={t("pull.branch.title")}>
          <button className="btn" onClick={() => onCheckout(pr.head.ref)}>
            {t("pull.branch.action.checkout")}
          </button>
        </SideSection>
      </aside>
    </div>
  );
}

/** Assignees and labels: shared by pull requests and issues. */
export function IssueSidebar({
  api,
  issue,
  onChanged,
}: {
  api: GithubApi;
  issue: { number: number; assignees: { login: string }[]; labels: { name: string; color: string }[] };
  /** Re-read the item after a change. */ onChanged: () => void;
}) {
  const assignees = issue.assignees.map((a) => a.login);
  const labels = issue.labels.map((l) => l.name);
  return (
    <>
      <SideSection
        title={t("pull.assignees.title")}
        action={t("pull.assignees.action.change")}
        picker={{
          placeholder: t("pull.assignees.placeholder.search"),
          empty: t("pull.assignees.empty"),
          load: () => api.assignable().then((u) => u.map((x) => x.login)),
          selected: assignees,
          onChange: (next) => api.setAssignees(issue.number, next).then(onChanged),
        }}
      >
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
          <div className="dim">{t("pull.assignees.status.none")}</div>
        )}
      </SideSection>
      <SideSection
        title={t("pull.labels.title")}
        action={t("common.ui.action.add")}
        picker={{
          placeholder: t("pull.labels.placeholder.search"),
          empty: t("pull.labels.empty"),
          load: () => api.repoLabels().then((l) => l.map((x) => x.name)),
          selected: labels,
          onChange: (next) => api.setLabels(issue.number, next).then(onChanged),
        }}
      >
        {issue.labels.length ? (
          <div className="gh-chips">
            {issue.labels.map((l) => (
              <LabelChip key={l.name} label={l} />
            ))}
          </div>
        ) : (
          <div className="dim">{t("pull.labels.status.none")}</div>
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
        <span>{t("pull.editForm.label.title")}</span>
        <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} />
      </label>
      <Composer
        placeholder={t("pull.editForm.placeholder.body")}
        submitLabel={t("common.ui.action.save")}
        rows={6}
        initial={p.body}
        allowEmpty
        onCancel={p.onCancel}
        onSubmit={(body) => (title.trim() ? p.onSave(title.trim(), body) : Promise.reject(new Error(t("pull.editForm.error.titleRequired"))))}
      />
    </div>
  );
}

/** Messages are i18n keys: the schema is built once, the language can change while the form is open. */
const pullSchema = z.object({
  title: z.string().trim().min(1, "pull.newPull.error.titleRequired"),
  head: z.string().min(1, "pull.newPull.error.branchRequired"),
  base: z.string(),
  draft: z.boolean(),
  body: z.string(),
});

/** Form for opening a pull request from a pushed branch. */
export function NewPull(p: { api: GithubApi; head: string | null; branches: string[]; onCreated: (number: number) => void; onCancel: () => void }) {
  const repo = useLoad(() => p.api.repo(), ["repo"]);
  const defaultBranch = repo.data?.default_branch ?? "";
  const schema = useMemo(
    () =>
      pullSchema.superRefine((v, ctx) => {
        const target = v.base || defaultBranch;
        if (!target) ctx.addIssue({ code: "custom", path: ["base"], message: "pull.newPull.error.branchRequired" });
        else if (v.head === target) ctx.addIssue({ code: "custom", path: ["head"], message: "pull.newPull.error.sameBranch" });
      }),
    [defaultBranch],
  );
  const [failed, setFailed] = useState<string | null>(null);
  const { register, control, handleSubmit, reset, setValue, formState } = useForm({
    mode: "onChange",
    resolver: zodResolver(schema),
    defaultValues: { title: "", head: p.head ?? "", base: "", draft: false, body: "" },
  });
  const [head, base, draft] = useWatch({ control, name: ["head", "base", "draft"] });
  const target = base || defaultBranch;
  const invalid = formState.errors.title?.message ?? formState.errors.head?.message ?? formState.errors.base?.message;
  const submit = handleSubmit(async (v) => {
    setFailed(null);
    try {
      const pr = await p.api.createPull({ title: v.title, body: v.body.trim(), head: v.head, base: v.base || defaultBranch, draft: v.draft });
      reset();
      p.onCreated(pr.number);
    } catch (e) {
      setFailed(errorText(e));
    }
  });
  return (
    <div className="gh-detail">
      <header className="gh-detail-head">
        <div className="gh-title-row">
          <PanelToggle which="list" only="closed" />
          <h2>{t("pull.newPull.title")}</h2>
          <CloseToGraph />
        </div>
        <div className="dim small">{t("pull.newPull.help.pushed")}</div>
      </header>
      <div className="gh-detail-body">
        <div className="gh-main">
          <div className="gh-form">
            <div className="gh-form-row">
              <label className="gh-field">
                <span>{t("pull.newPull.label.head")}</span>
                <select className="input" {...register("head")}>
                  {!p.branches.includes(head) && <option value={head}>{head || t("pull.newPull.option.select")}</option>}
                  {p.branches.map((b) => (
                    <option key={b}>{b}</option>
                  ))}
                </select>
              </label>
              <label className="gh-field">
                <span>{t("pull.newPull.label.base")}</span>
                {/* Shows the repository default until the reader types one over it. */}
                <input className="input mono" value={target} onChange={(e) => setValue("base", e.target.value, { shouldValidate: true })} />
              </label>
            </div>
            <label className="gh-field">
              <span>{t("pull.newPull.label.title")}</span>
              <input className="input" autoFocus {...register("title")} />
            </label>
            <Controller
              control={control}
              name="body"
              render={({ field }) => (
                <Composer
                  placeholder={t("pull.newPull.placeholder.body")}
                  submitLabel={draft ? t("pull.newPull.action.createDraft") : t("pull.newPull.action.create")}
                  rows={8}
                  allowEmpty
                  onCancel={p.onCancel}
                  extra={
                    <label className="check">
                      <input type="checkbox" {...register("draft")} /> Draft
                    </label>
                  }
                  value={field.value}
                  onChange={field.onChange}
                  busy={formState.isSubmitting}
                  error={failed ?? (invalid ? t(invalid as Key) : null)}
                  onSubmit={() => submit()}
                />
              )}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
