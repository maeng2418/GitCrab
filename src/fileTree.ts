export type FileSort = "asc" | "desc";

export interface DirNode<T> {
  name: string;
  path: string;
  dirs: DirNode<T>[];
  files: { name: string; item: T }[];
}

/** Builds a folder tree and folds single-child folder chains ("src/components"). */
export function buildFileTree<T>(items: T[], pathOf: (t: T) => string, sort: FileSort): DirNode<T> {
  const root: DirNode<T> = { name: "", path: "", dirs: [], files: [] };
  for (const item of items) {
    const parts = pathOf(item).split("/");
    const name = parts.pop()!;
    let node = root;
    for (const part of parts) {
      let next = node.dirs.find((d) => d.name === part);
      if (!next) {
        next = { name: part, path: node.path ? `${node.path}/${part}` : part, dirs: [], files: [] };
        node.dirs.push(next);
      }
      node = next;
    }
    node.files.push({ name, item });
  }
  const dir = sort === "asc" ? 1 : -1;
  const finish = (n: DirNode<T>): DirNode<T> => {
    n.dirs = n.dirs.map((d) => {
      let cur = finish(d);
      while (cur.files.length === 0 && cur.dirs.length === 1) {
        const only = cur.dirs[0];
        cur = { ...only, name: `${cur.name}/${only.name}` };
      }
      return cur;
    });
    n.dirs.sort((a, b) => dir * a.name.localeCompare(b.name));
    n.files.sort((a, b) => dir * a.name.localeCompare(b.name));
    return n;
  };
  return finish(root);
}
