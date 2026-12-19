import { useEffect, useState } from "react";
import { Dialog, DialogPanel } from "@headlessui/react";
import { api } from "../api";
import type { FileCommit } from "../types";
import { fullDate } from "../format";
import { t } from "../i18n";
import { errorText } from "../errors";

interface Props {
  repo: string;
  path: string;
  onClose: () => void;
  /** Jumps to the commit in the graph and closes the dialog; it stays open when the graph does not show the commit. */
  onSelect: (sha: string) => void;
}

/** Commits that touched one file, newest first; picking one shows it in the graph. */
export function FileHistoryDialog({ repo, path, onClose, onSelect }: Props) {
  const [commits, setCommits] = useState<FileCommit[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let stale = false;
    api
      .fileHistory(repo, path)
      .then((c) => !stale && setCommits(c))
      .catch((e) => !stale && setError(errorText(e)));
    return () => {
      stale = true;
    };
  }, [repo, path]);

  return (
    <Dialog open onClose={onClose} className="dialog-backdrop" aria-label={t("file.history.aria.dialog")}>
      <DialogPanel className="dialog file-dialog">
        <h3>{t("file.history.title", { path })}</h3>
        {error && <p className="dialog-error">{error}</p>}
        {!commits && !error && <div className="empty">{t("common.ui.status.loading")}</div>}
        {commits?.length === 0 && <div className="empty">{t("file.history.empty")}</div>}
        <ul className="history-list">
          {commits?.map((c) => (
            <li key={c.sha}>
              <button className="history-row" onClick={() => onSelect(c.sha)} title={c.sha}>
                <span className="mono dim history-sha">{c.sha.slice(0, 7)}</span>
                <span className="history-subject">{c.subject}</span>
                <span className="dim small history-meta">
                  {c.author} · {fullDate(c.timestamp)}
                </span>
              </button>
            </li>
          ))}
        </ul>
        <div className="dialog-actions">
          <button className="btn" onClick={onClose}>
            {t("common.ui.action.close")}
          </button>
        </div>
      </DialogPanel>
    </Dialog>
  );
}
