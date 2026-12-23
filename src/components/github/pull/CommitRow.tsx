import { FileDiff } from "./FileDiff";
import { useState } from "react";
import { clsx } from "clsx";
import type { GhCommit, GithubApi } from "../../../github";
import { t } from "../../../i18n";
import { ago, Loading, useLoad } from "../shared";

/** A commit of the pull request; opens to its full message and the diff of that commit alone. */
export function CommitRow({ api, commit }: { api: GithubApi; commit: GhCommit }) {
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
