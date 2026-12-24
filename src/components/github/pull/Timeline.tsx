import { clsx } from "clsx";
import { threadComments, type GhReview, type GhReviewComment, type GithubApi } from "../../../github";
import { t, tn } from "../../../i18n";
import { ago, Avatar, Body, CommentCard } from "../shared";
import type { useAct } from "../useAct";
import { REVIEW_LABEL } from "./labels";
import { Thread } from "./Thread";
import type { PullRequest } from "./usePullRequest";

export type TalkFilter = "all" | "unresolved" | "code";

interface Props {
  api: GithubApi;
  me: string;
  number: number;
  talk: PullRequest["talk"];
  /** Submitted reviews. */
  reviews: GhReview[];
  filter: TalkFilter;
  setFilter: (filter: TalkFilter) => void;
  act: ReturnType<typeof useAct>["run"];
  onShowInFile: (comment: GhReviewComment) => void;
}

/** The comments, reviews and code conversations of a pull request, oldest first. */
export function Timeline({ api, me, number, talk, reviews, filter, setFilter, act, onShowInFile }: Props) {
  const threads = threadComments(talk.data?.reviewComments ?? []);
  const threadOf = (rootId: number) => talk.data?.threads.find((t) => t.rootId === rootId) ?? null;
  const known = (talk.data?.threads.length ?? 0) > 0;
  const isResolved = (t: GhReviewComment[]) => threadOf(t[0].id)?.isResolved ?? null;
  const unresolvedCount = known ? threads.filter((t) => isResolved(t) === false).length : 0;
  const resolvedCount = known ? threads.filter((t) => isResolved(t) === true).length : 0;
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
        onShowInFile={() => onShowInFile(t[0])}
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

  return (
    <>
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
            <button key={id} className={clsx("gh-chip", filter === id && "on")} aria-pressed={filter === id} disabled={id === "unresolved" && !known} onClick={() => setFilter(id)}>
              {label}
            </button>
          ))}
        </div>
      )}
      {timeline.map((t) => t.node)}
      {filter !== "all" && timeline.length === 0 && <div className="gh-empty dim">{filter === "unresolved" ? t("pull.talk.empty.unresolved") : t("pull.talk.empty.code")}</div>}
    </>
  );
}
