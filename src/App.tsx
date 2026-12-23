import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { listen } from "@tauri-apps/api/event";
import { api } from "./api";
import { PrefsProvider, stepZoom, usePrefs } from "./prefs";
import { profileKey } from "./profiles";
import { t } from "./i18n";
import { ContextMenuProvider } from "./components/ContextMenu";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { DialogProvider } from "./components/Dialogs";
import { TabBar, type TabInfo } from "./components/TabBar";
import { ProfileSwitcher } from "./components/ProfileSwitcher";
import { NewTab } from "./components/NewTab";
import { Preferences } from "./components/Preferences";
import { RepoView } from "./RepoView";
import { TooltipLayer } from "./components/Tooltip";
import { UpdateNotice } from "./components/UpdateNotice";
import { errorText } from "./errors";
import { isDialogOpen } from "./overlayGuard";
import { RecentSchema, TabsSchema } from "./schemas";

// Tabs and recent repositories belong to the active profile.
const TABS_KEY = profileKey("gitcrab.tabs");
const RECENT_KEY = profileKey("gitcrab.recent");
const MAX_CLOSED = 10;

const newId = () => Math.random().toString(36).slice(2, 10);

function loadRecent(): string[] {
  try {
    const saved = RecentSchema.safeParse(JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]"));
    return saved.success ? saved.data : [];
  } catch {
    return [];
  }
}

function loadTabs(remember: boolean): { tabs: TabInfo[]; activeId: string } {
  if (remember) {
    try {
      const saved = TabsSchema.safeParse(JSON.parse(localStorage.getItem(TABS_KEY) ?? "null"));
      if (saved.success && saved.data.tabs.length) return saved.data;
    } catch {
      /* fall through */
    }
  }
  const first = { id: newId(), repo: null };
  return { tabs: [first], activeId: first.id };
}

function Shell() {
  const { prefs, update } = usePrefs();
  const [state, setState] = useState(() => loadTabs(prefs.rememberTabs));
  const [closed, setClosed] = useState<TabInfo[]>([]);
  const [recent, setRecent] = useState<string[]>(loadRecent);
  const [prefsOpen, setPrefsOpen] = useState(false);
  const [prefsSection, setPrefsSection] = useState<"profile" | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const { tabs, activeId } = state;
  const active = tabs.find((t) => t.id === activeId) ?? tabs[0];
  // Tabs that have been shown at least once; only these mount their RepoView.
  const [visited, setVisited] = useState<Set<string>>(() => new Set([active.id]));
  useEffect(() => {
    setVisited((v) => (v.has(active.id) ? v : new Set(v).add(active.id)));
  }, [active.id]);

  useEffect(() => {
    if (prefs.rememberTabs) localStorage.setItem(TABS_KEY, JSON.stringify(state));
    else localStorage.removeItem(TABS_KEY);
  }, [state, prefs.rememberTabs]);

  const rememberRecent = (root: string) => {
    const next = [root, ...loadRecent().filter((r) => r !== root)].slice(0, 20);
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
    setRecent(next);
  };

  const forgetRecent = (root: string) => {
    const next = loadRecent().filter((r) => r !== root);
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
    setRecent(next);
  };

  /** Opens a repo in `tabId`, or focuses the tab that already has it. */
  const openRepo = useCallback(async (path: string, tabId?: string) => {
    try {
      const root = await api.openRepo(path);
      rememberRecent(root);
      setState((s) => {
        const existing = s.tabs.find((t) => t.repo === root);
        if (existing) return { ...s, activeId: existing.id };
        const target = tabId ?? s.activeId;
        const targetTab = s.tabs.find((t) => t.id === target);
        if (targetTab && !targetTab.repo) {
          return { tabs: s.tabs.map((t) => (t.id === target ? { ...t, repo: root } : t)), activeId: target };
        }
        const tab = { id: newId(), repo: root };
        return { tabs: [...s.tabs, tab], activeId: tab.id };
      });
    } catch (e) {
      setError(errorText(e));
    }
  }, []);

  const pickRepo = useCallback(async () => {
    const dir = await open({ directory: true, title: t("repo.openDialog.title") });
    if (typeof dir === "string") await openRepo(dir);
  }, [openRepo]);

  // `gitcrab <path>` / GITCRAB_REPO opens a tab on launch.
  useEffect(() => {
    api
      .initialRepo()
      .then((path) => {
        if (path) void openRepo(path);
      })
      .catch(() => {});
  }, [openRepo]);

  const newTab = useCallback(() => {
    const tab = { id: newId(), repo: null };
    setState((s) => ({ tabs: [...s.tabs, tab], activeId: tab.id }));
  }, []);

  const closeTabs = useCallback(
    (ids: string[]) => {
      const closing = tabs.filter((t) => ids.includes(t.id) && t.repo);
      setClosed((c) => [...c, ...closing].slice(-MAX_CLOSED));
      setState((s) => {
        const remaining = s.tabs.filter((t) => !ids.includes(t.id));
        if (remaining.length === 0) {
          const tab = { id: newId(), repo: null };
          return { tabs: [tab], activeId: tab.id };
        }
        if (!ids.includes(s.activeId)) return { ...s, tabs: remaining };
        // Focus the neighbour of the closed active tab.
        const idx = s.tabs.findIndex((t) => t.id === s.activeId);
        return { tabs: remaining, activeId: remaining[Math.min(idx, remaining.length - 1)].id };
      });
    },
    [tabs],
  );

  const reopen = useCallback(() => {
    const last = closed[closed.length - 1];
    if (!last) return;
    setClosed((c) => c.slice(0, -1));
    if (last.repo) void openRepo(last.repo, "__new__");
  }, [closed, openRepo]);

  const select = useCallback((id: string) => setState((s) => ({ ...s, activeId: id })), []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isDialogOpen()) return;
      const mod = e.metaKey || e.ctrlKey;
      const key = e.key.toLowerCase();
      if (mod && !e.shiftKey && key === "t") {
        e.preventDefault();
        newTab();
      } else if (mod && e.shiftKey && key === "t") {
        e.preventDefault();
        reopen();
      } else if (mod && !e.shiftKey && key === "w") {
        e.preventDefault();
        if (prefsOpen) setPrefsOpen(false);
        else closeTabs([activeId]);
      } else if (mod && key === "o") {
        e.preventDefault();
        void pickRepo();
      } else if (mod && key === ",") {
        e.preventDefault();
        setPrefsOpen((o) => !o);
      } else if (mod && /^[1-9]$/.test(e.key)) {
        e.preventDefault();
        const target = e.key === "9" ? tabs[tabs.length - 1] : tabs[Number(e.key) - 1];
        if (target) select(target.id);
      } else if (e.ctrlKey && e.key === "Tab") {
        e.preventDefault();
        const idx = tabs.findIndex((t) => t.id === activeId);
        const next = tabs[(idx + (e.shiftKey ? -1 : 1) + tabs.length) % tabs.length];
        select(next.id);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [tabs, activeId, newTab, reopen, closeTabs, pickRepo, select, prefsOpen]);

  // Edit > Undo/Redo (Cmd+Z / Cmd+Shift+Z): text undo while typing, git undo otherwise.
  useEffect(() => {
    const unlisten = listen<string>("menu", ({ payload }) => {
      if (payload.startsWith("zoom_")) {
        window.dispatchEvent(new CustomEvent("gitcrab:zoom", { detail: payload }));
        return;
      }
      if (payload !== "undo" && payload !== "redo") return;
      const el = document.activeElement;
      const typing = el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || (el instanceof HTMLElement && el.isContentEditable);
      if (typing) document.execCommand(payload);
      else if (!prefsOpen && !isDialogOpen()) window.dispatchEvent(new Event(`gitcrab:${payload}`));
    });
    return () => void unlisten.then((f) => f());
  }, [prefsOpen]);

  // Zoom: View menu accelerators arrive as events; keydown covers Cmd+Shift+= ("+") and non-menu platforms.
  const zoomRef = useRef(prefs.zoom);
  zoomRef.current = prefs.zoom;
  const lastZoom = useRef({ action: "", at: 0 });
  const zoom = useCallback(
    (action: string) => {
      // The menu accelerator and keydown can both see one keypress; count it once.
      const now = performance.now();
      if (lastZoom.current.action === action && now - lastZoom.current.at < 80) return;
      lastZoom.current = { action, at: now };
      const z = zoomRef.current;
      const next = action === "zoom_in" ? stepZoom(z, 1) : action === "zoom_out" ? stepZoom(z, -1) : 1;
      if (next !== z) update({ zoom: next });
    },
    [update],
  );
  useEffect(() => {
    const onMenu = (e: Event) => zoom((e as CustomEvent<string>).detail);
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
      const action = e.key === "+" || e.key === "=" ? "zoom_in" : e.key === "-" || e.key === "_" ? "zoom_out" : e.key === "0" ? "zoom_reset" : null;
      if (!action) return;
      e.preventDefault();
      zoom(action);
    };
    window.addEventListener("gitcrab:zoom", onMenu);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("gitcrab:zoom", onMenu);
      window.removeEventListener("keydown", onKey);
    };
  }, [zoom]);

  const openRepos = useMemo(() => new Set(tabs.map((t) => t.repo).filter((r): r is string => !!r)), [tabs]);

  return (
    <div className="app">
      <TabBar
        tabs={tabs}
        activeId={active.id}
        canReopen={closed.length > 0}
        onSelect={select}
        onClose={(id) => closeTabs([id])}
        onCloseOthers={(id) => closeTabs(tabs.filter((t) => t.id !== id).map((t) => t.id))}
        onCloseRight={(id) => closeTabs(tabs.slice(tabs.findIndex((t) => t.id === id) + 1).map((t) => t.id))}
        onNew={newTab}
        onReopen={reopen}
        onPrefs={() => setPrefsOpen((o) => !o)}
        zoom={prefs.zoom}
        onZoomReset={() => update({ zoom: 1 })}
        profile={
          <ProfileSwitcher
            repo={active.repo}
            onManage={() => {
              setPrefsSection("profile");
              setPrefsOpen(true);
            }}
            onError={setError}
          />
        }
      />
      <div className="tab-pages">
        {tabs.map((tab) => (
          // Repo tabs stay mounted so switching keeps selection, scroll and diff state.
          <div key={tab.id} className="tab-page" hidden={tab.id !== active.id}>
            {tab.repo ? (
              // Mount lazily: a repo tab loads on first show, then stays mounted.
              tab.id === active.id || visited.has(tab.id) ? (
                <ErrorBoundary title="common.crash.title.tab" action="common.crash.action.reloadTab">
                  <RepoView
                    repo={tab.repo}
                    active={tab.id === active.id && !prefsOpen}
                    onUnavailable={(err) => {
                      setError(t("repo.tab.error.unavailable", { repo: tab.repo ?? "", reason: err }));
                      setState((s) => ({ ...s, tabs: s.tabs.map((x) => (x.id === tab.id ? { ...x, repo: null } : x)) }));
                    }}
                  />
                </ErrorBoundary>
              ) : null
            ) : (
              <NewTab recent={recent} openRepos={openRepos} onPick={() => void pickRepo()} onOpen={(r) => void openRepo(r, tab.id)} onRemove={forgetRecent} />
            )}
          </div>
        ))}
        {prefsOpen && <Preferences activeRepo={active.repo} initialSection={prefsSection} onClose={() => (setPrefsOpen(false), setPrefsSection(undefined))} onError={setError} />}
      </div>
      <UpdateNotice />
      {error && (
        <div className="toasts">
          <div className="toast error" role="alert">
            <pre>{error}</pre>
            <button className="btn ghost small" onClick={() => setError(null)}>
              ✕
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export default function App() {
  return (
    // Outside the providers, so an error in one of them is caught too.
    <ErrorBoundary title="common.crash.title.window" action="common.crash.action.reloadWindow" onAction={() => window.location.reload()} fullWindow>
      <PrefsProvider>
        <DialogProvider>
          <ContextMenuProvider>
            <Shell />
            <TooltipLayer />
          </ContextMenuProvider>
        </DialogProvider>
      </PrefsProvider>
    </ErrorBoundary>
  );
}
