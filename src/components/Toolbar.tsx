import type { PullMode } from "../types";
import type { ReactNode } from "react";
import { clsx } from "clsx";
import { useContextMenu } from "./ContextMenu";
import { t, type Key } from "../i18n";
import {
  BranchIcon,
  ChevronDown,
  EditorIcon,
  FolderIcon,
  PanelIcon,
  PopIcon,
  PullIcon,
  PushIcon,
  RedoIcon,
  RefreshIcon,
  SearchIcon,
  StashIcon,
  TerminalIcon,
  UndoIcon,
} from "./icons";

export type PullChoice = PullMode | "fetch";

/** Translation keys: show with `t(PULL_LABEL[choice])`. */
export const PULL_LABEL: Record<PullChoice, Key> = {
  fetch: "repo.pullMode.option.fetch",
  merge: "repo.pullMode.option.merge",
  ffOnly: "repo.pullMode.option.ffOnly",
  rebase: "repo.pullMode.option.rebase",
};

interface Props {
  repoName: string;
  repoPath: string;
  branch: string | null;
  detached: boolean;
  busy: string | null;
  /** Whether the running action can be cancelled, and whether that was already asked for. */
  cancel: "offered" | "requested" | null;
  onCancel: () => void;
  showLabels: boolean;
  defaultPull: PullChoice;
  stashCount: number;
  leftOpen: boolean;
  onToggleLeft: () => void;
  undoLabel: string | null;
  redoLabel: string | null;
  onUndo: () => void;
  onRedo: () => void;
  onPull: (choice: PullChoice, makeDefault: boolean) => void;
  onPush: () => void;
  onBranch: () => void;
  onStash: () => void;
  onPop: () => void;
  onTerminal: () => void;
  onEditor: () => void;
  onFolder: () => void;
  onRefresh: () => void;
  onSearch: () => void;
}

function ToolButton(p: { icon: ReactNode; label: string; title?: string; disabled?: boolean; showLabel: boolean; onClick: () => void }) {
  return (
    <button className="tool-btn" disabled={p.disabled} onClick={p.onClick} title={p.title ?? p.label} aria-label={p.label}>
      <span className="tool-icon" aria-hidden>
        {p.icon}
      </span>
      {p.showLabel && <span className="tool-label">{p.label}</span>}
    </button>
  );
}

export function Toolbar(p: Props) {
  const openMenu = useContextMenu();
  const busy = !!p.busy;
  const pullDisabled = busy || (p.detached && p.defaultPull !== "fetch");

  return (
    <header className="toolbar">
      <button
        className={clsx("tool-btn", p.leftOpen && "on")}
        aria-pressed={p.leftOpen}
        onClick={p.onToggleLeft}
        title={t("repo.toolbar.tooltip.leftPanel")}
        aria-label={t("repo.toolbar.aria.leftPanel")}
      >
        <span className="tool-icon">
          <PanelIcon size={16} />
        </span>
      </button>
      <div className="repo-crumb" title={p.repoPath}>
        <span className="crumb-label">{t("repo.toolbar.label.repository")}</span>
        <span className="crumb-value">{p.repoName}</span>
      </div>
      <span className="crumb-sep">›</span>
      <div className="repo-crumb">
        <span className="crumb-label">{t("repo.toolbar.label.branch")}</span>
        <span className={clsx("crumb-value mono", !p.branch && "warn")}>{p.branch ?? t("repo.toolbar.status.detached")}</span>
      </div>
      <span className="spacer" />
      <ToolButton
        icon={<UndoIcon size={16} />}
        label={t("repo.toolbar.action.undo")}
        title={p.undoLabel ? t("repo.toolbar.tooltip.undo", { action: p.undoLabel }) : t("repo.toolbar.tooltip.undoNone")}
        disabled={busy || !p.undoLabel}
        showLabel={p.showLabels}
        onClick={p.onUndo}
      />
      <ToolButton
        icon={<RedoIcon size={16} />}
        label={t("repo.toolbar.action.redo")}
        title={p.redoLabel ? t("repo.toolbar.tooltip.redo", { action: p.redoLabel }) : t("repo.toolbar.tooltip.redoNone")}
        disabled={busy || !p.redoLabel}
        showLabel={p.showLabels}
        onClick={p.onRedo}
      />
      <span className="tool-divider" />
      <div className="split-btn">
        <ToolButton
          icon={<PullIcon size={16} />}
          label="Pull"
          title={t("repo.toolbar.tooltip.pull", { mode: t(PULL_LABEL[p.defaultPull]) })}
          disabled={pullDisabled}
          showLabel={p.showLabels}
          onClick={() => p.onPull(p.defaultPull, false)}
        />
        <button
          className="tool-caret"
          disabled={busy}
          aria-label={t("repo.toolbar.aria.pullOptions")}
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            openMenu(
              { clientX: r.left, clientY: r.bottom + 2 },
              (Object.keys(PULL_LABEL) as PullChoice[]).map((choice) => ({
                label: `${choice === p.defaultPull ? "✓ " : "   "}${t(PULL_LABEL[choice])}`,
                disabled: p.detached && choice !== "fetch",
                onClick: () => p.onPull(choice, true),
              })),
            );
          }}
        >
          <ChevronDown size={10} />
        </button>
      </div>
      <ToolButton icon={<PushIcon size={16} />} label="Push" disabled={busy || !p.branch} showLabel={p.showLabels} onClick={p.onPush} />
      <ToolButton
        icon={<BranchIcon size={16} />}
        label={t("repo.toolbar.action.branch")}
        title={t("repo.toolbar.tooltip.branch")}
        disabled={busy}
        showLabel={p.showLabels}
        onClick={p.onBranch}
      />
      <ToolButton icon={<StashIcon size={16} />} label="Stash" disabled={busy} showLabel={p.showLabels} onClick={p.onStash} />
      <ToolButton icon={<PopIcon size={16} />} label="Pop" title={t("repo.toolbar.tooltip.pop")} disabled={busy || p.stashCount === 0} showLabel={p.showLabels} onClick={p.onPop} />
      <span className="tool-divider" />
      <ToolButton icon={<TerminalIcon size={16} />} label={t("repo.toolbar.action.terminal")} showLabel={p.showLabels} onClick={p.onTerminal} />
      <ToolButton icon={<EditorIcon size={16} />} label={t("repo.toolbar.action.editor")} showLabel={p.showLabels} onClick={p.onEditor} />
      <ToolButton icon={<FolderIcon size={16} />} label={t("repo.toolbar.action.folder")} showLabel={p.showLabels} onClick={p.onFolder} />
      <ToolButton icon={<SearchIcon size={16} />} label={t("repo.toolbar.action.search")} title={t("repo.toolbar.tooltip.search")} showLabel={p.showLabels} onClick={p.onSearch} />
      <span className="tool-divider" />
      {p.busy ? (
        <span className="busy-label" role="status">
          <span className="spinner" aria-hidden />
          {p.busy}…
          {p.cancel && (
            <button className="btn small" disabled={p.cancel === "requested"} onClick={p.onCancel}>
              {t("common.ui.action.cancel")}
            </button>
          )}
        </span>
      ) : (
        <ToolButton icon={<RefreshIcon size={16} />} label={t("common.ui.action.refresh")} showLabel={p.showLabels} onClick={p.onRefresh} />
      )}
    </header>
  );
}
