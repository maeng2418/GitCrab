import { useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import type { GithubApi } from "../../github";
import { t, tn } from "../../i18n";
import { useContextMenu } from "../ContextMenu";
import { ColumnResizer, CommentCard, Composer, errorText, Loading, SideSection, StatePill, useLoad, PanelToggle, useGhPanels, CloseToGraph } from "./shared";
import { EditTitleBody } from "./pull/EditTitleBody";
import { IssueSidebar } from "./pull/IssueSidebar";
import type { DetailProps } from "./PullRequestView";
import { useAct } from "./useAct";

export function IssueDetail({ api, me, number, onChanged, onOpenUrl, onError }: DetailProps) {
  const [editing, setEditing] = useState(false);
  const openMenu = useContextMenu();
  const panels = useGhPanels();
  const issue = useLoad(() => api.issue(number), ["issue", number]);
  const comments = useLoad(() => api.comments(number), ["comments", number]);
  const reloadAll = () => {
    issue.reload();
    comments.reload();
    onChanged();
  };
  const { run: act, busy } = useAct({ onError, onSuccess: reloadAll });

  if (!issue.data) return <Loading error={issue.error} loading="issue.detail.status.loading" failed="issue.detail.error.load" />;
  const it = issue.data;
  const close = (e: React.MouseEvent<HTMLElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    openMenu({ clientX: r.left, clientY: r.top - 70 }, [
      { label: t("issue.closeMenu.action.completed"), onClick: () => void act(() => api.updateIssue(number, { state: "closed", state_reason: "completed" })) },
      { label: t("issue.closeMenu.action.notPlanned"), onClick: () => void act(() => api.updateIssue(number, { state: "closed", state_reason: "not_planned" })) },
    ]);
  };
  const pickMilestone = (e: React.MouseEvent<HTMLButtonElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    void api
      .milestones()
      .then((list) =>
        openMenu({ clientX: r.left, clientY: r.bottom + 2 }, [
          ...(list.length
            ? list.map((m) => ({ label: m.title, checked: it.milestone?.number === m.number, onClick: () => void act(() => api.updateIssue(number, { milestone: m.number })) }))
            : [{ label: t("issue.milestone.empty"), disabled: true }]),
          ...(it.milestone
            ? ["separator" as const, { label: t("issue.milestone.action.clear"), onClick: () => void act(() => api.updateIssue(number, { milestone: null })) }]
            : []),
        ]),
      )
      .catch((err) => onError(errorText(err)));
  };

  return (
    <div className="gh-detail split">
      <div className="gh-detail-col">
        <header className="gh-detail-head">
          <div className="gh-title-row">
            <PanelToggle which="list" only="closed" />
            <StatePill kind={it.state}>{it.state === "open" ? "Open" : "Closed"}</StatePill>
            <h2>
              {it.title} <span className="dim">#{it.number}</span>
            </h2>
            {it.user?.login === me && (
              <button className="btn" onClick={() => setEditing((v) => !v)}>
                {editing ? t("issue.detail.action.cancelEdit") : t("issue.detail.action.edit")}
              </button>
            )}
            <button className="btn" onClick={() => onOpenUrl(it.html_url)}>
              {t("issue.detail.action.openInBrowser")}
            </button>
            <PanelToggle which="side" only="closed" />
            <CloseToGraph />
          </div>
          <div className="dim small">
            {tn("issue.detail.status.openedBy", { user: <strong className="gh-strong">{it.user?.login ?? "ghost"}</strong> })} ·{" "}
            {t("issue.detail.status.commentCount", { n: it.comments })}
            {it.locked ? ` · ${t("issue.detail.status.locked")}` : ""}
          </div>
        </header>
        <div className="gh-detail-body">
          <div className="gh-main">
            {editing ? (
              <EditTitleBody
                title={it.title}
                body={it.body ?? ""}
                onCancel={() => setEditing(false)}
                onSave={(title, body) => api.updateIssue(number, { title, body }).then(() => (setEditing(false), reloadAll()))}
              />
            ) : (
              <CommentCard
                login={it.user?.login ?? "ghost"}
                time={it.created_at}
                body={it.body}
                canEdit={false}
                onTasks={(body) => api.updateIssue(number, { body }).then(issue.reload)}
              />
            )}
            {!comments.data && <Loading error={comments.error} loading="issue.comments.status.loading" failed="issue.comments.error.load" />}
            {comments.data?.map((c) => (
              <CommentCard
                key={c.id}
                login={c.user?.login ?? "ghost"}
                time={c.created_at}
                body={c.body}
                canEdit={c.user?.login === me}
                onEdit={(body) => api.editComment(c.id, body).then(comments.reload)}
                onDelete={() => api.deleteComment(c.id).then(reloadAll)}
              />
            ))}
            <Composer
              placeholder={t("issue.composer.placeholder")}
              submitLabel={t("issue.composer.action.submit")}
              onSubmit={(body) => api.addComment(number, body).then(reloadAll)}
              extra={
                it.state === "open" ? (
                  <button className="btn" disabled={busy} onClick={close}>
                    {t("issue.composer.action.close")}
                  </button>
                ) : (
                  <button className="btn" disabled={busy} onClick={() => void act(() => api.updateIssue(number, { state: "open" }))}>
                    {t("issue.composer.action.reopen")}
                  </button>
                )
              }
            />
          </div>
        </div>
      </div>
      {panels.side && <ColumnResizer which="ghSide" />}
      <aside className="gh-side" hidden={!panels.side}>
        <div className="gh-side-top">
          <PanelToggle which="side" only="open" />
          <span>{t("issue.sidebar.title")}</span>
        </div>
        <IssueSidebar api={api} issue={it} onChanged={reloadAll} />
        <SideSection title={t("issue.milestone.title")} action={t("issue.milestone.action.set")} onAction={pickMilestone}>
          {it.milestone ? <div>{it.milestone.title}</div> : <div className="dim">{t("issue.milestone.status.none")}</div>}
        </SideSection>
        <SideSection title={t("issue.conversation.title")}>
          <button className="btn" disabled={busy} onClick={() => void act(() => api.lock(number, !it.locked))}>
            {it.locked ? t("issue.conversation.action.unlock") : t("issue.conversation.action.lock")}
          </button>
        </SideSection>
      </aside>
    </div>
  );
}

const issueSchema = z.object({ title: z.string().trim().min(1), body: z.string() });

/** Form for opening an issue. */
export function NewIssue(p: { api: GithubApi; onCreated: (number: number) => void; onCancel: () => void }) {
  const [error, setError] = useState<string | null>(null);
  const { register, control, handleSubmit, reset, formState } = useForm({
    mode: "onChange",
    resolver: zodResolver(issueSchema),
    defaultValues: { title: "", body: "" },
  });
  const submit = handleSubmit(async (v) => {
    setError(null);
    try {
      const issue = await p.api.createIssue({ title: v.title, body: v.body.trim() });
      reset();
      p.onCreated(issue.number);
    } catch (e) {
      setError(errorText(e));
    }
  });
  return (
    <div className="gh-detail">
      <header className="gh-detail-head">
        <div className="gh-title-row">
          <PanelToggle which="list" only="closed" />
          <h2>{t("issue.newIssue.title")}</h2>
          <CloseToGraph />
        </div>
      </header>
      <div className="gh-detail-body">
        <div className="gh-main">
          <div className="gh-form">
            <label className="gh-field">
              <span>{t("issue.newIssue.label.title")}</span>
              <input className="input" autoFocus {...register("title")} />
              {formState.errors.title && (
                <span className="gh-error" role="alert">
                  {t("issue.newIssue.error.titleRequired")}
                </span>
              )}
            </label>
            <Controller
              control={control}
              name="body"
              render={({ field }) => (
                <Composer
                  placeholder={t("issue.newIssue.placeholder.body")}
                  submitLabel={t("issue.newIssue.action.submit")}
                  rows={8}
                  allowEmpty
                  onCancel={p.onCancel}
                  value={field.value}
                  onChange={field.onChange}
                  busy={formState.isSubmitting}
                  error={error}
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
