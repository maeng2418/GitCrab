import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { api } from "./api";
import type { PullMode } from "./types";

/** App preferences kept in localStorage. Git-level settings live in git config instead. */
export interface Prefs {
  // General
  autoFetchMinutes: number;
  autoPrune: boolean;
  graphCommitLimit: number;
  rememberTabs: boolean;
  defaultPull: PullMode | "fetch";
  // SSH
  useSshAgent: boolean;
  sshPrivateKey: string;
  // UI
  theme: "dark" | "light" | "system";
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
  layout: { left: number; side: number; refs: number; graph: number; author: number; date: number; sha: number };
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
  rememberTabs: true,
  defaultPull: "merge",
  useSshAgent: true,
  sshPrivateKey: "",
  theme: "dark",
  showToolbarLabels: true,
  relativeDates: true,
  graphAvatars: true,
  dimOthers: false,
  columns: { refs: true, graph: true, message: true, author: true, date: true, sha: true },
  fileListMode: "path",
  fileSort: "asc",
  viewAllFiles: false,
  layout: { left: 250, side: 380, refs: 170, graph: 0, author: 150, date: 110, sha: 72 },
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

const KEY = "gitcrab.prefs";

function load(): Prefs {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return {
      ...DEFAULT_PREFS,
      ...saved,
      columns: { ...DEFAULT_PREFS.columns, ...saved.columns },
      layout: { ...DEFAULT_PREFS.layout, ...saved.layout },
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

interface PrefsContextValue {
  prefs: Prefs;
  update: (patch: Partial<Prefs>) => void;
}

const PrefsContext = createContext<PrefsContextValue | null>(null);

export function PrefsProvider({ children }: { children: ReactNode }) {
  const [prefs, setPrefs] = useState<Prefs>(load);

  const update = useCallback((patch: Partial<Prefs>) => {
    setPrefs((p) => {
      const next = { ...p, ...patch };
      localStorage.setItem(KEY, JSON.stringify(next));
      return next;
    });
  }, []);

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

  // Settings the Rust side needs when spawning git (SSH key selection).
  useEffect(() => {
    api
      .setRuntimeSettings({ useSshAgent: prefs.useSshAgent, sshPrivateKey: prefs.sshPrivateKey.trim() || null })
      .catch(() => {});
  }, [prefs.useSshAgent, prefs.sshPrivateKey]);

  const value = useMemo(() => ({ prefs, update }), [prefs, update]);
  return <PrefsContext.Provider value={value}>{children}</PrefsContext.Provider>;
}

export function usePrefs(): PrefsContextValue {
  const ctx = useContext(PrefsContext);
  if (!ctx) throw new Error("usePrefs must be used inside PrefsProvider");
  return ctx;
}
