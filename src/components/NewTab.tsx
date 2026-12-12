import { useState } from "react";
import { t } from "../i18n";
import { NewRepoDialog } from "./NewRepoDialog";
import { FolderIcon, PlusIcon, PullIcon } from "./icons";

interface Props {
  recent: string[];
  openRepos: Set<string>;
  onPick: () => void;
  onOpen: (path: string) => void;
  /** Drops a path from the recent list; the repository itself is untouched. */
  onRemove: (path: string) => void;
}

export function NewTab({ recent, openRepos, onPick, onOpen, onRemove }: Props) {
  const [q, setQ] = useState("");
  const [dialog, setDialog] = useState<"clone" | "create" | null>(null);
  // New repositories default to the folder that holds the most recent one.
  const defaultParent = recent[0]?.replace(/\/[^/]+\/?$/, "") ?? "";
  const list = recent.filter((r) => r.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <div className="welcome">
      <h1>GitCrab</h1>
      <p className="dim">{t("repo.welcome.help")}</p>
      <div className="welcome-actions">
        <button className="btn primary" onClick={onPick} title="⌘O">
          <FolderIcon size={15} /> {t("repo.welcome.action.open")}
        </button>
        <button className="btn" onClick={() => setDialog("clone")}>
          <PullIcon size={15} /> Clone
        </button>
        <button className="btn" onClick={() => setDialog("create")}>
          <PlusIcon size={15} /> {t("repo.welcome.action.create")}
        </button>
      </div>
      {dialog && (
        <NewRepoDialog
          mode={dialog}
          defaultParent={defaultParent}
          onCancel={() => setDialog(null)}
          onDone={(path) => {
            setDialog(null);
            onOpen(path);
          }}
        />
      )}
      {recent.length > 0 && (
        <div className="recent-box">
          <input className="input" placeholder={t("repo.recent.placeholder")} value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
          <ul className="recent">
            {list.map((r) => (
              <li key={r} className="recent-row">
                <button className="recent-item" onClick={() => onOpen(r)}>
                  <strong>{r.split("/").pop()}</strong>
                  <span className="dim mono small">{r}</span>
                  {openRepos.has(r) && <span className="open-pill">{t("repo.recent.status.open")}</span>}
                </button>
                <button
                  className="recent-remove"
                  title={t("repo.recent.tooltip.remove")}
                  aria-label={t("repo.recent.aria.remove", { name: r.split("/").pop() ?? "" })}
                  onClick={() => onRemove(r)}
                >
                  ×
                </button>
              </li>
            ))}
            {list.length === 0 && <li className="hint">{t("repo.recent.empty")}</li>}
          </ul>
        </div>
      )}
    </div>
  );
}
