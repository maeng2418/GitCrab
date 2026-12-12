import { useEffect, useState, type ReactNode } from "react";
import { clsx } from "clsx";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useContextMenu } from "./ContextMenu";
import { t } from "../i18n";
import { CloseIcon, GearIcon, PlusIcon, RepoIcon, ZoomIcon } from "./icons";

export interface TabInfo {
  id: string;
  repo: string | null;
}

export const tabTitle = (tab: TabInfo) => (tab.repo ? tab.repo.split("/").pop() || tab.repo : t("repo.tab.label.new"));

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
    <div className="tab-bar" role="tablist" data-tauri-drag-region style={IS_MAC && !fullscreen ? { paddingLeft: TRAFFIC_LIGHTS_WIDTH / p.zoom } : undefined}>
      <div className="tabs" data-tauri-drag-region>
        {p.tabs.map((tab, i) => (
          <div
            key={tab.id}
            role="tab"
            aria-selected={tab.id === p.activeId}
            className={clsx("tab", tab.id === p.activeId && "active")}
            title={tab.repo ?? t("repo.tab.label.new")}
            onMouseDown={(e) => {
              if (e.button === 1) {
                e.preventDefault();
                p.onClose(tab.id);
              }
            }}
            onClick={() => p.onSelect(tab.id)}
            onContextMenu={(e) =>
              openMenu(e, [
                { label: t("repo.tab.action.close"), hint: "⌘W", onClick: () => p.onClose(tab.id) },
                { label: t("repo.tab.action.closeOthers"), disabled: p.tabs.length < 2, onClick: () => p.onCloseOthers(tab.id) },
                { label: t("repo.tab.action.closeRight"), disabled: i === p.tabs.length - 1, onClick: () => p.onCloseRight(tab.id) },
                "separator",
                { label: t("repo.tab.action.reopen"), hint: "⌘⇧T", disabled: !p.canReopen, onClick: p.onReopen },
              ])
            }
          >
            <span className="tab-icon">{tab.repo ? <RepoIcon /> : <PlusIcon />}</span>
            <span className="tab-title">{tabTitle(tab)}</span>
            {i < 9 && <span className="tab-key">⌘{i + 1}</span>}
            <button
              className="tab-close"
              aria-label={t("repo.tab.action.close")}
              onClick={(e) => {
                e.stopPropagation();
                p.onClose(tab.id);
              }}
            >
              <CloseIcon size={10} />
            </button>
          </div>
        ))}
        <button className="tab-new" onClick={p.onNew} title={t("repo.tab.tooltip.new")} aria-label={t("repo.tab.aria.new")}>
          <PlusIcon size={14} />
        </button>
      </div>
      {Math.abs(p.zoom - 1) > 0.001 && (
        <button className="tab-zoom" onClick={p.onZoomReset} title={t("repo.tabBar.tooltip.zoom")}>
          <ZoomIcon size={13} />
          {Math.round(p.zoom * 100)}%
        </button>
      )}
      {p.profile}
      <button className="tab-prefs" onClick={p.onPrefs} title={t("repo.tabBar.tooltip.prefs")} aria-label={t("repo.tabBar.aria.prefs")}>
        <GearIcon size={15} />
      </button>
    </div>
  );
}
