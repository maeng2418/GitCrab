import { Fragment, useMemo, useState, type ReactNode } from "react";
import { clsx } from "clsx";
import { splitPath } from "../format";
import { buildFileTree, type DirNode } from "../fileTree";
import { fileRows, MAX_FILE_ROWS } from "../fileRows";
import { countDiffStats, type DiffStats as Stats } from "../diffStats";
import { DiffStats } from "./DiffStats";
import { usePrefs } from "../prefs";
import { ChevronDown, ChevronRight, ListIcon, SortIcon, TreeIcon } from "./icons";
import { t } from "../i18n";

export type FileListMode = "path" | "tree";

interface FileListProps<T> {
  files: T[];
  pathOf: (t: T) => string;
  /** Renders one file row. `dir` is empty in tree mode, where folders carry the path. */
  renderFile: (item: T, label: { dir: string; name: string }, depth: number) => ReactNode;
  /** Initial open state of a folder in tree mode (default: open). */
  defaultOpen?: (dirPath: string) => boolean;
  empty?: ReactNode;
  /** Git status letter of a file; folders then show their change counts. */
  statusOf?: (t: T) => string;
  /** Show a "모두 펼치기 / 모두 접기" control above the tree. */
  expandAll?: boolean;
  /** When this value changes, the row limit resets (e.g. a different commit). */
  limitKey?: string;
}

/** A file list that follows the Path / Tree and sort preferences. */
export function FileList<T>({ files, pathOf, renderFile, defaultOpen, empty, statusOf, expandAll, limitKey }: FileListProps<T>) {
  const { prefs } = usePrefs();
  const [toggled, setToggled] = useState<Set<string>>(new Set());
  /** Set by "expand / collapse all"; individual toggles flip relative to it. */
  const [all, setAll] = useState<boolean | null>(null);
  /** Rows rendered so far; "show the rest" lifts it to Infinity. */
  const [limit, setLimit] = useState(MAX_FILE_ROWS);
  const [seenKey, setSeenKey] = useState(limitKey);
  if (seenKey !== limitKey) {
    // Reset during render so the stale limit never paints.
    setSeenKey(limitKey);
    setLimit(MAX_FILE_ROWS);
  }
  const sort = prefs.fileSort;
  const mode = prefs.fileListMode;

  const sorted = useMemo(() => {
    const d = sort === "asc" ? 1 : -1;
    return [...files].sort((a, b) => d * pathOf(a).localeCompare(pathOf(b)));
  }, [files, pathOf, sort]);
  const tree = useMemo(() => (mode === "tree" ? buildFileTree(files, pathOf, sort) : null), [files, pathOf, sort, mode]);
  const folderStats = useMemo(() => {
    const out = new Map<string, Stats>();
    if (!tree || !statusOf) return out;
    const walk = (node: DirNode<T>): string[] => {
      const statuses = [...node.files.map((f) => statusOf(f.item)), ...node.dirs.flatMap(walk)];
      out.set(node.path, countDiffStats(statuses));
      return statuses;
    };
    walk(tree);
    return out;
  }, [tree, statusOf]);
  const dirPaths = useMemo(() => {
    const out: string[] = [];
    const walk = (node: DirNode<T>) => node.dirs.forEach((d) => (out.push(d.path), walk(d)));
    if (tree) walk(tree);
    return out;
  }, [tree]);

  if (files.length === 0) return <ul>{empty}</ul>;
  const showRest = (total: number) =>
    total > limit && (
      <button className="link" onClick={() => setLimit(Infinity)}>
        {t("commit.files.action.showRest", { n: (total - limit).toLocaleString() })}
      </button>
    );
  if (!tree)
    return (
      <>
        <ul>
          {sorted.slice(0, limit).map((f) => (
            <Fragment key={pathOf(f)}>{renderFile(f, splitPath(pathOf(f)), 0)}</Fragment>
          ))}
        </ul>
        {showRest(sorted.length)}
      </>
    );

  const isOpen = (path: string) => (all ?? defaultOpen?.(path) ?? true) !== toggled.has(path);
  const allOpen = dirPaths.every(isOpen);
  const flip = (path: string) =>
    setToggled((s) => {
      const next = new Set(s);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });

  const rows = fileRows(tree, isOpen);
  const renderRow = (row: (typeof rows)[number]): ReactNode => {
    if (row.kind === "file") {
      return <Fragment key={`f:${pathOf(row.item)}`}>{renderFile(row.item, { dir: "", name: row.name }, row.depth)}</Fragment>;
    }
    return (
      <li key={`d:${row.path}`} className="file-row folder-row" style={{ paddingLeft: 10 + row.depth * 14 }} onClick={() => flip(row.path)} title={row.path}>
        <span className="folder-caret">{row.open ? <ChevronDown size={11} /> : <ChevronRight size={11} />}</span>
        <span className="file-name">{row.name}</span>
        {folderStats.get(row.path) && <DiffStats stats={folderStats.get(row.path)!} className="folder-stats" />}
      </li>
    );
  };
  return (
    <>
      {expandAll && dirPaths.length > 0 && (
        <button
          className="link tree-toggle-all"
          onClick={() => {
            setAll(!allOpen);
            setToggled(new Set());
          }}
        >
          {allOpen ? t("commit.files.action.collapseAll") : t("commit.files.action.expandAll")}
        </button>
      )}
      <ul>{rows.slice(0, limit).map(renderRow)}</ul>
      {showRest(rows.length)}
    </>
  );
}

/**
 * A file's label: the name first, then its folder dimmed, so names line up and stay readable
 * when the row is narrow. The folder gives way first; `dir` is empty in tree mode.
 */
export function FileLabel({ dir, name }: { dir: string; name: string }) {
  return (
    <span className="file-name file-label">
      <span className="file-label-name">{name}</span>
      {dir && <span className="file-label-dir">{dir.replace(/\/$/, "")}</span>}
    </span>
  );
}

/** Sort / Path / Tree / View all files controls above a file list. */
export function FileListToolbar({ viewAll, onViewAll }: { viewAll?: boolean; onViewAll?: (v: boolean) => void }) {
  const { prefs, update } = usePrefs();
  return (
    <div className="file-toolbar">
      <button
        className="btn ghost small icon-only"
        aria-label={t("commit.files.aria.sort")}
        title={prefs.fileSort === "asc" ? t("commit.files.tooltip.sortAsc") : t("commit.files.tooltip.sortDesc")}
        onClick={() => update({ fileSort: prefs.fileSort === "asc" ? "desc" : "asc" })}
      >
        <SortIcon desc={prefs.fileSort === "desc"} size={14} />
      </button>
      <div className="seg" role="group" aria-label={t("commit.files.aria.viewMode")}>
        {(["path", "tree"] as const).map((m) => (
          <button key={m} className={clsx("btn small", prefs.fileListMode === m && "on")} aria-pressed={prefs.fileListMode === m} onClick={() => update({ fileListMode: m })}>
            {m === "path" ? <ListIcon /> : <TreeIcon />}
            {m === "path" ? t("commit.files.option.path") : t("commit.files.option.tree")}
          </button>
        ))}
      </div>
      {onViewAll && (
        <label className="check small" title={t("commit.files.tooltip.viewAll")}>
          <input type="checkbox" checked={!!viewAll} onChange={(e) => onViewAll(e.target.checked)} />
          {t("commit.files.option.viewAll")}
        </label>
      )}
    </div>
  );
}
