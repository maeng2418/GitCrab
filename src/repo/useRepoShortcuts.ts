import { useEffect } from "react";
import { isOverlayOpen } from "../overlayGuard";
import type { Graph } from "../types";

interface Options {
  active: boolean;
  graph: Graph | null;
  selected: string | null;
  diffOpen: boolean;
  leftShown: boolean;
  stageAll: () => void;
  unstageAll: () => void;
  createBranch: () => void;
  fetch: () => void;
  toggleLeft: () => void;
  openSearch: () => void;
  focusFilter: () => void;
  closeDiff: () => void;
  selectRow: (sha: string) => void;
}

/** Shortcuts for the visible tab (mirroring the analysed git client keymap). */
export function useRepoShortcuts(options: Options) {
  const { active, graph, selected, diffOpen, leftShown } = options;
  const { stageAll, unstageAll, createBranch, fetch, toggleLeft, openSearch, focusFilter, closeDiff, selectRow } = options;

  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if (isOverlayOpen()) return;
      const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement;
      const mod = e.metaKey || e.ctrlKey;
      const key = e.key.toLowerCase();
      if (mod && e.shiftKey && key === "s") {
        e.preventDefault();
        stageAll();
      } else if (mod && e.shiftKey && key === "u") {
        e.preventDefault();
        unstageAll();
      } else if (mod && !e.shiftKey && key === "b") {
        e.preventDefault();
        createBranch();
      } else if (mod && !e.shiftKey && key === "l") {
        e.preventDefault();
        fetch();
      } else if (mod && !e.shiftKey && key === "j") {
        e.preventDefault();
        toggleLeft();
      } else if (mod && !e.altKey && !e.shiftKey && key === "f") {
        e.preventDefault();
        openSearch();
      } else if (mod && e.altKey && e.code === "KeyF") {
        e.preventDefault();
        if (!leftShown) toggleLeft();
        window.setTimeout(focusFilter, 0);
      } else if (e.key === "Escape" && diffOpen && !typing) {
        closeDiff();
      } else if (!typing && !mod && graph && ["ArrowDown", "ArrowUp", "j", "k"].includes(e.key)) {
        e.preventDefault();
        const idx = graph.rows.findIndex((r) => r.sha === selected);
        const step = e.key === "ArrowDown" || e.key === "j" ? 1 : -1;
        const next = graph.rows[Math.min(graph.rows.length - 1, Math.max(0, idx + step))];
        if (next) selectRow(next.sha);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, graph, selected, diffOpen, leftShown, stageAll, unstageAll, createBranch, fetch, toggleLeft, openSearch, focusFilter, closeDiff, selectRow]);
}
