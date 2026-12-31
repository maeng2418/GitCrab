import { forwardRef, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { clsx } from "clsx";
import { ChevronDown, ChevronRight, EyeIcon, EyeOffIcon, HeadIcon, LocalIcon, PlusIcon, SoloIcon, RemoteIcon, StashIcon, TagIcon } from "./icons";
import { countRender } from "../renderCount";
import { flattenRefs, rowOffsets, type FlatRow, type SectionKey } from "../refTree";
import { sameRange, visibleSlice, type Range } from "../virtual";
import type { LocalBranch, Refs, RemoteBranch, Stash, Tag } from "../types";
import { language, t, tn } from "../i18n";

const OVERSCAN_PX = 240;
const EMPTY_REFS: Refs = { locals: [], remotes: [], tags: [], stashes: [], remoteNames: [] };

/** Full ref name used by solo / hide, or null for rows that cannot be toggled. */
function fullNameOf(row: FlatRow): string | null {
  if (row.kind === "local") return `refs/heads/${row.item.name}`;
  if (row.kind === "remote") return `refs/remotes/${row.item.name}`;
  if (row.kind === "tag") return `refs/tags/${row.item.name}`;
  return null;
}

interface Actions {
  toggle: (key: string) => void;
  onAddRemote: () => void;
  onToggleSolo: (fullName: string) => void;
  onToggleHidden: (fullName: string) => void;
  onSelectSha: (sha: string) => void;
  onCheckoutLocal: (b: LocalBranch) => void;
  onCheckoutRemote: (r: RemoteBranch) => void;
  onLocalMenu: (e: React.MouseEvent, b: LocalBranch) => void;
  onRemoteMenu: (e: React.MouseEvent, r: RemoteBranch) => void;
  onTagMenu: (e: React.MouseEvent, t: Tag) => void;
  onStashMenu: (e: React.MouseEvent, s: Stash) => void;
  onHoverSha: (sha: string | null) => void;
}

/** Texts that are the same on every row: translated once by LeftPanel, not per row. */
interface RowText {
  sections: Record<SectionKey, string>;
  gone: string;
  head: string;
  local: string;
  solo: string;
  unsolo: string;
  show: string;
  hide: string;
  addRemote: string;
}

interface RefRowProps {
  row: FlatRow;
  top: number;
  /** Hidden from the graph. */
  dim: boolean;
  soloed: boolean;
  /** Remote heading of a repository without remotes: offers to connect one. */
  canAddRemote: boolean;
  acts: Actions;
  /** One object for the whole list, stable between renders. */
  text: RowText;
}

const RefRow = memo(function RefRow({ row, top, dim, soloed, canAddRemote, acts, text }: RefRowProps) {
  if (row.kind === "section") {
    const icon = { local: <LocalIcon />, remote: <RemoteIcon />, stashes: <StashIcon />, tags: <TagIcon /> }[row.key];
    return (
      <li className="lp-row section" role="treeitem" aria-expanded={row.open} style={{ top }} onClick={() => acts.toggle(row.key)}>
        <span>
          {row.open ? <ChevronDown size={10} /> : <ChevronRight size={10} />} {icon} {text.sections[row.key]}
        </span>
        {canAddRemote && (
          <button
            className="icon-btn lp-add"
            title={text.addRemote}
            aria-label={text.addRemote}
            onClick={(e) => {
              e.stopPropagation();
              acts.onAddRemote();
            }}
          >
            <PlusIcon />
          </button>
        )}
        <span className="lp-count">{row.count}</span>
      </li>
    );
  }

  const full = fullNameOf(row);
  let depth = 0;
  let icon: ReactNode;
  let label: string;
  let title: string | undefined;
  let badges: ReactNode;
  let active = false;
  let folder = false;
  let onClick: (() => void) | undefined;
  let onDoubleClick: (() => void) | undefined;
  let onContextMenu: ((e: React.MouseEvent) => void) | undefined;
  let hoverSha: string | undefined;
  let rowSoloed = false;

  switch (row.kind) {
    case "folder":
      depth = row.depth;
      folder = true;
      icon = row.open ? <ChevronDown /> : <ChevronRight />;
      label = row.name;
      if (row.count !== undefined) badges = <span className="lp-count">{row.count}</span>;
      onClick = () => acts.toggle(row.key);
      break;
    case "local": {
      const b = row.item;
      depth = row.depth;
      icon = b.isHead ? <HeadIcon title={text.head} /> : <LocalIcon title={text.local} />;
      label = row.name;
      title = `${b.name}${b.upstream ? ` → ${b.upstream}` : ""}`;
      if (b.gone) title = t("graph.branchList.tooltip.gone", { branch: title });
      active = b.isHead;
      rowSoloed = soloed;
      badges = (
        <span className="lp-badges">
          {b.ahead > 0 && (
            <span className="ab ahead" title={t("graph.branchList.tooltip.ahead", { n: b.ahead })}>
              ↑{b.ahead}
            </span>
          )}
          {b.behind > 0 && (
            <span className="ab behind" title={t("graph.branchList.tooltip.behind", { n: b.behind })}>
              ↓{b.behind}
            </span>
          )}
          {b.gone && <span className="ab gone">{text.gone}</span>}
        </span>
      );
      hoverSha = b.sha;
      onClick = () => acts.onSelectSha(b.sha);
      onDoubleClick = () => !b.isHead && acts.onCheckoutLocal(b);
      onContextMenu = (e) => acts.onLocalMenu(e, b);
      break;
    }
    case "remote": {
      const r = row.item;
      depth = row.depth;
      icon = <RemoteIcon title={t("graph.branchList.tooltip.remoteBranch", { remote: r.remote })} />;
      label = row.name;
      title = r.name;
      rowSoloed = soloed;
      hoverSha = r.sha;
      onClick = () => acts.onSelectSha(r.sha);
      onDoubleClick = () => acts.onCheckoutRemote(r);
      onContextMenu = (e) => acts.onRemoteMenu(e, r);
      break;
    }
    case "stash": {
      const s = row.item;
      icon = <StashIcon />;
      label = s.message;
      title = `stash@{${s.index}} · ${s.message}`;
      hoverSha = s.sha;
      onClick = () => acts.onSelectSha(s.sha);
      onContextMenu = (e) => acts.onStashMenu(e, s);
      break;
    }
    case "tag": {
      const tag = row.item;
      icon = <TagIcon />;
      label = tag.name;
      hoverSha = tag.sha;
      onClick = () => acts.onSelectSha(tag.sha);
      onContextMenu = (e) => acts.onTagMenu(e, tag);
      break;
    }
  }

  // Plain names only need a tooltip when cut off; richer titles (upstream, stash ref) always help.
  const rich = !!title && /→|\(|·/.test(title);
  const divided = "divided" in row && row.divided;
  return (
    <li
      className={clsx("lp-row", active && "active", dim && "dim-row", rowSoloed && "soloed", folder && "folder", divided && "divided", !onClick && !onDoubleClick && "static")}
      role="treeitem"
      aria-expanded={row.kind === "folder" ? row.open : undefined}
      style={{ top, paddingLeft: 12 + depth * 14 }}
      title={rich ? title : undefined}
      onClick={onClick}
      onDoubleClick={onDoubleClick}
      onContextMenu={onContextMenu}
      onMouseEnter={hoverSha !== undefined ? () => acts.onHoverSha(hoverSha) : undefined}
      onMouseLeave={hoverSha !== undefined ? () => acts.onHoverSha(null) : undefined}
    >
      <span className="lp-icon">{icon}</span>
      <span className="lp-label" title={rich ? undefined : (title ?? label)} data-tip-clipped>
        {label}
      </span>
      {badges}
      {full && (
        <span className="lp-actions">
          <button
            className={clsx("icon-btn", soloed && "on")}
            title={soloed ? text.unsolo : text.solo}
            onClick={(e) => {
              e.stopPropagation();
              acts.onToggleSolo(full);
            }}
          >
            <SoloIcon />
          </button>
          <button
            className={clsx("icon-btn", dim && "on")}
            title={dim ? text.show : text.hide}
            onClick={(e) => {
              e.stopPropagation();
              acts.onToggleHidden(full);
            }}
          >
            {dim ? <EyeOffIcon /> : <EyeIcon />}
          </button>
        </span>
      )}
    </li>
  );
});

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
  onAddRemote: () => void;
  onCheckoutLocal: (b: LocalBranch) => void;
  onCheckoutRemote: (r: RemoteBranch) => void;
  onLocalMenu: (e: React.MouseEvent, b: LocalBranch) => void;
  onRemoteMenu: (e: React.MouseEvent, r: RemoteBranch) => void;
  onTagMenu: (e: React.MouseEvent, t: Tag) => void;
  onStashMenu: (e: React.MouseEvent, s: Stash) => void;
  /** Highlights the ref's commit in the graph while hovered. */
  onHoverSha: (sha: string | null) => void;
  /** GitHub block (pull requests, issues, Actions) shown under the ref list. */
  github?: ReactNode;
}

export const LeftPanel = memo(
  forwardRef<HTMLInputElement, Props>(function LeftPanel(props, filterRef) {
    countRender("LeftPanel");
    const {
      refs,
      filter,
      soloed,
      hidden,
      onToggleSolo,
      onToggleHidden,
      onSelectSha,
      onAddRemote,
      onCheckoutLocal,
      onCheckoutRemote,
      onLocalMenu,
      onRemoteMenu,
      onTagMenu,
      onStashMenu,
      onHoverSha,
    } = props;
    const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set(["tags"]));
    const toggle = useCallback(
      (key: string) =>
        setCollapsed((s) => {
          const next = new Set(s);
          if (next.has(key)) next.delete(key);
          else next.add(key);
          return next;
        }),
      [],
    );

    const rows = useMemo(() => flattenRefs({ refs: refs ?? EMPTY_REFS, collapsed, query: filter }), [refs, collapsed, filter]);
    const offsets = useMemo(() => rowOffsets(rows), [rows]);

    // One stable bundle of handlers, so memoized rows are not re-rendered by the parent.
    const acts = useMemo<Actions>(
      () => ({ toggle, onAddRemote, onToggleSolo, onToggleHidden, onSelectSha, onCheckoutLocal, onCheckoutRemote, onLocalMenu, onRemoteMenu, onTagMenu, onStashMenu, onHoverSha }),
      [toggle, onAddRemote, onToggleSolo, onToggleHidden, onSelectSha, onCheckoutLocal, onCheckoutRemote, onLocalMenu, onRemoteMenu, onTagMenu, onStashMenu, onHoverSha],
    );

    const lang = language();
    const rowText = useMemo<RowText>(
      () => ({
        sections: {
          local: t("graph.branchList.title.local"),
          remote: t("graph.branchList.title.remote"),
          stashes: t("graph.branchList.title.stashes"),
          tags: t("graph.branchList.title.tags"),
        },
        gone: t("graph.branchList.status.gone"),
        head: t("graph.branchList.tooltip.head"),
        local: t("graph.branchList.tooltip.localBranch"),
        solo: t("graph.branchList.tooltip.solo"),
        unsolo: t("graph.branchList.tooltip.unsolo"),
        show: t("graph.branchList.tooltip.show"),
        hide: t("graph.branchList.tooltip.hide"),
        addRemote: t("graph.branchList.action.addRemote"),
      }),
      // t() reads the language from outside React, so the memo has to name it.
      // oxlint-disable-next-line react-hooks/exhaustive-deps
      [lang],
    );

    const scrollRef = useRef<HTMLDivElement>(null);
    const [viewport, setViewport] = useState(600);
    const viewportRef = useRef(viewport);
    viewportRef.current = viewport;
    const offsetsRef = useRef(offsets);
    offsetsRef.current = offsets;
    const [range, setRange] = useState<Range>(() => visibleSlice(offsets.tops, offsets.heights, 0, 600, OVERSCAN_PX));
    const frame = useRef(0);
    // Recompute the mounted window from refs; keeps the old object when nothing changed so React bails out.
    const syncRange = useCallback(() => {
      const { tops, heights, total } = offsetsRef.current;
      // After a collapse or filter the list may be shorter than the old scroll offset; the browser clamps it too.
      const scrollTop = Math.min(scrollRef.current?.scrollTop ?? 0, Math.max(0, total - viewportRef.current));
      const next = visibleSlice(tops, heights, scrollTop, viewportRef.current, OVERSCAN_PX);
      setRange((prev) => (sameRange(prev, next) ? prev : next));
    }, []);
    const onScroll = useCallback(() => {
      // A hovered row that scrolls out of the window unmounts without a mouseleave; clear the linked highlight.
      // The parent's setHoverSha(null) bails out when already null, so this costs no render.
      onHoverSha(null);
      if (frame.current) return;
      frame.current = requestAnimationFrame(() => {
        frame.current = 0;
        syncRange();
      });
    }, [syncRange, onHoverSha]);
    useEffect(() => () => cancelAnimationFrame(frame.current), []);
    useLayoutEffect(syncRange, [syncRange, offsets, viewport]);
    useLayoutEffect(() => {
      const el = scrollRef.current;
      if (!el) return;
      const ro = new ResizeObserver(() => setViewport(el.clientHeight));
      ro.observe(el);
      return () => ro.disconnect();
    }, []);

    return (
      <nav className="left-panel" aria-label={t("graph.branchList.aria.panel")} onMouseLeave={() => onHoverSha(null)}>
        <div className="lp-head">
          <span className="dim small">
            {tn("graph.branchList.status.shown", { n: <strong>{props.shownCommits}</strong> })}
            {soloed.size > 0 && <span className="lp-status"> · Solo {soloed.size}</span>}
            {hidden.size > 0 && <span className="lp-status"> · {t("graph.branchList.status.hidden", { n: hidden.size })}</span>}
          </span>
          <input
            ref={filterRef}
            className="input small-input"
            placeholder={t("graph.branchList.placeholder.filter")}
            value={filter}
            onChange={(e) => props.onFilter(e.target.value)}
            onKeyDown={(e) => e.key === "Escape" && props.onFilter("")}
          />
        </div>
        <div className="lp-scroll" ref={scrollRef} onScroll={onScroll}>
          <ul className="lp-tree" role="tree" style={{ height: offsets.total }}>
            {rows.slice(range.start, range.end).map((row, i) => {
              const full = fullNameOf(row);
              return (
                <RefRow
                  key={row.key}
                  row={row}
                  top={offsets.tops[range.start + i]}
                  dim={!!full && hidden.has(full)}
                  soloed={!!full && soloed.has(full)}
                  canAddRemote={row.kind === "section" && row.key === "remote" && refs?.remoteNames.length === 0}
                  acts={acts}
                  text={rowText}
                />
              );
            })}
          </ul>
        </div>
        {props.github}
      </nav>
    );
  }),
);
