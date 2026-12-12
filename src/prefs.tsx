import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { appAuthor, FLUSH_EVENT, IDENTITY_EVENT, profileKey, useProfiles, writeGlobalSshKey } from "./profiles";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { api } from "./api";
import { debounced } from "./debounce";
import type { PullMode } from "./types";
import { resolveLanguage, setLanguage, type LangPref } from "./i18n";

/** Preferences of the active profile, kept in localStorage. Git-level settings live in git config instead. */
export interface Prefs {
  // General
  autoFetchMinutes: number;
  autoPrune: boolean;
  graphCommitLimit: number;
  /** Load older commits automatically when the graph is scrolled to its end. */
  graphLazyLoad: boolean;
  rememberTabs: boolean;
  /** Look for a new release on launch and every few hours. */
  autoUpdateCheck: boolean;
  defaultPull: PullMode | "fetch";
  // SSH
  useSshAgent: boolean;
  sshPrivateKey: string;
  /** Set once the "a chosen key turns the agent off" fix-up has run for this profile. */
  sshKeyChoiceApplied: boolean;
  /** Private keys that belong to this profile; Preferences > SSH lists only these. */
  sshKeys: string[];
  // UI
  /** Display language; "system" follows the OS. Changing it reloads the window. */
  language: LangPref;
  theme: "dark" | "light" | "system";
  /** Whole-window zoom factor (Cmd +/- / 0). */
  zoom: number;
  showToolbarLabels: boolean;
  relativeDates: boolean;
  /** Author initials inside graph nodes. */
  graphAvatars: boolean;
  /** Fade commits whose author is not the configured user. */
  dimOthers: boolean;
  columns: { refs: boolean; graph: boolean; message: boolean; author: boolean; date: boolean; sha: boolean };
  fileListMode: "path" | "tree";
  fileSort: "asc" | "desc";
  /** Commit panel lists every file in the commit's tree, not only changes. */
  viewAllFiles: boolean;
  /** Pixel widths of resizable panels and graph columns. graph 0 = fit the lanes. */
  layout: {
    left: number;
    side: number;
    refs: number;
    graph: number;
    author: number;
    date: number;
    sha: number;
    messageBox: number;
    /** GitHub screens: list column and detail sidebar. */ ghList: number;
    ghSide: number;
    /** Height of the left panel's GitHub zone. */ ghNav: number;
  };
  /** GitHub screens: whether the list column and the detail sidebar are shown. */
  ghPanels: { list: boolean; side: boolean };
  /** Pull request merge box: unfolded to show every check, or one line. */
  ghMergeOpen: boolean;
  /** Left-panel GitHub sections the user folded away. */
  ghNavCollapsed: { pulls: boolean; issues: boolean; actions: boolean };
  // Commit
  commitTemplate: string;
  useCommitTemplate: boolean;
  pushAfterCommit: boolean;
  skipHooks: boolean;
  stripComments: boolean;
  // Editor (diff view)
  diffFontSize: number;
  tabSize: number;
  wordWrap: boolean;
  showLineNumbers: boolean;
  // External tools
  editorCommand: string;
  terminalApp: string;
  /** git difftool / mergetool names; empty = git config default. */
  diffTool: string;
  mergeTool: string;
}

export const DEFAULT_PREFS: Prefs = {
  autoFetchMinutes: 1,
  autoPrune: true,
  graphCommitLimit: 2000,
  graphLazyLoad: true,
  rememberTabs: true,
  autoUpdateCheck: true,
  defaultPull: "merge",
  useSshAgent: true,
  sshPrivateKey: "",
  sshKeyChoiceApplied: false,
  sshKeys: [],
  language: "system",
  theme: "dark",
  zoom: 1,
  showToolbarLabels: true,
  relativeDates: true,
  graphAvatars: true,
  dimOthers: false,
  columns: { refs: true, graph: true, message: true, author: true, date: true, sha: true },
  fileListMode: "path",
  fileSort: "asc",
  viewAllFiles: false,
  layout: { left: 250, side: 380, refs: 170, graph: 0, author: 150, date: 110, sha: 72, messageBox: 220, ghList: 400, ghSide: 236, ghNav: 320 },
  ghPanels: { list: true, side: true },
  ghMergeOpen: false,
  ghNavCollapsed: { pulls: false, issues: true, actions: true },
  commitTemplate: "",
  useCommitTemplate: false,
  pushAfterCommit: false,
  skipHooks: false,
  stripComments: true,
  diffFontSize: 12,
  tabSize: 4,
  wordWrap: true,
  showLineNumbers: true,
  editorCommand: "code",
  terminalApp: "Terminal",
  diffTool: "",
  mergeTool: "",
};

const KEY = profileKey("gitcrab.prefs");

const persist = debounced((p: Prefs) => {
  try {
    localStorage.setItem(KEY, JSON.stringify(p));
  } catch {
    // Storage full or unavailable: preferences stay in memory for this session.
  }
}, 300);

/** Browser-like zoom steps. */
export const ZOOM_LEVELS = [0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2];

export function stepZoom(current: number, dir: 1 | -1): number {
  if (dir > 0) return ZOOM_LEVELS.find((z) => z > current + 0.001) ?? ZOOM_LEVELS[ZOOM_LEVELS.length - 1];
  return [...ZOOM_LEVELS].reverse().find((z) => z < current - 0.001) ?? ZOOM_LEVELS[0];
}

function load(): Prefs {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    const prefs: Prefs = {
      ...DEFAULT_PREFS,
      ...saved,
      columns: { ...DEFAULT_PREFS.columns, ...saved.columns },
      layout: { ...DEFAULT_PREFS.layout, ...saved.layout },
      ghNavCollapsed: { ...DEFAULT_PREFS.ghNavCollapsed, ...saved.ghNavCollapsed },
      ghPanels: { ...DEFAULT_PREFS.ghPanels, ...saved.ghPanels },
    };
    // Earlier versions left "use SSH agent" on after a key was chosen, which silently ignored the
    // key. Once per profile: a chosen key means "use this key".
    if (!prefs.sshKeyChoiceApplied) {
      prefs.sshKeyChoiceApplied = true;
      if (prefs.sshPrivateKey.trim()) prefs.useSshAgent = false;
    }
    return prefs;
  } catch {
    return DEFAULT_PREFS;
  }
}

interface PrefsContextValue {
  prefs: Prefs;
  update: (patch: Partial<Prefs>) => void;
}

const PrefsContext = createContext<PrefsContextValue | null>(null);

/** The language must be known before the first render, and by code outside React. */
const applyLanguage = (prefs: Prefs) => {
  const lang = resolveLanguage(prefs.language);
  setLanguage(lang);
  // The Rust side words its own messages and the native menu.
  api.setLanguage(lang).catch(() => {});
};

const initial = load();
// Only in the app's window: unit tests import this module too, and they stay in the source language.
if (typeof window !== "undefined") applyLanguage(initial);

export function PrefsProvider({ children }: { children: ReactNode }) {
  const [prefs, setPrefs] = useState<Prefs>(initial);

  const update = useCallback((patch: Partial<Prefs>) => {
    setPrefs((p) => ({ ...p, ...patch }));
  }, []);

  // Writes are debounced so a drag does not serialise the whole object on every frame.
  useEffect(() => {
    persist(prefs);
  }, [prefs]);

  // Do not lose the last change when the window closes inside the debounce period.
  useEffect(() => {
    const flush = () => persist.flush();
    // Some WebViews fire neither pagehide nor beforeunload on quit; hidden/blur are the fallback.
    const flushIfHidden = () => {
      if (document.hidden) persist.flush();
    };
    window.addEventListener("pagehide", flush);
    window.addEventListener("beforeunload", flush);
    window.addEventListener("blur", flush);
    window.addEventListener(FLUSH_EVENT, flush);
    document.addEventListener("visibilitychange", flushIfHidden);
    return () => {
      window.removeEventListener("pagehide", flush);
      window.removeEventListener("beforeunload", flush);
      window.removeEventListener("blur", flush);
      window.removeEventListener(FLUSH_EVENT, flush);
      document.removeEventListener("visibilitychange", flushIfHidden);
    };
  }, []);

  // Text is translated where it is rendered, so a new language takes a reload to reach every screen.
  useEffect(() => {
    if (prefs.language === initial.language) return;
    persist(prefs);
    window.dispatchEvent(new Event(FLUSH_EVENT));
    window.location.reload();
  }, [prefs]);

  // Theme: "system" follows the OS appearance live.
  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: light)");
    const apply = () => {
      const theme = prefs.theme === "system" ? (media.matches ? "light" : "dark") : prefs.theme;
      document.documentElement.dataset.theme = theme;
    };
    apply();
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, [prefs.theme]);

  // Native web view zoom keeps layout maths (tooltips, menus) in one coordinate space.
  useEffect(() => {
    getCurrentWebview()
      .setZoom(prefs.zoom)
      .catch(() => {
        // Outside Tauri (browser preview) fall back to CSS zoom.
        document.documentElement.style.setProperty("zoom", String(prefs.zoom));
      });
  }, [prefs.zoom]);

  // Settings the Rust side needs when spawning git: the SSH key, and the profile's author when
  // ~/.gitconfig does not carry it.
  const { active, syncGitConfig } = useProfiles();
  const { authorName, authorEmail } = appAuthor(active, syncGitConfig);
  useEffect(() => {
    api
      .setRuntimeSettings({ useSshAgent: prefs.useSshAgent, sshPrivateKey: prefs.sshPrivateKey.trim() || null, authorName, authorEmail })
      // Views read the author again once git uses the new one.
      .then(() => window.dispatchEvent(new Event(IDENTITY_EVENT)))
      .catch(() => {});
  }, [prefs.useSshAgent, prefs.sshPrivateKey, authorName, authorEmail]);

  // With ~/.gitconfig synced, the profile's key is pinned there too, so a push from the terminal
  // uses the same key as one from the app. Runs on launch as well, which is when a profile switch lands.
  useEffect(() => {
    const key = syncGitConfig && !prefs.useSshAgent ? prefs.sshPrivateKey.trim() || null : null;
    writeGlobalSshKey(key).catch(() => {});
  }, [syncGitConfig, prefs.useSshAgent, prefs.sshPrivateKey]);

  const value = useMemo(() => ({ prefs, update }), [prefs, update]);
  return <PrefsContext.Provider value={value}>{children}</PrefsContext.Provider>;
}

export function usePrefs(): PrefsContextValue {
  const ctx = useContext(PrefsContext);
  if (!ctx) throw new Error("usePrefs must be used inside PrefsProvider");
  return ctx;
}
