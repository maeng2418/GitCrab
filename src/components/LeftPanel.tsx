import { Fragment, forwardRef, memo, useMemo, useState, type ReactNode } from "react";
import { ChevronDown, ChevronRight, EyeIcon, EyeOffIcon, HeadIcon, LocalIcon, SoloIcon, RemoteIcon, StashIcon, TagIcon } from "./icons";
import { countRender } from "../renderCount";
import type { LocalBranch, Refs, RemoteBranch, Stash, Tag } from "../types";

interface TreeNode<T> {
  name: string;
  path: string;
  item?: T;
  children: TreeNode<T>[];
}

/** Groups "feat/a", "feat/b", "main" into folders like a file tree. */
function buildTree<T>(items: T[], nameOf: (t: T) => string): TreeNode<T>[] {
  const root: TreeNode<T> = { name: "", path: "", children: [] };
  for (const item of items) {
    const parts = nameOf(item).split("/");
    let node = root;
    parts.forEach((part, i) => {
      const path = parts.slice(0, i + 1).join("/");
      const isLeaf = i === parts.length - 1;
      let child = node.children.find((c) => c.name === part && (isLeaf ? false : !c.item));
      if (!child) {
        child = { name: part, path, children: [] };
        node.children.push(child);
      }
      if (isLeaf) child.item = item;
      node = child;
    });
  }
  const sort = (nodes: TreeNode<T>[]) => {
    nodes.sort((a, b) => Number(!!a.item) - Number(!!b.item) || a.name.localeCompare(b.name));
    nodes.forEach((n) => sort(n.children));
  };
  sort(root.children);
  return root.children;
}

interface RowProps {
  depth: number;
  icon: ReactNode;
  label: ReactNode;
  title?: string;
  active?: boolean;
  dim?: boolean;
  soloed?: boolean;
  badges?: ReactNode;
  onClick?: () => void;
  onDoubleClick?: () => void;
  onContextMenu?: (e: React.MouseEvent) => void;
  actions?: ReactNode;
  folder?: boolean;
  onHover?: (hovering: boolean) => void;
}

function Row(p: RowProps) {
  // Plain names only need a tooltip when cut off; richer titles (upstream, stash ref) always help.
  const rich = !!p.title && /→|\(|·/.test(p.title);
  return (
    <li
      className={`lp-row${p.active ? " active" : ""}${p.dim ? " dim-row" : ""}${p.soloed ? " soloed" : ""}${p.folder ? " folder" : ""}${p.onClick || p.onDoubleClick ? "" : " static"}`}
      style={{ paddingLeft: 12 + p.depth * 14 }}
      title={rich ? p.title : undefined}
      onClick={p.onClick}
      onDoubleClick={p.onDoubleClick}
      onContextMenu={p.onContextMenu}
      onMouseEnter={p.onHover && (() => p.onHover!(true))}
      onMouseLeave={p.onHover && (() => p.onHover!(false))}
    >
      <span className="lp-icon">{p.icon}</span>
      <span className="lp-label" title={rich ? undefined : (p.title ?? (typeof p.label === "string" ? p.label : undefined))} data-tip-clipped>
        {p.label}
      </span>
      {p.badges}
      {p.actions && <span className="lp-actions">{p.actions}</span>}
    </li>
  );
}

interface Props {
  refs: Refs | null;
  shownCommits: number;
  filter: string;
  onFilter: (v: string) => void;
  soloed: Set<string>;
  hidden: Set<string>;
  onToggleSolo: (fullName: string) => void;
  onToggleHidden: (fullName: string) => void;
  onSelectSha: (sha: string) => void;
  onCheckoutLocal: (b: LocalBranch) => void;
  onCheckoutRemote: (r: RemoteBranch) => void;
  onLocalMenu: (e: React.MouseEvent, b: LocalBranch) => void;
  onRemoteMenu: (e: React.MouseEvent, r: RemoteBranch) => void;
  onTagMenu: (e: React.MouseEvent, t: Tag) => void;
  onStashMenu: (e: React.MouseEvent, s: Stash) => void;
  /** Highlights the ref's commit in the graph while hovered. */
  onHoverSha: (sha: string | null) => void;
}

export const LeftPanel = memo(forwardRef<HTMLInputElement, Props>(function LeftPanel(props, filterRef) {
  countRender("LeftPanel");
  const { refs, filter, soloed, hidden } = props;
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set(["tags"]));
  const toggle = (key: string) =>
    setCollapsed((s) => {
      const next = new Set(s);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const q = filter.trim().toLowerCase();
  const { locals, remotes, tags, stashes } = useMemo(() => {
    const match = (name: string) => !q || name.toLowerCase().includes(q);
    return {
      locals: (refs?.locals ?? []).filter((b) => match(b.name)),
      remotes: (refs?.remotes ?? []).filter((r) => match(r.name)),
      tags: (refs?.tags ?? []).filter((t) => match(t.name)),
      stashes: (refs?.stashes ?? []).filter((s) => match(s.message)),
    };
  }, [refs, q]);

  const visibilityButtons = (fullName: string) => (
    <>
      <button
        className={`icon-btn${soloed.has(fullName) ? " on" : ""}`}
        title={soloed.has(fullName) ? "Solo 해제" : "이 브랜치만 보기 (Solo)"}
        onClick={(e) => {
          e.stopPropagation();
          props.onToggleSolo(fullName);
        }}
      >
        <SoloIcon />
      </button>
      <button
        className={`icon-btn${hidden.has(fullName) ? " on" : ""}`}
        title={hidden.has(fullName) ? "그래프에 표시" : "그래프에서 숨기기"}
        onClick={(e) => {
          e.stopPropagation();
          props.onToggleHidden(fullName);
        }}
      >
        {hidden.has(fullName) ? <EyeOffIcon /> : <EyeIcon />}
      </button>
    </>
  );

  const renderTree = <T,>(
    nodes: TreeNode<T>[],
    depth: number,
    scope: string,
    leaf: (item: T, node: TreeNode<T>, depth: number) => ReactNode,
  ): ReactNode =>
    nodes.map((node) => {
      if (node.item) return <Fragment key={`${scope}:${node.path}`}>{leaf(node.item, node, depth)}</Fragment>;
      const key = `${scope}/${node.path}`;
      const open = !collapsed.has(key) || !!q;
      // Top-level folders (and the folders directly under a remote) are divided by a line.
      const top = depth === (scope.startsWith("remote:") ? 1 : 0);
      return (
        <li key={key} className={top ? "lp-group top" : "lp-group"}>
          <ul>
          <Row depth={depth} icon={open ? <ChevronDown /> : <ChevronRight />} label={node.name} folder onClick={() => toggle(key)} />
          {open && renderTree(node.children, depth + 1, scope, leaf)}
          </ul>
        </li>
      );
    });

  const localLeaf = (b: LocalBranch, node: TreeNode<LocalBranch>, depth: number) => {
    const full = `refs/heads/${b.name}`;
    return (
      <Row
        depth={depth}
        icon={b.isHead ? <HeadIcon title="현재 브랜치" /> : <LocalIcon title="로컬 브랜치" />}
        label={node.name}
        title={`${b.name}${b.upstream ? ` → ${b.upstream}` : ""}${b.gone ? " (원격 삭제됨)" : ""}`}
        active={b.isHead}
        dim={hidden.has(full)}
        soloed={soloed.has(full)}
        badges={
          <span className="lp-badges">
            {b.ahead > 0 && <span className="ab ahead" title={`${b.ahead}개 앞섬`}>↑{b.ahead}</span>}
            {b.behind > 0 && <span className="ab behind" title={`${b.behind}개 뒤처짐`}>↓{b.behind}</span>}
            {b.gone && <span className="ab gone">gone</span>}
          </span>
        }
        actions={visibilityButtons(full)}
        onClick={() => props.onSelectSha(b.sha)}
        onHover={(h) => props.onHoverSha(h ? b.sha : null)}
        onDoubleClick={() => !b.isHead && props.onCheckoutLocal(b)}
        onContextMenu={(e) => props.onLocalMenu(e, b)}
      />
    );
  };

  const section = (key: string, title: string, count: number, body: ReactNode, icon?: ReactNode) => {
    const open = !collapsed.has(key) || (!!q && count > 0);
    return (
      <section className="lp-section">
        <header onClick={() => toggle(key)}>
          <span>
            {open ? <ChevronDown size={10} /> : <ChevronRight size={10} />} {icon} {title}
          </span>
          <span className="lp-count">{count}</span>
        </header>
        {open && <ul>{body}</ul>}
      </section>
    );
  };

  const remotesByName = (refs?.remoteNames ?? []).map((name) => ({ name, branches: remotes.filter((r) => r.remote === name) }));

  return (
    <nav className="left-panel" aria-label="브랜치" onMouseLeave={() => props.onHoverSha(null)}>
      <div className="lp-head">
        <span className="dim small">
          커밋 <strong>{props.shownCommits}</strong>개 표시
          {soloed.size > 0 && <span className="lp-status"> · Solo {soloed.size}</span>}
          {hidden.size > 0 && <span className="lp-status"> · 숨김 {hidden.size}</span>}
        </span>
        <input
          ref={filterRef}
          className="input small-input"
          placeholder="필터 (⌘⌥F)"
          value={filter}
          onChange={(e) => props.onFilter(e.target.value)}
          onKeyDown={(e) => e.key === "Escape" && props.onFilter("")}
        />
      </div>
      <div className="lp-scroll">
        {section("local", "LOCAL", locals.length, renderTree(buildTree(locals, (b) => b.name), 0, "local", localLeaf), <LocalIcon />)}
        {section(
          "remote",
          "REMOTE",
          remotes.length,
          remotesByName.map(({ name, branches }) => {
            const key = `remote:${name}`;
            const open = !collapsed.has(key) || !!q;
            return (
              <Fragment key={key}>
                <Row depth={0} icon={open ? <ChevronDown /> : <ChevronRight />} label={name} folder onClick={() => toggle(key)} badges={<span className="lp-count">{branches.length}</span>} />
                {open &&
                  renderTree(buildTree(branches, (r) => r.branch), 1, key, (r, node, depth) => {
                    const full = `refs/remotes/${r.name}`;
                    return (
                      <Row
                        depth={depth}
                        icon={<RemoteIcon title={`원격 브랜치 (${r.remote})`} />}
                        label={node.name}
                        title={r.name}
                        dim={hidden.has(full)}
                        soloed={soloed.has(full)}
                        actions={visibilityButtons(full)}
                        onClick={() => props.onSelectSha(r.sha)}
                        onHover={(h) => props.onHoverSha(h ? r.sha : null)}
                        onDoubleClick={() => props.onCheckoutRemote(r)}
                        onContextMenu={(e) => props.onRemoteMenu(e, r)}
                      />
                    );
                  })}
              </Fragment>
            );
          }),
          <RemoteIcon />,
        )}
        {section(
          "stashes",
          "STASHES",
          stashes.length,
          stashes.map((s) => (
            <Row
              key={s.sha}
              depth={0}
              icon={<StashIcon />}
              label={s.message}
              title={`stash@{${s.index}} · ${s.message}`}
              onContextMenu={(e) => props.onStashMenu(e, s)}
            />
          )),
          <StashIcon />,
        )}
        {section(
          "tags",
          "TAGS",
          tags.length,
          tags.map((t) => {
            const full = `refs/tags/${t.name}`;
            return (
              <Row
                key={t.name}
                depth={0}
                icon={<TagIcon />}
                label={t.name}
                dim={hidden.has(full)}
                actions={visibilityButtons(full)}
                onClick={() => props.onSelectSha(t.sha)}
                onHover={(h) => props.onHoverSha(h ? t.sha : null)}
                onContextMenu={(e) => props.onTagMenu(e, t)}
              />
            );
          }),
          <TagIcon />,
        )}
      </div>
    </nav>
  );
}));

