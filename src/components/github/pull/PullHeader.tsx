import { clsx } from "clsx";
import type { GhPull } from "../../../github";
import { t, tn } from "../../../i18n";
import { StatePill, PanelToggle, CloseToGraph } from "../shared";
import type { PullRequest, PullTab } from "./usePullRequest";

interface Props {
  me: string;
  pr: GhPull;
  talk: PullRequest["talk"];
  checks: PullRequest["checks"];
  tab: PullTab;
  setTab: (tab: PullTab) => void;
  editing: boolean;
  setEditing: (change: (editing: boolean) => boolean) => void;
  onOpenUrl: (url: string) => void;
}

export function PullHeader({ me, pr, talk, checks, tab, setTab, editing, setEditing, onOpenUrl }: Props) {
  const state = pr.merged ? "merged" : pr.state === "closed" ? "closed" : pr.draft ? "draft" : "open";
  return (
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
        · {t("pull.detail.status.commitCount", { n: pr.commits })} · {t("pull.detail.status.fileCount", { n: pr.changed_files })} <span className="gh-add">+{pr.additions}</span>{" "}
        <span className="gh-del">−{pr.deletions}</span>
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
  );
}
