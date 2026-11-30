import { useEffect, useState, type ReactNode } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useContextMenu } from "./ContextMenu";
import { CloseIcon, GearIcon, PlusIcon, RepoIcon, ZoomIcon } from "./icons";

export interface TabInfo {
  id: string;
  repo: string | null;
}

export const tabTitle = (t: TabInfo) => (t.repo ? t.repo.split("/").pop() || t.repo : "새 탭");

interface Props {
  tabs: TabInfo[];
  activeId: string;
  canReopen: boolean;
  onSelect: (id: string) => void;
  onClose: (id: string) => void;
  onCloseOthers: (id: string) => void;
  onCloseRight: (id: string) => void;
  onNew: () => void;
  onReopen: () => void;
  onPrefs: () => void;
  zoom: number;
  onZoomReset: () => void;
  /** Profile switcher, rendered before the settings button. */
  profile: ReactNode;
}

/** macOS draws the window buttons over the tab bar (titleBarStyle: Overlay). */
const IS_MAC = /Mac/.test(navigator.platform);
const TRAFFIC_LIGHTS_WIDTH = 80;

export function TabBar(p: Props) {
  const openMenu = useContextMenu();
  // In fullscreen the window buttons hide, so the inset goes away.
  const [fullscreen, setFullscreen] = useState(false);
  useEffect(() => {
    if (!IS_MAC) return;
    const check = () =>
      getCurrentWindow()
        .isFullscreen()
        .then(setFullscreen)
        .catch(() => {});
    check();
    window.addEventListener("resize", check);
    return () => window.removeEventListener("resize", check);
  }, []);
  return (
    // The bar doubles as the window title bar: empty areas drag the window.
    // Window buttons do not scale with the web view zoom, so the inset is divided by it.
    <div
      className="tab-bar"
      role="tablist"
      data-tauri-drag-region
      style={IS_MAC && !fullscreen ? { paddingLeft: TRAFFIC_LIGHTS_WIDTH / p.zoom } : undefined}
    >
      <div className="tabs" data-tauri-drag-region>
        {p.tabs.map((t, i) => (
          <div
            key={t.id}
            role="tab"
            aria-selected={t.id === p.activeId}
            className={`tab${t.id === p.activeId ? " active" : ""}`}
            title={t.repo ?? "새 탭"}
            onMouseDown={(e) => {
              if (e.button === 1) {
                e.preventDefault();
                p.onClose(t.id);
              }
            }}
            onClick={() => p.onSelect(t.id)}
            onContextMenu={(e) =>
              openMenu(e, [
                { label: "탭 닫기", hint: "⌘W", onClick: () => p.onClose(t.id) },
                { label: "다른 탭 닫기", disabled: p.tabs.length < 2, onClick: () => p.onCloseOthers(t.id) },
                { label: "오른쪽 탭 닫기", disabled: i === p.tabs.length - 1, onClick: () => p.onCloseRight(t.id) },
                "separator",
                { label: "닫은 탭 다시 열기", hint: "⌘⇧T", disabled: !p.canReopen, onClick: p.onReopen },
              ])
            }
          >
            <span className="tab-icon">{t.repo ? <RepoIcon /> : <PlusIcon />}</span>
            <span className="tab-title">{tabTitle(t)}</span>
            {i < 9 && <span className="tab-key">⌘{i + 1}</span>}
            <button
              className="tab-close"
              aria-label="탭 닫기"
              onClick={(e) => {
                e.stopPropagation();
                p.onClose(t.id);
              }}
            >
              <CloseIcon size={10} />
            </button>
          </div>
        ))}
        <button className="tab-new" onClick={p.onNew} title="새 탭 (⌘T)" aria-label="새 탭">
          <PlusIcon size={14} />
        </button>
      </div>
      {Math.abs(p.zoom - 1) > 0.001 && (
        <button className="tab-zoom" onClick={p.onZoomReset} title="클릭: 실제 크기 (⌘0)\n⌘+ 확대 · ⌘- 축소">
          <ZoomIcon size={13} />
          {Math.round(p.zoom * 100)}%
        </button>
      )}
      {p.profile}
      <button className="tab-prefs" onClick={p.onPrefs} title="환경설정 (⌘,)" aria-label="환경설정">
        <GearIcon size={15} />
      </button>
    </div>
  );
}
