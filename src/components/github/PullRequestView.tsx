import { useState } from "react";
import { clsx } from "clsx";
import { runState, RUN_LABEL, type GhPull, type GhReviewComment, type GithubApi } from "../../github";
import { t } from "../../i18n";
import { latestVerdicts, reviewCounts } from "../../pullVerdicts";
import { ColumnResizer, CommentCard, Composer, Loading, useGhPanels } from "./shared";
import { useAct } from "./useAct";
import { EditTitleBody } from "./pull/EditTitleBody";
import { CommitRow } from "./pull/CommitRow";
import { FileDiff } from "./pull/FileDiff";
import { MergeBox } from "./pull/MergeBox";
import { PullHeader } from "./pull/PullHeader";
import { PullSidebar } from "./pull/PullSidebar";
import { Timeline, type TalkFilter } from "./pull/Timeline";
import { usePullRequest, type PullTab } from "./pull/usePullRequest";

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

export function PullDetail({ api, me, number, onChanged, onOpenUrl, onError, onCheckout }: DetailProps & { onCheckout: (branch: string) => void }) {
  const [tab, setTab] = useState<PullTab>("talk");
  const [filter, setFilter] = useState<TalkFilter>("all");
  const [focus, setFocus] = useState<{ path: string; line: number; side?: "LEFT" | "RIGHT"; key: number } | null>(null);
  const panels = useGhPanels();
  const [editing, setEditing] = useState(false);

  const { pull, talk, checks, files, commits, repoInfo, reloadAll } = usePullRequest({ api, number, tab, onChanged });
  const { run: act, busy } = useAct({ onError, onSuccess: reloadAll });

  if (!pull.data) return <Loading error={pull.error} loading="pull.detail.status.loading" failed="pull.detail.error.load" />;
  const pr: GhPull = pull.data;

  const reviews = talk.data?.reviews.filter((r) => r.state !== "PENDING") ?? [];
  // The merge box numbers come from tested pure functions (see pullVerdicts.ts for the rules).
  const verdicts = latestVerdicts(reviews);
  const { approvals, changes } = reviewCounts(verdicts);
  const showInFile = (c: GhReviewComment) => {
    setFocus({ path: c.path, line: c.line ?? 0, side: c.side, key: Date.now() });
    setTab("files");
  };
  return (
    <div className="gh-detail split">
      <div className="gh-detail-col">
        <PullHeader me={me} pr={pr} talk={talk} checks={checks} tab={tab} setTab={setTab} editing={editing} setEditing={setEditing} onOpenUrl={onOpenUrl} />

        <div className="gh-detail-body">
          <div className="gh-main">
            {tab === "talk" && (
              <div className="gh-talk">
                <MergeBox
                  api={api}
                  pr={pr}
                  checks={checks}
                  decision={talk.data?.decision ?? null}
                  repo={repoInfo.data}
                  approvals={approvals}
                  changes={changes}
                  act={act}
                  busy={busy}
                />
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
                <Timeline api={api} me={me} number={number} talk={talk} reviews={reviews} filter={filter} setFilter={setFilter} act={act} onShowInFile={showInFile} />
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
        <PullSidebar api={api} me={me} pr={pr} verdicts={verdicts} reloadAll={reloadAll} onCheckout={onCheckout} />
      </aside>
    </div>
  );
}
