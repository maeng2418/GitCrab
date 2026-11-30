import type { PullMode } from "../types";
import type { ReactNode } from "react";
import { useContextMenu } from "./ContextMenu";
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

export const PULL_LABEL: Record<PullChoice, string> = {
  fetch: "Fetch All",
  merge: "Pull (가능하면 fast-forward)",
  ffOnly: "Pull (fast-forward만)",
  rebase: "Pull (rebase)",
};

interface Props {
  repoName: string;
  repoPath: string;
  branch: string | null;
  detached: boolean;
  busy: string | null;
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
      <button className={`tool-btn${p.leftOpen ? " on" : ""}`} aria-pressed={p.leftOpen} onClick={p.onToggleLeft} title="좌측 패널 (⌘J)" aria-label="좌측 패널 토글">
        <span className="tool-icon">
          <PanelIcon size={16} />
        </span>
      </button>
      <div className="repo-crumb" title={p.repoPath}>
        <span className="crumb-label">저장소</span>
        <span className="crumb-value">{p.repoName}</span>
      </div>
      <span className="crumb-sep">›</span>
      <div className="repo-crumb">
        <span className="crumb-label">브랜치</span>
        <span className={`crumb-value mono${p.branch ? "" : " warn"}`}>{p.branch ?? "HEAD 분리됨"}</span>
      </div>
      <span className="spacer" />
      <ToolButton
        icon={<UndoIcon size={16} />}
        label="Undo"
        title={p.undoLabel ? `실행 취소: ${p.undoLabel} (⌘Z)` : "실행 취소할 작업 없음"}
        disabled={busy || !p.undoLabel}
        showLabel={p.showLabels}
        onClick={p.onUndo}
      />
      <ToolButton
        icon={<RedoIcon size={16} />}
        label="Redo"
        title={p.redoLabel ? `다시 실행: ${p.redoLabel} (⌘⇧Z)` : "다시 실행할 작업 없음"}
        disabled={busy || !p.redoLabel}
        showLabel={p.showLabels}
        onClick={p.onRedo}
      />
      <span className="tool-divider" />
      <div className="split-btn">
        <ToolButton
          icon={<PullIcon size={16} />}
          label="Pull"
          title={`${PULL_LABEL[p.defaultPull]} (⌘L: Fetch)`}
          disabled={pullDisabled}
          showLabel={p.showLabels}
          onClick={() => p.onPull(p.defaultPull, false)}
        />
        <button
          className="tool-caret"
          disabled={busy}
          aria-label="Pull 옵션"
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            openMenu(
              { clientX: r.left, clientY: r.bottom + 2 },
              (Object.keys(PULL_LABEL) as PullChoice[]).map((choice) => ({
                label: `${choice === p.defaultPull ? "✓ " : "   "}${PULL_LABEL[choice]}`,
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
      <ToolButton icon={<BranchIcon size={16} />} label="Branch" title="브랜치 만들기 (⌘B)" disabled={busy} showLabel={p.showLabels} onClick={p.onBranch} />
      <ToolButton icon={<StashIcon size={16} />} label="Stash" disabled={busy} showLabel={p.showLabels} onClick={p.onStash} />
      <ToolButton icon={<PopIcon size={16} />} label="Pop" title="최근 stash pop" disabled={busy || p.stashCount === 0} showLabel={p.showLabels} onClick={p.onPop} />
      <span className="tool-divider" />
      <ToolButton icon={<TerminalIcon size={16} />} label="터미널" showLabel={p.showLabels} onClick={p.onTerminal} />
      <ToolButton icon={<EditorIcon size={16} />} label="에디터" showLabel={p.showLabels} onClick={p.onEditor} />
      <ToolButton icon={<FolderIcon size={16} />} label="폴더" showLabel={p.showLabels} onClick={p.onFolder} />
      <ToolButton icon={<SearchIcon size={16} />} label="검색" title="커밋 검색 (⌘F)" showLabel={p.showLabels} onClick={p.onSearch} />
      <span className="tool-divider" />
      {p.busy ? (
        <span className="busy-label" role="status">
          <span className="spinner" aria-hidden />
          {p.busy}…
        </span>
      ) : (
        <ToolButton icon={<RefreshIcon size={16} />} label="새로고침" showLabel={p.showLabels} onClick={p.onRefresh} />
      )}
    </header>
  );
}
