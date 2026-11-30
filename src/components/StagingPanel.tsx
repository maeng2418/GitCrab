import { memo, useEffect } from "react";
import { countRender } from "../renderCount";
import { usePrefs } from "../prefs";
import type { FileChange, Status } from "../types";
import { FileList, FileListToolbar } from "./FileList";
import { FileStatusIcon } from "./DiffStats";
import { TrashIcon } from "./icons";

const pathOf = (f: FileChange) => f.path;

const SUMMARY_SOFT_LIMIT = 72;

function FileRow({
  file,
  label,
  depth,
  active,
  actionLabel,
  busy,
  onOpen,
  onAction,
  extra,
}: {
  file: FileChange;
  label: { dir: string; name: string };
  depth: number;
  active: boolean;
  actionLabel?: string;
  busy: boolean;
  onOpen: () => void;
  onAction?: () => void;
  extra?: { label: string; onClick: () => void };
}) {
  const { dir, name } = label;
  return (
    <li className={`file-row${active ? " active" : ""}`} style={depth ? { paddingLeft: 10 + depth * 14 } : undefined} onClick={onOpen} title={file.path}>
      <FileStatusIcon status={file.status} />
      <span className="file-name">
        <span className="dim">{dir}</span>
        {name}
      </span>
      {extra && (
        <button
          className="btn small row-action"
          disabled={busy}
          onClick={(e) => {
            e.stopPropagation();
            extra.onClick();
          }}
        >
          {extra.label}
        </button>
      )}
      {onAction && actionLabel && (
        <button
          className="btn small row-action"
          disabled={busy}
          onClick={(e) => {
            e.stopPropagation();
            onAction();
          }}
        >
          {actionLabel}
        </button>
      )}
    </li>
  );
}

interface Props {
  status: Status;
  branch: string | null;
  busy: boolean;
  activePath: { path: string; staged: boolean } | null;
  onOpenFile: (file: FileChange, staged: boolean) => void;
  onStage: (paths: string[]) => void;
  onUnstage: (paths: string[]) => void;
  onStageAll: () => void;
  onUnstageAll: () => void;
  onCommit: (message: string, stageAllFirst: boolean) => Promise<boolean>;
  onMergeTool: (path: string) => void;
  /** Asks for confirmation, then discards every change. */
  onDiscardAll: () => void;
  /** Commit message draft, shared with the graph's WIP row. */
  draft: CommitDraft;
  onDraft: (update: (d: CommitDraft) => CommitDraft) => void;
}

export interface CommitDraft {
  summary: string;
  description: string;
}

/** The empty draft: the commit template when enabled. */
export function templateDraft(prefs: { useCommitTemplate: boolean; commitTemplate: string }): CommitDraft {
  const template = prefs.useCommitTemplate ? prefs.commitTemplate : "";
  const [summary, ...rest] = template.split("\n");
  return { summary: summary ?? "", description: rest.join("\n").trim() };
}

export const StagingPanel = memo(function StagingPanel(props: Props) {
  countRender("StagingPanel");
  const { status, branch, busy, activePath } = props;
  const { prefs } = usePrefs();
  const { summary: tplSummary, description: tplDescription } = templateDraft(prefs);
  const { summary, description } = props.draft;
  const setSummary = (v: string | ((s: string) => string)) =>
    props.onDraft((d) => ({ ...d, summary: typeof v === "function" ? v(d.summary) : v }));
  const setDescription = (v: string | ((s: string) => string)) =>
    props.onDraft((d) => ({ ...d, description: typeof v === "function" ? v(d.description) : v }));

  // During a merge/cherry-pick, prefill the message git prepared (MERGE_MSG).
  const pending = status.operationMessage;
  useEffect(() => {
    if (!pending) return;
    const [first, ...rest] = pending.split("\n");
    setSummary((s) => (s.trim() && s !== tplSummary ? s : first));
    setDescription((d) => (d.trim() && d !== tplDescription ? d : rest.join("\n").trim()));
  }, [pending]); // eslint-disable-line react-hooks/exhaustive-deps

  const message = description.trim() ? `${summary.trim()}\n\n${description.trim()}` : summary.trim();
  const canCommit = !busy && summary.trim().length > 0 && (status.staged.length > 0 || status.operation === "merge");
  const canCommitAll = !busy && summary.trim().length > 0 && (status.staged.length > 0 || status.unstaged.length > 0);

  const submit = async (stageAllFirst: boolean) => {
    if (stageAllFirst ? !canCommitAll : !canCommit) return;
    if (await props.onCommit(message, stageAllFirst)) {
      setSummary(tplSummary ?? "");
      setDescription(tplDescription);
    }
  };

  // Cmd/Ctrl+Enter commits staged files; with Shift it stages everything first.
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      void submit(e.shiftKey);
    }
  };

  const changeCount = new Set([...status.staged, ...status.unstaged, ...status.conflicted].map((f) => f.path)).size;
  const isActive = (f: FileChange, staged: boolean) => activePath?.path === f.path && activePath.staged === staged;

  return (
    <div className="panel staging">
      <div className="panel-title">
        <button
          className="btn small icon-only discard-all"
          aria-label="모든 변경 버리기"
          title="모든 변경 버리기 (staged·unstaged·새 파일 전부 삭제)"
          disabled={busy || changeCount === 0 || !!status.operation}
          onClick={props.onDiscardAll}
        >
          <TrashIcon size={14} />
        </button>
        <span className="staging-count">파일 {changeCount}개 변경</span>
        {branch && (
          <span className="branch-pill" title={branch}>
            ⎇ {branch}
          </span>
        )}
      </div>
      <FileListToolbar />

      {status.conflicted.length > 0 && (
        <section className="file-section conflicted">
          <header>
            <span>충돌 ({status.conflicted.length})</span>
          </header>
          <p className="hint">충돌을 해결한 뒤 파일을 스테이징하면 해결로 표시됩니다.</p>
          <FileList
            files={status.conflicted}
            pathOf={pathOf}
            renderFile={(f, label, depth) => (
              <FileRow
                file={f}
                label={label}
                depth={depth}
                busy={busy}
                active={isActive(f, false)}
                actionLabel="해결됨으로 표시"
                extra={{ label: "머지 도구", onClick: () => props.onMergeTool(f.path) }}
                onOpen={() => props.onOpenFile(f, false)}
                onAction={() => props.onStage([f.path])}
              />
            )}
          />
        </section>
      )}

      <section className="file-section">
        <header>
          <span>Unstaged ({status.unstaged.length})</span>
          <button className="btn small" disabled={busy || status.unstaged.length === 0} onClick={props.onStageAll} title="⌘⇧S">
            모두 스테이징
          </button>
        </header>
        <FileList
          files={status.unstaged}
          pathOf={pathOf}
          empty={<li className="hint">변경 없음</li>}
          renderFile={(f, label, depth) => (
            <FileRow
              file={f}
              label={label}
              depth={depth}
              busy={busy}
              active={isActive(f, false)}
              actionLabel="Stage"
              onOpen={() => props.onOpenFile(f, false)}
              onAction={() => props.onStage([f.path])}
            />
          )}
        />
      </section>

      <section className="file-section">
        <header>
          <span>Staged ({status.staged.length})</span>
          <button className="btn small" disabled={busy || status.staged.length === 0} onClick={props.onUnstageAll} title="⌘⇧U">
            모두 언스테이징
          </button>
        </header>
        <FileList
          files={status.staged}
          pathOf={pathOf}
          empty={<li className="hint">스테이징된 파일 없음</li>}
          renderFile={(f, label, depth) => (
            <FileRow
              file={f}
              label={label}
              depth={depth}
              busy={busy}
              active={isActive(f, true)}
              actionLabel="Unstage"
              onOpen={() => props.onOpenFile(f, true)}
              onAction={() => props.onUnstage([f.path])}
            />
          )}
        />
      </section>

      <section className="commit-box">
        <div className="summary-row">
          <input
            className="input"
            placeholder="커밋 요약"
            value={summary}
            onChange={(e) => setSummary(e.target.value)}
            onKeyDown={onKeyDown}
            aria-label="커밋 요약"
          />
          <span className={`counter${summary.length > SUMMARY_SOFT_LIMIT ? " over" : ""}`}>
            {SUMMARY_SOFT_LIMIT - summary.length}
          </span>
        </div>
        <textarea
          className="input"
          placeholder="설명 (선택)"
          rows={4}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          onKeyDown={onKeyDown}
          aria-label="커밋 설명"
        />
        <button className="btn primary" disabled={!canCommit} onClick={() => void submit(false)} title="⌘Enter">
          {status.operation === "merge"
            ? "머지 커밋"
            : status.staged.length > 0
              ? `파일 ${status.staged.length}개 커밋`
              : "스테이징된 파일 없음"}
        </button>
        <p className="hint">
          ⌘Enter 커밋 · ⌘⇧Enter 전체 스테이징 후 커밋
          {prefs.pushAfterCommit && " · 커밋 후 자동 push"}
          {prefs.skipHooks && " · hook 건너뜀"}
        </p>
      </section>
    </div>
  );
});
