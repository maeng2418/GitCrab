import { useEffect, useMemo, useState } from "react";
import { api } from "../api";
import { usePrefs } from "../prefs";
import type { CommitDetail, FileChange } from "../types";
import { STATUS_LABEL, fullDate } from "../format";
import { FileList, FileListToolbar } from "./FileList";

const pathOf = (f: FileChange) => f.path;

interface Props {
  repo: string;
  detail: CommitDetail | null;
  activePath: string | null;
  onOpenFile: (file: FileChange) => void;
  onSelectCommit: (sha: string) => void;
}

/** Unchanged files from "View all files" have an empty status. */
export function CommitPanel({ repo, detail, activePath, onOpenFile, onSelectCommit }: Props) {
  const { prefs, update } = usePrefs();
  const viewAll = prefs.viewAllFiles;
  const [tree, setTree] = useState<{ sha: string; paths: string[] } | null>(null);
  const sha = detail?.sha;

  useEffect(() => {
    if (!viewAll || !sha || tree?.sha === sha) return;
    let stale = false;
    api
      .commitTree(repo, sha)
      .then((paths) => !stale && setTree({ sha, paths }))
      .catch(() => !stale && setTree({ sha, paths: [] }));
    return () => {
      stale = true;
    };
  }, [repo, sha, viewAll, tree?.sha]);

  const files = useMemo(() => {
    if (!detail) return [];
    if (!viewAll || tree?.sha !== detail.sha) return detail.files;
    const changed = new Set(detail.files.map((f) => f.path));
    const rest = tree.paths.filter((p) => !changed.has(p)).map((path): FileChange => ({ path, origPath: null, status: "" }));
    return [...detail.files, ...rest];
  }, [detail, viewAll, tree]);

  const changedDirs = useMemo(() => {
    const dirs = new Set<string>();
    for (const f of detail?.files ?? []) {
      const parts = f.path.split("/");
      for (let i = 1; i < parts.length; i++) dirs.add(parts.slice(0, i).join("/"));
    }
    return dirs;
  }, [detail]);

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
          <span>
            {viewAll ? `전체 파일 (${files.length}) · 변경 ${detail.files.length}` : `변경 파일 (${detail.files.length})`}
          </span>
          <span className="dim small">
            {Object.entries(counts)
              .map(([s, n]) => `${STATUS_LABEL[s] ?? s} ${n}`)
              .join(" · ")}
          </span>
        </header>
        {detail.parents.length > 1 && <p className="hint">머지 커밋: 첫 번째 부모와 비교한 변경입니다.</p>}
        <FileListToolbar viewAll={viewAll} onViewAll={(v) => update({ viewAllFiles: v })} />
        <FileList
          files={files}
          pathOf={pathOf}
          // With every file listed, only folders holding changes start open.
          defaultOpen={viewAll ? (dir) => changedDirs.has(dir) : undefined}
          renderFile={(f, { dir, name }, depth) => (
            <li
              className={`file-row${activePath === f.path ? " active" : ""}${f.status ? "" : " unchanged"}`}
              style={depth ? { paddingLeft: 10 + depth * 14 } : undefined}
              onClick={() => onOpenFile(f)}
              title={f.origPath ? `${f.origPath} → ${f.path}` : f.path}
            >
              <span className={`status-badge s-${f.status || "none"}`}>{f.status || "·"}</span>
              <span className="file-name">
                <span className="dim">{dir}</span>
                {name}
              </span>
            </li>
          )}
        />
      </section>
    </div>
  );
}
