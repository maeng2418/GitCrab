import type { LocalBranch, Refs, RemoteBranch, Stash, Tag } from "./types";

export const ROW_H = 24;
export const SECTION_H = 28;

export type SectionKey = "local" | "remote" | "stashes" | "tags";

export type FlatRow =
  | { kind: "section"; key: SectionKey; count: number; open: boolean }
  | { kind: "folder"; key: string; name: string; depth: number; open: boolean; divided: boolean; count?: number }
  | { kind: "local"; key: string; item: LocalBranch; name: string; depth: number; divided: boolean }
  | { kind: "remote"; key: string; item: RemoteBranch; name: string; depth: number; divided: boolean }
  | { kind: "stash"; key: string; item: Stash }
  | { kind: "tag"; key: string; item: Tag };

export interface RefTreeInput {
  refs: Refs;
  collapsed: ReadonlySet<string>;
  query: string;
}

interface TreeNode<T> {
  name: string;
  path: string;
  item?: T;
  children: TreeNode<T>[];
  /** Folder lookup by name, so finding a sibling is O(1) instead of a scan. */
  folders: Map<string, TreeNode<T>>;
}

const makeNode = <T>(name: string, path: string): TreeNode<T> => ({ name, path, children: [], folders: new Map() });

/** Groups "feat/a", "feat/b", "main" into folders like a file tree. */
function buildTree<T>(items: readonly T[], nameOf: (t: T) => string): TreeNode<T>[] {
  const root = makeNode<T>("", "");
  for (const item of items) {
    const parts = nameOf(item).split("/");
    let cur = root;
    let path = "";
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      path = i === 0 ? part : `${path}/${part}`;
      if (i === parts.length - 1) {
        // A leaf never merges with a folder of the same name.
        const leaf = makeNode<T>(part, path);
        leaf.item = item;
        cur.children.push(leaf);
      } else {
        let folder = cur.folders.get(part);
        if (!folder) {
          folder = makeNode<T>(part, path);
          cur.folders.set(part, folder);
          cur.children.push(folder);
        }
        cur = folder;
      }
    }
  }
  const sort = (nodes: TreeNode<T>[]) => {
    nodes.sort((a, b) => Number(!!a.item) - Number(!!b.item) || a.name.localeCompare(b.name));
    for (const n of nodes) if (n.children.length) sort(n.children);
  };
  sort(root.children);
  return root.children;
}

export function flattenRefs({ refs, collapsed, query }: RefTreeInput): FlatRow[] {
  const q = query.trim().toLowerCase();
  const match = (name: string) => !q || name.toLowerCase().includes(q);
  const locals = refs.locals.filter((b) => match(b.name));
  // Refs of unconfigured remotes (fetched PR heads like refs/remotes/pr-19 carry an
  // empty remote) have no folder to render under, so keep them out of the count too.
  const remotes = refs.remotes.filter((r) => match(r.name) && refs.remoteNames.includes(r.remote));
  const tags = refs.tags.filter((t) => match(t.name));
  const stashes = refs.stashes.filter((s) => match(s.message));

  const out: FlatRow[] = [];
  const section = (key: SectionKey, count: number): boolean => {
    const open = !collapsed.has(key) || (!!q && count > 0);
    out.push({ kind: "section", key, count, open });
    return open;
  };

  /** Emits `nodes` and their open descendants. `scope` is the collapse-key prefix; `topDepth` is the container's first level. */
  const walk = <T>(nodes: readonly TreeNode<T>[], depth: number, topDepth: number, scope: string, leaf: (item: T, n: TreeNode<T>, depth: number, divided: boolean) => FlatRow) => {
    nodes.forEach((n, i) => {
      // Only the top level of a container is divided: around each folder group.
      const divided = depth === topDepth && i > 0 && (!n.item || !nodes[i - 1].item);
      if (n.item) {
        out.push(leaf(n.item, n, depth, divided));
        return;
      }
      const key = `${scope}/${n.path}`;
      const open = !collapsed.has(key) || !!q;
      out.push({ kind: "folder", key, name: n.name, depth, open, divided });
      if (open) walk(n.children, depth + 1, topDepth, scope, leaf);
    });
  };

  if (section("local", locals.length)) {
    walk(
      buildTree(locals, (b) => b.name),
      0,
      0,
      "local",
      (item, n, depth, divided) => ({
        kind: "local",
        key: `local-ref:${item.name}`,
        item,
        name: n.name,
        depth,
        divided,
      }),
    );
  }

  if (section("remote", remotes.length)) {
    const byRemote = new Map<string, RemoteBranch[]>();
    for (const r of remotes) {
      const list = byRemote.get(r.remote);
      if (list) list.push(r);
      else byRemote.set(r.remote, [r]);
    }
    for (const name of refs.remoteNames) {
      const branches = byRemote.get(name) ?? [];
      const key = `remote:${name}`;
      const open = !collapsed.has(key) || !!q;
      out.push({ kind: "folder", key, name, depth: 0, open, divided: false, count: branches.length });
      if (open) {
        walk(
          buildTree(branches, (r) => r.branch),
          1,
          1,
          key,
          (item, n, depth, divided) => ({
            kind: "remote",
            key: `remote-ref:${item.name}`,
            item,
            name: n.name,
            depth,
            divided,
          }),
        );
      }
    }
  }

  if (section("stashes", stashes.length)) {
    for (const item of stashes) out.push({ kind: "stash", key: `stash:${item.index}`, item });
  }

  if (section("tags", tags.length)) {
    for (const item of tags) out.push({ kind: "tag", key: `tag:${item.name}`, item });
  }
  return out;
}

export function rowOffsets(rows: readonly FlatRow[]): { tops: number[]; heights: number[]; total: number } {
  const tops: number[] = new Array(rows.length);
  const heights: number[] = new Array(rows.length);
  let y = 0;
  for (let i = 0; i < rows.length; i++) {
    const h = rows[i].kind === "section" ? SECTION_H : ROW_H;
    tops[i] = y;
    heights[i] = h;
    y += h;
  }
  return { tops, heights, total: y };
}
