import { useState } from "react";

interface Props {
  recent: string[];
  openRepos: Set<string>;
  onPick: () => void;
  onOpen: (path: string) => void;
}

export function NewTab({ recent, openRepos, onPick, onOpen }: Props) {
  const [q, setQ] = useState("");
  const list = recent.filter((r) => r.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <div className="welcome">
      <h1>gitcrab</h1>
      <p className="dim">저장소를 열어 그래프, 스테이징, 브랜치 작업을 시작하세요.</p>
      <button className="btn primary" onClick={onPick}>
        저장소 열기… (⌘O)
      </button>
      {recent.length > 0 && (
        <div className="recent-box">
          <input className="input" placeholder="최근 저장소 검색" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
          <ul className="recent">
            {list.map((r) => (
              <li key={r}>
                <button className="recent-item" onClick={() => onOpen(r)}>
                  <strong>{r.split("/").pop()}</strong>
                  <span className="dim mono small">{r}</span>
                  {openRepos.has(r) && <span className="open-pill">열림</span>}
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
