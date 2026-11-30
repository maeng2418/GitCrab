import { useState } from "react";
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
      <p className="dim">저장소를 열어 그래프, 스테이징, 브랜치 작업을 시작하세요.</p>
      <div className="welcome-actions">
        <button className="btn primary" onClick={onPick} title="⌘O">
          <FolderIcon size={15} /> 열기
        </button>
        <button className="btn" onClick={() => setDialog("clone")}>
          <PullIcon size={15} /> Clone
        </button>
        <button className="btn" onClick={() => setDialog("create")}>
          <PlusIcon size={15} /> 새로 만들기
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
          <input className="input" placeholder="최근 저장소 검색" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
          <ul className="recent">
            {list.map((r) => (
              <li key={r} className="recent-row">
                <button className="recent-item" onClick={() => onOpen(r)}>
                  <strong>{r.split("/").pop()}</strong>
                  <span className="dim mono small">{r}</span>
                  {openRepos.has(r) && <span className="open-pill">열림</span>}
                </button>
                <button className="recent-remove" title="최근 목록에서 제거 (저장소는 그대로 둡니다)" aria-label={`${r.split("/").pop()} 최근 목록에서 제거`} onClick={() => onRemove(r)}>
                  ×
                </button>
              </li>
            ))}
            {list.length === 0 && <li className="hint">일치하는 저장소가 없습니다</li>}
          </ul>
        </div>
      )}
    </div>
  );
}
