import type { DirNode } from "./fileTree";

/** Most rows a file list renders before the user asks for the rest. */
export const MAX_FILE_ROWS = 500;

export type FileRowItem<T> =
  | { kind: "dir"; path: string; name: string; depth: number; open: boolean }
  | { kind: "file"; item: T; name: string; depth: number };

/** Depth-first rows: a folder's sub-folders, then its files. Closed folders contribute only their own row. */
export function fileRows<T>(tree: DirNode<T>, isOpen: (path: string) => boolean): FileRowItem<T>[] {
  const out: FileRowItem<T>[] = [];
  const walk = (node: DirNode<T>, depth: number) => {
    for (const d of node.dirs) {
      const open = isOpen(d.path);
      out.push({ kind: "dir", path: d.path, name: d.name, depth, open });
      if (open) walk(d, depth + 1);
    }
    for (const f of node.files) out.push({ kind: "file", item: f.item, name: f.name, depth });
  };
  walk(tree, 0);
  return out;
}
