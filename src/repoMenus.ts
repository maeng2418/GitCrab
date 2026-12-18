import type { MenuItem } from "./components/ContextMenu";
import { t } from "./i18n";
import type { Action, GraphRow, LocalBranch, Outcome, RefLabel, RemoteBranch, ResetMode, Stash, Tag } from "./types";

export type RunResult = { ok: true; outcome: Outcome } | { ok: false; error: string };

export interface DialogsLike {
  confirm: (o: { title: string; message?: string; confirmLabel?: string; danger?: boolean }) => Promise<boolean>;
  prompt: (o: {
    title: string;
    label?: string;
    initial?: string;
    placeholder?: string;
    confirmLabel?: string;
    multiline?: boolean;
    allowEmpty?: boolean;
  }) => Promise<string | null>;
}

export interface MenuContext {
  /** Checked-out branch, or null when HEAD is detached. */
  current: string | null;
  head: string | null;
  run: (action: Action, opts?: { silent?: boolean }) => Promise<RunResult>;
  dialogs: DialogsLike;
  /** Copies `text` and shows `message`. */
  copy: (text: string, message: string) => void;
  isSoloed: (fullName: string) => boolean;
  isHidden: (fullName: string) => boolean;
  toggleSolo: (fullName: string) => void;
  toggleHidden: (fullName: string) => void;
  /** Opens the interactive rebase editor for commits after `base`. */
  interactiveRebase: (base: string) => void;
}

const short = (sha: string) => sha.slice(0, 7);

/** Multi-step flows shared by menus, toolbar buttons and shortcuts. */
export function flows(ctx: MenuContext) {
  const { run, dialogs } = ctx;
  return {
    async createBranch(start: string, startLabel: string) {
      const name = await dialogs.prompt({
        title: t("menu.branch.title.create"),
        label: t("menu.branch.label.startPoint", { start: startLabel }),
        placeholder: "feature/my-branch",
        confirmLabel: t("menu.branch.action.createAndCheckout"),
      });
      if (name) await run({ type: "createBranch", name, start, checkout: true });
    },
    async renameBranch(old: string) {
      const name = (
        await dialogs.prompt({
          title: t("menu.branch.title.rename"),
          label: t("menu.branch.label.currentName", { name: old }),
          initial: old,
          confirmLabel: t("menu.branch.action.renameConfirm"),
        })
      )?.trim();
      if (name && name !== old) await run({ type: "renameBranch", old, new: name });
    },
    async deleteBranch(name: string) {
      if (!(await dialogs.confirm({ title: t("menu.branch.confirm.delete", { branch: name }), confirmLabel: t("common.ui.action.delete"), danger: true }))) return;
      const res = await run({ type: "deleteBranch", name, force: false }, { silent: true });
      if (res.ok) return;
      if (res.error.includes("not fully merged")) {
        const force = await dialogs.confirm({
          title: t("menu.branch.confirm.forceDelete", { branch: name }),
          message: t("menu.branch.help.forceDelete"),
          confirmLabel: t("menu.branch.action.forceDelete"),
          danger: true,
        });
        if (force) await run({ type: "deleteBranch", name, force: true });
      } else {
        await run({ type: "deleteBranch", name, force: false });
      }
    },
    async deleteRemoteBranch(remote: string, branch: string) {
      const ok = await dialogs.confirm({
        title: t("menu.remoteBranch.confirm.delete", { branch: `${remote}/${branch}` }),
        message: t("menu.remoteBranch.help.delete"),
        confirmLabel: t("menu.remoteBranch.action.deleteConfirm"),
        danger: true,
      });
      if (ok) await run({ type: "deleteRemoteBranch", remote, branch });
    },
    async reset(target: string, label: string, mode: ResetMode) {
      if (mode === "hard") {
        const ok = await dialogs.confirm({
          title: t("menu.reset.confirm.hard", { target: label }),
          message: t("menu.reset.help.hard"),
          confirmLabel: t("menu.reset.action.hard"),
          danger: true,
        });
        if (!ok) return;
      }
      await run({ type: "reset", target, mode });
    },
    async createTag(target: string, annotated: boolean) {
      const name = await dialogs.prompt({
        title: annotated ? t("menu.tag.title.createAnnotated") : t("menu.tag.title.create"),
        placeholder: "v1.0.0",
        confirmLabel: t("menu.tag.action.next"),
      });
      if (!name) return;
      let message: string | null = null;
      if (annotated) {
        message = await dialogs.prompt({ title: t("menu.tag.title.message", { tag: name }), multiline: true, confirmLabel: t("menu.tag.action.create") });
        if (message === null) return;
      }
      await run({ type: "createTag", name, target, message });
    },
    async deleteTag(name: string) {
      if (await dialogs.confirm({ title: t("menu.tag.confirm.delete", { tag: name }), confirmLabel: t("common.ui.action.delete"), danger: true })) {
        await run({ type: "deleteTag", name });
      }
    },
    async stashSave() {
      const message = await dialogs.prompt({ title: t("menu.stash.title.save"), placeholder: t("menu.stash.placeholder.message"), confirmLabel: "Stash", allowEmpty: true });
      if (message !== null) await run({ type: "stashSave", message: message || null });
    },
    async stashDrop(stash: Stash) {
      const ok = await dialogs.confirm({
        title: t("menu.stash.confirm.drop"),
        message: t("menu.stash.help.drop", { message: stash.message }),
        confirmLabel: t("common.ui.action.delete"),
        danger: true,
      });
      if (ok) await run({ type: "stashDrop", index: stash.index });
    },
  };
}

function resetSubmenu(ctx: MenuContext, target: string, label: string): MenuItem[] {
  const f = flows(ctx);
  return [
    { label: t("menu.reset.option.soft"), onClick: () => void f.reset(target, label, "soft") },
    { label: t("menu.reset.option.mixed"), onClick: () => void f.reset(target, label, "mixed") },
    { label: t("menu.reset.option.hard"), danger: true, onClick: () => void f.reset(target, label, "hard") },
  ];
}

function visibilityItems(ctx: MenuContext, fullName: string, name: string): MenuItem[] {
  return [
    { label: ctx.isSoloed(fullName) ? t("menu.ref.action.unsolo", { ref: name }) : t("menu.ref.action.solo", { ref: name }), onClick: () => ctx.toggleSolo(fullName) },
    { label: ctx.isHidden(fullName) ? t("menu.ref.action.show", { ref: name }) : t("menu.ref.action.hide", { ref: name }), onClick: () => ctx.toggleHidden(fullName) },
  ];
}

/** Merge/rebase entries for a ref other than the checked-out branch. */
function integrateItems(ctx: MenuContext, target: string): MenuItem[] {
  if (!ctx.current || target === ctx.current) return [];
  return [
    { label: t("menu.ref.action.merge", { target, current: ctx.current }), onClick: () => void ctx.run({ type: "merge", target }) },
    { label: t("menu.ref.action.rebaseOnto", { current: ctx.current, target }), onClick: () => void ctx.run({ type: "rebase", onto: target }) },
  ];
}

export function commitMenu(ctx: MenuContext, row: GraphRow, onStageAll: () => void, onUnstageAll: () => void): MenuItem[] {
  const f = flows(ctx);
  if (row.isWip) {
    return [
      { label: t("menu.wip.action.stashAll"), onClick: () => void f.stashSave() },
      "separator",
      { label: t("menu.wip.action.stageAll"), hint: "⌘⇧S", onClick: onStageAll },
      { label: t("menu.wip.action.unstageAll"), hint: "⌘⇧U", onClick: onUnstageAll },
    ];
  }
  const locals = row.refs.filter((r) => r.kind === "local");
  const remotes = row.refs.filter((r) => r.kind === "remote");
  const firstRef: RefLabel | undefined = row.refs.find((r) => !r.isHead) ?? row.refs[0];
  const label = firstRef?.name ?? short(row.sha);

  return [
    ...locals
      .filter((b) => !b.isHead)
      .map((b) => ({ label: t("menu.branch.action.checkout", { branch: b.name }), onClick: () => void ctx.run({ type: "checkout", target: b.name }) })),
    ...remotes.map((r) => {
      // A slash-less name belongs to no remote; the backend checks it out by its full ref.
      const slash = r.name.indexOf("/");
      const remote = slash === -1 ? "" : r.name.slice(0, slash);
      const branch = slash === -1 ? r.name : r.name.slice(slash + 1);
      return { label: t("menu.branch.action.checkout", { branch: r.name }), onClick: () => void ctx.run({ type: "checkoutRemote", remote, branch }) };
    }),
    ...(firstRef && !firstRef.isHead ? integrateItems(ctx, firstRef.name) : []),
    ...(!firstRef && ctx.current && row.sha !== ctx.head
      ? [{ label: t("menu.commit.action.rebaseOnto", { current: ctx.current }), onClick: () => void ctx.run({ type: "rebase", onto: row.sha }) }]
      : []),
    "separator",
    { label: t("menu.commit.action.checkout"), onClick: () => void ctx.run({ type: "checkout", target: row.sha }) },
    { label: t("menu.branch.action.createHere"), hint: "⌘B", onClick: () => void f.createBranch(row.sha, label) },
    ...locals.map((b) => ({ label: t("menu.branch.action.rename", { branch: b.name }), onClick: () => void f.renameBranch(b.name) })),
    ...(row.sha !== ctx.head ? [{ label: t("menu.commit.action.cherryPick"), onClick: () => void ctx.run({ type: "cherryPick", sha: row.sha }) }] : []),
    ...(ctx.current ? [{ label: t("menu.commit.action.resetTo", { current: ctx.current }), submenu: resetSubmenu(ctx, row.sha, short(row.sha)) }] : []),
    ...(ctx.current && row.sha !== ctx.head ? [{ label: t("menu.commit.action.interactiveRebase", { current: ctx.current }), onClick: () => ctx.interactiveRebase(row.sha) }] : []),
    { label: t("menu.commit.action.revert"), onClick: () => void ctx.run({ type: "revert", sha: row.sha }) },
    "separator",
    ...locals.filter((b) => !b.isHead).map((b) => ({ label: t("menu.branch.action.delete", { branch: b.name }), danger: true, onClick: () => void f.deleteBranch(b.name) })),
    "separator",
    { label: t("menu.commit.action.copySha"), onClick: () => ctx.copy(row.sha, t("menu.commit.message.shaCopied")) },
    ...(firstRef ? [{ label: t("menu.branch.action.copyName"), onClick: () => ctx.copy(firstRef.name, t("menu.branch.message.nameCopied")) }] : []),
    "separator",
    ...(firstRef ? visibilityItems(ctx, firstRef.fullName, firstRef.name) : []),
    "separator",
    { label: t("menu.tag.action.createHere"), onClick: () => void f.createTag(row.sha, false) },
    { label: t("menu.tag.action.createAnnotatedHere"), onClick: () => void f.createTag(row.sha, true) },
  ];
}

export function localBranchMenu(ctx: MenuContext, b: LocalBranch): MenuItem[] {
  const f = flows(ctx);
  const full = `refs/heads/${b.name}`;
  return [
    ...(!b.isHead ? [{ label: t("menu.branch.action.checkout", { branch: b.name }), onClick: () => void ctx.run({ type: "checkout", target: b.name }) }] : []),
    ...integrateItems(ctx, b.name),
    ...(b.isHead
      ? [
          { label: "Pull", onClick: () => void ctx.run({ type: "pull", mode: "merge" }) },
          // A branch tracking a differently named one is not pushed there (see push_target), so do not promise it.
          {
            label: !b.upstream ? t("menu.branch.action.pushSetUpstream") : b.upstream.endsWith(`/${b.name}`) ? `Push → ${b.upstream}` : "Push",
            onClick: () => void ctx.run({ type: "push" }),
          },
        ]
      : []),
    "separator",
    { label: t("menu.branch.action.createHere"), onClick: () => void f.createBranch(b.name, b.name) },
    { label: t("menu.branch.action.rename", { branch: b.name }), onClick: () => void f.renameBranch(b.name) },
    ...(!b.isHead ? [{ label: t("menu.branch.action.delete", { branch: b.name }), danger: true, onClick: () => void f.deleteBranch(b.name) }] : []),
    "separator",
    { label: t("menu.branch.action.copyName"), onClick: () => ctx.copy(b.name, t("menu.branch.message.nameCopied")) },
    { label: t("menu.commit.action.copySha"), onClick: () => ctx.copy(b.sha, t("menu.commit.message.shaCopied")) },
    "separator",
    ...visibilityItems(ctx, full, b.name),
  ];
}

export function remoteBranchMenu(ctx: MenuContext, r: RemoteBranch): MenuItem[] {
  const f = flows(ctx);
  return [
    { label: t("menu.branch.action.checkout", { branch: r.name }), onClick: () => void ctx.run({ type: "checkoutRemote", remote: r.remote, branch: r.branch }) },
    ...integrateItems(ctx, r.name),
    "separator",
    { label: t("menu.branch.action.createHere"), onClick: () => void f.createBranch(r.name, r.name) },
    { label: t("menu.remoteBranch.action.delete", { branch: r.name }), danger: true, onClick: () => void f.deleteRemoteBranch(r.remote, r.branch) },
    "separator",
    { label: t("menu.branch.action.copyName"), onClick: () => ctx.copy(r.name, t("menu.branch.message.nameCopied")) },
    "separator",
    ...visibilityItems(ctx, `refs/remotes/${r.name}`, r.name),
  ];
}

export function tagMenu(ctx: MenuContext, tag: Tag): MenuItem[] {
  const f = flows(ctx);
  return [
    { label: t("menu.tag.action.checkout", { tag: tag.name }), onClick: () => void ctx.run({ type: "checkout", target: `refs/tags/${tag.name}` }) },
    ...integrateItems(ctx, tag.name),
    { label: t("menu.branch.action.createHere"), onClick: () => void f.createBranch(tag.name, tag.name) },
    "separator",
    { label: t("menu.tag.action.delete", { tag: tag.name }), danger: true, onClick: () => void f.deleteTag(tag.name) },
    { label: t("menu.tag.action.copyName"), onClick: () => ctx.copy(tag.name, t("menu.tag.message.nameCopied")) },
    "separator",
    ...visibilityItems(ctx, `refs/tags/${tag.name}`, tag.name),
  ];
}

export function stashMenu(ctx: MenuContext, s: Stash): MenuItem[] {
  const f = flows(ctx);
  return [
    { label: t("menu.stash.action.apply"), onClick: () => void ctx.run({ type: "stashApply", index: s.index }) },
    { label: "Stash pop", onClick: () => void ctx.run({ type: "stashPop", index: s.index }) },
    "separator",
    { label: t("menu.stash.action.drop"), danger: true, onClick: () => void f.stashDrop(s) },
  ];
}
