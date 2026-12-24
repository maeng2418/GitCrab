import { useMemo, type MouseEvent } from "react";
import { useContextMenu } from "../components/ContextMenu";
import type { Dialogs } from "../components/Dialogs";
import { commitMenu, flows, localBranchMenu, remoteBranchMenu, stashMenu, tagMenu, type MenuContext } from "../repoMenus";
import type { Graph, GraphRow, LocalBranch, RefLabel, Refs, RemoteBranch, Stash, Tag } from "../types";
import { useEvent } from "../useEvent";
import type { Notify } from "./useToasts";
import type { useVisibility } from "./useVisibility";

interface Options {
  graph: Graph | null;
  refs: Refs | null;
  run: MenuContext["run"];
  dialogs: Dialogs;
  notify: Notify;
  visibility: Pick<ReturnType<typeof useVisibility>, "soloed" | "hidden" | "toggleSolo" | "toggleHidden">;
  interactiveRebase: (base: string) => void;
}

/** Checkout and the context menus of commits, branches, tags and stashes. The callbacks never change identity. */
export function useRefMenus({ graph, refs, run, dialogs, notify, visibility, interactiveRebase }: Options) {
  const openMenu = useContextMenu();
  const { soloed, hidden, toggleSolo, toggleHidden } = visibility;
  const current = graph?.branch ?? null;
  const menuCtx: MenuContext = useMemo(
    () => ({
      current,
      head: graph?.head ?? null,
      run,
      dialogs,
      copy: (text, message) => {
        void navigator.clipboard.writeText(text);
        notify("info", message);
      },
      isSoloed: (r) => soloed.has(r),
      isHidden: (r) => hidden.has(r),
      toggleSolo,
      toggleHidden,
      interactiveRebase,
    }),
    [current, graph?.head, run, dialogs, notify, soloed, hidden, toggleSolo, toggleHidden, interactiveRebase],
  );
  const menuFlows = useMemo(() => flows(menuCtx), [menuCtx]);

  const onRowMenu = useEvent((e: MouseEvent, row: GraphRow, stageAll: () => void, unstageAll: () => void) => {
    // A stash row is not a commit to branch from or cherry-pick: it gets the stash actions.
    if (row.stash != null) openMenu(e, stashMenu(menuCtx, { index: row.stash, sha: row.sha, message: row.subject }));
    else openMenu(e, commitMenu(menuCtx, row, stageAll, unstageAll));
  });
  const onCheckoutLocal = useEvent((b: LocalBranch) => void run({ type: "checkout", target: b.name }));
  const onCheckoutRemote = useEvent((r: RemoteBranch) => void run({ type: "checkoutRemote", remote: r.remote, branch: r.branch }));
  const onLocalMenu = useEvent((e: MouseEvent, b: LocalBranch) => openMenu(e, localBranchMenu(menuCtx, b)));
  const onRemoteMenu = useEvent((e: MouseEvent, r: RemoteBranch) => openMenu(e, remoteBranchMenu(menuCtx, r)));
  const onTagMenu = useEvent((e: MouseEvent, t: Tag) => openMenu(e, tagMenu(menuCtx, t)));
  const onStashMenu = useEvent((e: MouseEvent, s: Stash) => openMenu(e, stashMenu(menuCtx, s)));
  const onToggleSolo = useEvent((full: string) => toggleSolo(full));
  const onToggleHidden = useEvent((full: string) => toggleHidden(full));
  const onRefDoubleClick = useEvent((ref: RefLabel) => {
    if (ref.kind === "local" && !ref.isHead) void run({ type: "checkout", target: ref.name });
    else if (ref.kind === "remote") {
      const r = refs?.remotes.find((x) => x.name === ref.name);
      if (r) void run({ type: "checkoutRemote", remote: r.remote, branch: r.branch });
    }
  });

  return { flows: menuFlows, onRowMenu, onCheckoutLocal, onCheckoutRemote, onLocalMenu, onRemoteMenu, onTagMenu, onStashMenu, onToggleSolo, onToggleHidden, onRefDoubleClick };
}
