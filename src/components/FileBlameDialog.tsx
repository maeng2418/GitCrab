import { useEffect, useState } from "react";
import { Dialog, DialogPanel } from "@headlessui/react";
import { api } from "../api";
import type { BlameLine } from "../types";
import { t } from "../i18n";
import { errorText } from "../errors";

interface Props {
  repo: string;
  path: string;
  onClose: () => void;
  /** Jumps to the commit that last touched the line; the dialog stays open when the graph does not show it. */
  onSelect: (sha: string) => void;
}

/** Lines rendered at once; very large files grow on demand like the file lists. */
const BLAME_ROWS = 1000;

/** Blame of one work tree file: each line with the commit that last changed it. */
export function FileBlameDialog({ repo, path, onClose, onSelect }: Props) {
  const [lines, setLines] = useState<BlameLine[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [limit, setLimit] = useState(BLAME_ROWS);

  useEffect(() => {
    let stale = false;
    api
      .fileBlame(repo, path)
      .then((l) => !stale && setLines(l))
      .catch((e) => !stale && setError(errorText(e)));
    return () => {
      stale = true;
    };
  }, [repo, path]);

  return (
    <Dialog open onClose={onClose} className="dialog-backdrop" aria-label={t("file.blame.aria.dialog")}>
      <DialogPanel className="dialog file-dialog blame-dialog">
        <h3>{t("file.blame.title", { path })}</h3>
        {error && <p className="dialog-error">{error}</p>}
        {!lines && !error && <div className="empty">{t("common.ui.status.loading")}</div>}
        {lines?.length === 0 && <div className="empty">{t("file.blame.empty")}</div>}
        <ul className="blame-list">
          {lines?.slice(0, limit).map((l, i) => {
            // The commit column repeats only where the blaming commit changes.
            const head = i === 0 || lines[i - 1].sha !== l.sha;
            return (
              <li key={l.lineNo} className="blame-row">
                <span className="blame-commit">
                  {head &&
                    // Uncommitted lines blame to the all-zero sha: there is no commit to jump to.
                    (/^0+$/.test(l.sha) ? (
                      <span className="mono dim">{l.sha.slice(0, 7)}</span>
                    ) : (
                      <button className="link mono" onClick={() => onSelect(l.sha)} title={`${l.sha}\n${l.author}`}>
                        {l.sha.slice(0, 7)}
                      </button>
                    ))}
                </span>
                <span className="blame-author dim small">{head ? l.author : ""}</span>
                <span className="blame-no dim mono">{l.lineNo}</span>
                <span className="blame-text mono">{l.text}</span>
              </li>
            );
          })}
        </ul>
        {lines && lines.length > limit && (
          <button className="link" onClick={() => setLimit(Infinity)}>
            {t("file.blame.action.showRest", { n: (lines.length - limit).toLocaleString() })}
          </button>
        )}
        <div className="dialog-actions">
          <button className="btn" onClick={onClose}>
            {t("common.ui.action.close")}
          </button>
        </div>
      </DialogPanel>
    </Dialog>
  );
}
