import type { CommitDetail, FileChange } from "../types";
import { STATUS_LABEL, fullDate, splitPath } from "../format";

interface Props {
  detail: CommitDetail | null;
  activePath: string | null;
  onOpenFile: (file: FileChange) => void;
  onSelectCommit: (sha: string) => void;
}

export function CommitPanel({ detail, activePath, onOpenFile, onSelectCommit }: Props) {
  if (!detail) return <div className="panel"><div className="empty">불러오는 중…</div></div>;
  const [subject, ...body] = detail.message.split("\n");
  const counts = detail.files.reduce<Record<string, number>>((acc, f) => {
    acc[f.status] = (acc[f.status] ?? 0) + 1;
    return acc;
  }, {});

  return (
    <div className="panel commit-detail">
      <div className="panel-title">
        <span className="mono">커밋 {detail.sha.slice(0, 7)}</span>
        <button className="btn small" onClick={() => void navigator.clipboard.writeText(detail.sha)}>
          SHA 복사
        </button>
      </div>
      <h2 className="commit-subject">{subject}</h2>
      {body.join("\n").trim() && <pre className="commit-body">{body.join("\n").trim()}</pre>}
      <dl className="commit-meta">
        <dt>작성자</dt>
        <dd>
          {detail.author} <span className="dim">&lt;{detail.email}&gt;</span>
        </dd>
        <dt>작성일</dt>
        <dd>{fullDate(detail.authorTime)}</dd>
        {detail.committer !== detail.author && (
          <>
            <dt>커미터</dt>
            <dd>{detail.committer}</dd>
          </>
        )}
        <dt>부모</dt>
        <dd>
          {detail.parents.length === 0 && <span className="dim">없음 (루트 커밋)</span>}
          {detail.parents.map((p) => (
            <button key={p} className="link mono" onClick={() => onSelectCommit(p)}>
              {p.slice(0, 7)}
            </button>
          ))}
        </dd>
      </dl>
      <section className="file-section">
        <header>
          <span>변경 파일 ({detail.files.length})</span>
          <span className="dim small">
            {Object.entries(counts)
              .map(([s, n]) => `${STATUS_LABEL[s] ?? s} ${n}`)
              .join(" · ")}
          </span>
        </header>
        {detail.parents.length > 1 && <p className="hint">머지 커밋: 첫 번째 부모와 비교한 변경입니다.</p>}
        <ul>
          {detail.files.map((f) => {
            const { dir, name } = splitPath(f.path);
            return (
              <li
                key={f.path}
                className={`file-row${activePath === f.path ? " active" : ""}`}
                onClick={() => onOpenFile(f)}
                title={f.origPath ? `${f.origPath} → ${f.path}` : f.path}
              >
                <span className={`status-badge s-${f.status}`}>{f.status}</span>
                <span className="file-name">
                  <span className="dim">{dir}</span>
                  {name}
                </span>
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}
