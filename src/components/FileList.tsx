import { Fragment, useMemo, useState, type ReactNode } from "react";
import { splitPath } from "../format";
import { buildFileTree, type DirNode } from "../fileTree";
import { usePrefs } from "../prefs";
import { ChevronDown, ChevronRight, ListIcon, SortIcon, TreeIcon } from "./icons";

export type FileListMode = "path" | "tree";

interface FileListProps<T> {
  files: T[];
  pathOf: (t: T) => string;
  /** Renders one file row. `dir` is empty in tree mode, where folders carry the path. */
  renderFile: (item: T, label: { dir: string; name: string }, depth: number) => ReactNode;
  /** Initial open state of a folder in tree mode (default: open). */
  defaultOpen?: (dirPath: string) => boolean;
  empty?: ReactNode;
}

/** A file list that follows the Path / Tree and sort preferences. */
export function FileList<T>({ files, pathOf, renderFile, defaultOpen, empty }: FileListProps<T>) {
  const { prefs } = usePrefs();
  const [toggled, setToggled] = useState<Set<string>>(new Set());
  const sort = prefs.fileSort;
  const mode = prefs.fileListMode;

  const sorted = useMemo(() => {
    const d = sort === "asc" ? 1 : -1;
    return [...files].sort((a, b) => d * pathOf(a).localeCompare(pathOf(b)));
  }, [files, pathOf, sort]);
  const tree = useMemo(() => (mode === "tree" ? buildFileTree(files, pathOf, sort) : null), [files, pathOf, sort, mode]);

  if (files.length === 0) return <ul>{empty}</ul>;
  if (!tree) return <ul>{sorted.map((f) => <Fragment key={pathOf(f)}>{renderFile(f, splitPath(pathOf(f)), 0)}</Fragment>)}</ul>;

  const isOpen = (path: string) => (defaultOpen?.(path) ?? true) !== toggled.has(path);
  const flip = (path: string) =>
    setToggled((s) => {
      const next = new Set(s);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });

  const render = (node: DirNode<T>, depth: number): ReactNode => (
    <>
      {node.dirs.map((d) => {
        const open = isOpen(d.path);
        return (
          <Fragment key={`d:${d.path}`}>
            <li className="file-row folder-row" style={{ paddingLeft: 10 + depth * 14 }} onClick={() => flip(d.path)} title={d.path}>
              <span className="folder-caret">{open ? <ChevronDown size={11} /> : <ChevronRight size={11} />}</span>
              <span className="file-name">{d.name}</span>
            </li>
            {open && render(d, depth + 1)}
          </Fragment>
        );
      })}
      {node.files.map((f) => (
        <Fragment key={`f:${pathOf(f.item)}`}>{renderFile(f.item, { dir: "", name: f.name }, depth)}</Fragment>
      ))}
    </>
  );
  return <ul>{render(tree, 0)}</ul>;
}

/** Sort / Path / Tree / View all files controls above a file list. */
export function FileListToolbar({ viewAll, onViewAll }: { viewAll?: boolean; onViewAll?: (v: boolean) => void }) {
  const { prefs, update } = usePrefs();
  return (
    <div className="file-toolbar">
      <button
        className="btn ghost small icon-only"
        aria-label="정렬 순서 바꾸기"
        title={prefs.fileSort === "asc" ? "이름 오름차순 (클릭: 내림차순)" : "이름 내림차순 (클릭: 오름차순)"}
        onClick={() => update({ fileSort: prefs.fileSort === "asc" ? "desc" : "asc" })}
      >
        <SortIcon desc={prefs.fileSort === "desc"} size={14} />
      </button>
      <div className="seg" role="group" aria-label="파일 목록 보기 방식">
        {(["path", "tree"] as const).map((m) => (
          <button key={m} className={`btn small${prefs.fileListMode === m ? " on" : ""}`} aria-pressed={prefs.fileListMode === m} onClick={() => update({ fileListMode: m })}>
            {m === "path" ? <ListIcon /> : <TreeIcon />}
            {m === "path" ? "Path" : "Tree"}
          </button>
        ))}
      </div>
      {onViewAll && (
        <label className="check small" title="변경되지 않은 파일까지 커밋 시점의 전체 파일을 보여 줍니다">
          <input type="checkbox" checked={!!viewAll} onChange={(e) => onViewAll(e.target.checked)} />
          View all files
        </label>
      )}
    </div>
  );
}
