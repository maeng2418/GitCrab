import { memo, useEffect, useMemo, useState } from "react";
import { countRender } from "../renderCount";
import { api } from "../api";
import { DEFAULT_PREFS, usePrefs } from "../prefs";
import type { CommitDetail, FileChange, RebasePlan, RebaseStep } from "../types";
import { fullDate } from "../format";
import { authorColor, initials } from "../authors";
import { countDiffStats } from "../diffStats";
import { DiffStats, FileStatusIcon } from "./DiffStats";
import { FileList, FileListToolbar } from "./FileList";
import { Resizer } from "./Resizer";
import { EditorIcon } from "./icons";

const pathOf = (f: FileChange) => f.path;
const statusOf = (f: FileChange) => f.status;
const subjectOf = (message: string) => message.split("\n")[0].trim();
const bodyOf = (message: string) => message.split("\n").slice(1).join("\n").trim();

interface Props {
  repo: string;
  detail: CommitDetail | null;
  activePath: string | null;
  onOpenFile: (file: FileChange) => void;
  onSelectCommit: (sha: string) => void;
  /** Files changed in the working directory (shows the "변경 보기" banner). */
  wipCount: number;
  onViewChanges: () => void;
  busy: boolean;
  /** Current HEAD sha; whether a commit can be reworded depends on it. */
  head: string | null;
  /** Rewrites the commit message by rebasing the commits after `base`. */
  onReword: (base: string, steps: RebaseStep[]) => void;
}

interface Reword {
  sha: string;
  summary: string;
  description: string;
  plan: RebasePlan;
}

/** Unchanged files from "View all files" have an empty status. */
export const CommitPanel = memo(function CommitPanel({ repo, detail, activePath, onOpenFile, onSelectCommit, wipCount, onViewChanges, busy, head, onReword }: Props) {
  countRender("CommitPanel");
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

  // Whether this commit's message can be rewritten: a non-merge, non-root commit on the
  // current branch with no merges after it. Until that is known, no edit affordance shows.
  const [rewordable, setRewordable] = useState<{ sha: string; plan: RebasePlan } | null>(null);
  const parent = detail && detail.parents.length === 1 ? detail.parents[0] : null;
  useEffect(() => {
    // HEAD moved (checkout, commit, rebase): forget the old answer and any edit based on it.
    setRewordable(null);
    setReword(null);
    if (!sha || !parent) return;
    let stale = false;
    // Wait out key repeat over cached commits; each probe costs several git processes.
    const timer = window.setTimeout(() => {
      api
        .rebasePlan(repo, parent)
        .then((plan) => !stale && setRewordable(!plan.hasMerges && plan.commits.some((c) => c.sha === sha) ? { sha, plan } : null))
        .catch(() => !stale && setRewordable(null));
    }, 150);
    return () => {
      stale = true;
      window.clearTimeout(timer);
    };
  }, [repo, sha, parent, head]);
  const rewordPlan = rewordable && rewordable.sha === sha && parent ? rewordable.plan : null;

  const [reword, setReword] = useState<Reword | null>(null);
  // Leaving the commit cancels an unfinished edit.
  const editing = reword && reword.sha === sha ? reword : null;

  if (!detail) return <div className="panel"><div className="empty">불러오는 중…</div></div>;

  const startReword = () => {
    if (editing || busy || !rewordPlan) return;
    const [first, ...rest] = detail.message.split("\n");
    setReword({ sha: detail.sha, summary: first, description: rest.join("\n").trim(), plan: rewordPlan });
  };
  const submitReword = () => {
    if (!editing || !editing.summary.trim()) return;
    const message = editing.description.trim() ? `${editing.summary.trim()}\n\n${editing.description.trim()}` : editing.summary.trim();
    onReword(
      detail.parents[0],
      editing.plan.commits.map((c) => (c.sha === detail.sha ? { kind: "reword", sha: c.sha, message } : { kind: "pick", sha: c.sha, message: null })),
    );
    setReword(null);
  };
  const rewordChanged = !!editing && `${editing.summary.trim()}\n${editing.description.trim()}` !== `${subjectOf(detail.message)}\n${bodyOf(detail.message)}`;
  const [subject, ...body] = detail.message.split("\n");
  const bodyText = body.join("\n").trim();
  const stats = countDiffStats(detail.files.map((f) => f.status));
  const layout = prefs.layout;

  return (
    <div className="panel commit-detail">
      {wipCount > 0 && (
        <div className="wip-banner">
          <span>작업 디렉터리에 변경된 파일 {wipCount}개</span>
          <button className="btn small" onClick={onViewChanges}>
            변경 보기
          </button>
        </div>
      )}
      <div className="commit-head">
        <span className="commit-head-sha">
          <span className="dim">commit:</span> <span className="mono">{detail.sha.slice(0, 7)}</span>
        </span>
        <button className="btn ghost small" onClick={() => void navigator.clipboard.writeText(detail.sha)} title={detail.sha}>
          SHA 복사
        </button>
      </div>
      {editing ? (
        <div className="commit-message-box rewording" style={{ height: layout.messageBox }}>
          <input
            className="input reword-summary"
            value={editing.summary}
            autoFocus
            aria-label="커밋 요약"
            onChange={(e) => setReword({ ...editing, summary: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === "Escape") setReword(null);
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) submitReword();
            }}
          />
          <textarea
            className="input reword-description"
            value={editing.description}
            placeholder="설명 (선택)"
            aria-label="커밋 설명"
            onChange={(e) => setReword({ ...editing, description: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === "Escape") setReword(null);
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) submitReword();
            }}
          />
        </div>
      ) : (
        <div
          className={`commit-message-box${rewordPlan ? " editable" : ""}`}
          style={{ maxHeight: layout.messageBox }}
          onDoubleClick={rewordPlan ? startReword : undefined}
          title={rewordPlan ? "더블클릭하여 커밋 메시지 수정" : undefined}
        >
          {rewordPlan && (
            <button className="btn ghost small icon-only reword-btn" aria-label="커밋 메시지 수정" title="커밋 메시지 수정" onClick={startReword}>
              <EditorIcon size={13} />
            </button>
          )}
          <h2 className="commit-subject">{subject}</h2>
          {bodyText && <pre className="commit-body">{bodyText}</pre>}
        </div>
      )}
      <Resizer
        axis="y"
        className="message-resizer"
        label="커밋 메시지 높이"
        value={layout.messageBox}
        min={80}
        max={640}
        onChange={(messageBox) => update({ layout: { ...layout, messageBox } })}
        onReset={() => update({ layout: { ...layout, messageBox: DEFAULT_PREFS.layout.messageBox } })}
      />
      {editing && (
        <div className="reword-actions">
          <p className="reword-note">
            이 메시지를 수정하면 커밋 {editing.plan.commits.length}개가 리베이스됩니다. 이미 push한 커밋이면 force push가 필요합니다.
          </p>
          <div className="reword-buttons">
            <button className="btn reword-ok" disabled={!editing.summary.trim() || !rewordChanged || busy} onClick={submitReword} title="⌘Enter">
              메시지 수정
            </button>
            <button className="btn reword-cancel" onClick={() => setReword(null)} title="Esc">
              취소
            </button>
          </div>
        </div>
      )}
      <div className="commit-author">
        <span className="author-avatar" style={{ background: authorColor(detail.email, detail.author) }} aria-hidden>
          {initials(detail.author)}
        </span>
        <div className="commit-author-text">
          <div className="commit-author-name" title={`${detail.author} <${detail.email}>`}>
            {detail.author}
          </div>
          <div className="dim small">
            작성 <span className="commit-date">{fullDate(detail.authorTime)}</span>
          </div>
          {(detail.committer !== detail.author || detail.commitTime !== detail.authorTime) && (
            <div className="dim small">
              커밋 {detail.committer !== detail.author && <span className="commit-date">{detail.committer} · </span>}
              <span className="commit-date">{fullDate(detail.commitTime)}</span>
            </div>
          )}
        </div>
        <div className="commit-parents">
          <span className="dim">{detail.parents.length > 1 ? "parents:" : "parent:"}</span>
          {detail.parents.length === 0 && <span className="dim">없음</span>}
          {detail.parents.map((p) => (
            <button key={p} className="link mono" onClick={() => onSelectCommit(p)} title={`${p} 로 이동`}>
              {p.slice(0, 7)}
            </button>
          ))}
        </div>
      </div>
      <section className="file-section">
        <header>
          <DiffStats stats={stats} verbose />
          {viewAll && <span className="dim small">전체 파일 {files.length}개</span>}
        </header>
        {detail.parents.length > 1 && <p className="hint">머지 커밋: 첫 번째 부모와 비교한 변경입니다.</p>}
        <FileListToolbar viewAll={viewAll} onViewAll={(v) => update({ viewAllFiles: v })} />
        <FileList
          files={files}
          pathOf={pathOf}
          statusOf={statusOf}
          expandAll
          limitKey={detail.sha}
          // With every file listed, only folders holding changes start open.
          defaultOpen={viewAll ? (dir) => changedDirs.has(dir) : undefined}
          renderFile={(f, { dir, name }, depth) => (
            <li
              className={`file-row${activePath === f.path ? " active" : ""}${f.status ? "" : " unchanged"}`}
              style={depth ? { paddingLeft: 10 + depth * 14 } : undefined}
              onClick={() => onOpenFile(f)}
              title={f.origPath ? `${f.origPath} → ${f.path}` : f.path}
            >
              <FileStatusIcon status={f.status} />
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
});
