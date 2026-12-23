import { memo, useEffect } from "react";
import { clsx } from "clsx";
import { countRender } from "../renderCount";
import { usePrefs } from "../prefs";
import type { FileChange, Status } from "../types";
import { FileLabel, FileList, FileListToolbar } from "./FileList";
import { FileStatusIcon } from "./DiffStats";
import { TrashIcon } from "./icons";
import { t } from "../i18n";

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
  onContextMenu,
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
  onContextMenu: (e: React.MouseEvent) => void;
  extra?: { label: string; onClick: () => void };
}) {
  const { dir, name } = label;
  return (
    <li
      className={clsx("file-row", active && "active")}
      style={depth ? { paddingLeft: 10 + depth * 14 } : undefined}
      onClick={onOpen}
      onContextMenu={onContextMenu}
      title={file.path}
    >
      <FileStatusIcon status={file.status} />
      <FileLabel dir={dir} name={name} />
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
  /** Right-click menu of one changed file. */
  onFileMenu: (e: React.MouseEvent, file: FileChange, staged: boolean) => void;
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

type FileSectionsProps = Pick<Props, "status" | "busy" | "activePath" | "onOpenFile" | "onStage" | "onUnstage" | "onStageAll" | "onUnstageAll" | "onMergeTool" | "onFileMenu">;

/** The conflicted, unstaged and staged lists. Apart from the commit box, so that typing a message
 * does not render every file row again; the callbacks must be stable for that. */
const FileSections = memo(function FileSections(props: FileSectionsProps) {
  countRender("FileSections");
  const { status, busy, activePath } = props;
  const isActive = (f: FileChange, staged: boolean) => activePath?.path === f.path && activePath.staged === staged;
  // Row button texts: translated once per render, not per file row.
  const markResolved = t("commit.staging.action.markResolved");
  const mergeTool = t("commit.staging.action.mergeTool");

  return (
    <>
      {status.conflicted.length > 0 && (
        <section className="file-section conflicted">
          <header>
            <span>{t("commit.staging.title.conflicts", { n: status.conflicted.length })}</span>
          </header>
          <p className="hint">{t("commit.staging.help.conflicts")}</p>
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
                actionLabel={markResolved}
                extra={{ label: mergeTool, onClick: () => props.onMergeTool(f.path) }}
                onOpen={() => props.onOpenFile(f, false)}
                onAction={() => props.onStage([f.path])}
                onContextMenu={(e) => props.onFileMenu(e, f, false)}
              />
            )}
          />
        </section>
      )}

      <section className="file-section">
        <header>
          <span>{t("commit.staging.title.unstaged", { n: status.unstaged.length })}</span>
          <button className="btn small" disabled={busy || status.unstaged.length === 0} onClick={props.onStageAll} title="⌘⇧S">
            {t("commit.staging.action.stageAll")}
          </button>
        </header>
        <FileList
          files={status.unstaged}
          pathOf={pathOf}
          empty={<li className="hint">{t("commit.staging.empty.unstaged")}</li>}
          renderFile={(f, label, depth) => (
            <FileRow
              file={f}
              label={label}
              depth={depth}
              busy={busy}
              active={isActive(f, false)}
              actionLabel={t("commit.staging.action.stage")}
              onOpen={() => props.onOpenFile(f, false)}
              onAction={() => props.onStage([f.path])}
              onContextMenu={(e) => props.onFileMenu(e, f, false)}
            />
          )}
        />
      </section>

      <section className="file-section">
        <header>
          <span>{t("commit.staging.title.staged", { n: status.staged.length })}</span>
          <button className="btn small" disabled={busy || status.staged.length === 0} onClick={props.onUnstageAll} title="⌘⇧U">
            {t("commit.staging.action.unstageAll")}
          </button>
        </header>
        <FileList
          files={status.staged}
          pathOf={pathOf}
          empty={<li className="hint">{t("commit.staging.empty.staged")}</li>}
          renderFile={(f, label, depth) => (
            <FileRow
              file={f}
              label={label}
              depth={depth}
              busy={busy}
              active={isActive(f, true)}
              actionLabel={t("commit.staging.action.unstage")}
              onOpen={() => props.onOpenFile(f, true)}
              onAction={() => props.onUnstage([f.path])}
              onContextMenu={(e) => props.onFileMenu(e, f, true)}
            />
          )}
        />
      </section>
    </>
  );
});

export const StagingPanel = memo(function StagingPanel(props: Props) {
  countRender("StagingPanel");
  const { status, branch, busy, activePath } = props;
  const { prefs } = usePrefs();
  const { summary: tplSummary, description: tplDescription } = templateDraft(prefs);
  const { summary, description } = props.draft;
  const setSummary = (v: string | ((s: string) => string)) => props.onDraft((d) => ({ ...d, summary: typeof v === "function" ? v(d.summary) : v }));
  const setDescription = (v: string | ((s: string) => string)) => props.onDraft((d) => ({ ...d, description: typeof v === "function" ? v(d.description) : v }));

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

  return (
    <div className="panel staging">
      <div className="panel-title">
        <button
          className="btn small icon-only discard-all"
          aria-label={t("commit.staging.aria.discardAll")}
          title={t("commit.staging.tooltip.discardAll")}
          disabled={busy || changeCount === 0 || !!status.operation}
          onClick={props.onDiscardAll}
        >
          <TrashIcon size={14} />
        </button>
        <span className="staging-count">{t("commit.staging.status.changed", { n: changeCount })}</span>
        {branch && (
          <span className="branch-pill" title={branch}>
            ⎇ {branch}
          </span>
        )}
      </div>
      <FileListToolbar />

      <FileSections
        status={status}
        busy={busy}
        activePath={activePath}
        onOpenFile={props.onOpenFile}
        onStage={props.onStage}
        onUnstage={props.onUnstage}
        onStageAll={props.onStageAll}
        onUnstageAll={props.onUnstageAll}
        onMergeTool={props.onMergeTool}
        onFileMenu={props.onFileMenu}
      />

      <section className="commit-box">
        <div className="summary-row">
          <input
            className="input"
            placeholder={t("commit.box.placeholder.summary")}
            value={summary}
            onChange={(e) => setSummary(e.target.value)}
            onKeyDown={onKeyDown}
            aria-label={t("commit.box.aria.summary")}
          />
          <span className={clsx("counter", summary.length > SUMMARY_SOFT_LIMIT && "over")}>{SUMMARY_SOFT_LIMIT - summary.length}</span>
        </div>
        <textarea
          className="input"
          placeholder={t("commit.box.placeholder.description")}
          rows={4}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          onKeyDown={onKeyDown}
          aria-label={t("commit.box.aria.description")}
        />
        <button className="btn primary" disabled={!canCommit} onClick={() => void submit(false)} title="⌘Enter">
          {status.operation === "merge"
            ? t("commit.box.action.mergeCommit")
            : status.staged.length > 0
              ? t("commit.box.action.commitFiles", { n: status.staged.length })
              : t("commit.box.status.nothingStaged")}
        </button>
        <p className="hint">
          {t("commit.box.help.shortcuts")}
          {prefs.pushAfterCommit && ` · ${t("commit.box.help.autoPush")}`}
          {prefs.skipHooks && ` · ${t("commit.box.help.skipHooks")}`}
        </p>
      </section>
    </div>
  );
});
