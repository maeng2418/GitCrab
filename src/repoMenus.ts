import type { MenuItem } from "./components/ContextMenu";
import type { Action, GraphRow, LocalBranch, Outcome, RefLabel, RemoteBranch, ResetMode, Stash, Tag } from "./types";

export type RunResult = { ok: true; outcome: Outcome } | { ok: false; error: string };

interface DialogsLike {
  confirm: (o: { title: string; message?: string; confirmLabel?: string; danger?: boolean }) => Promise<boolean>;
  prompt: (o: {
    title: string;
    label?: string;
    initial?: string;
    placeholder?: string;
    confirmLabel?: string;
    multiline?: boolean;
  }) => Promise<string | null>;
}

export interface MenuContext {
  /** Checked-out branch, or null when HEAD is detached. */
  current: string | null;
  head: string | null;
  run: (action: Action, opts?: { silent?: boolean }) => Promise<RunResult>;
  dialogs: DialogsLike;
  copy: (text: string, what: string) => void;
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
        title: "브랜치 만들기",
        label: `시작 지점: ${startLabel}`,
        placeholder: "feature/my-branch",
        confirmLabel: "만들고 체크아웃",
      });
      if (name) await run({ type: "createBranch", name, start, checkout: true });
    },
    async renameBranch(old: string) {
      const name = (await dialogs.prompt({ title: "브랜치 이름 바꾸기", label: `현재 이름: ${old}`, initial: old, confirmLabel: "이름 바꾸기" }))?.trim();
      if (name && name !== old) await run({ type: "renameBranch", old, new: name });
    },
    async deleteBranch(name: string) {
      if (!(await dialogs.confirm({ title: `${name} 브랜치를 삭제할까요?`, confirmLabel: "삭제", danger: true }))) return;
      const res = await run({ type: "deleteBranch", name, force: false }, { silent: true });
      if (res.ok) return;
      if (res.error.includes("not fully merged")) {
        const force = await dialogs.confirm({
          title: `${name}에 머지되지 않은 커밋이 있습니다`,
          message: "강제로 삭제하면 다른 브랜치에서 참조하지 않는 커밋을 잃을 수 있습니다.",
          confirmLabel: "강제 삭제",
          danger: true,
        });
        if (force) await run({ type: "deleteBranch", name, force: true });
      } else {
        await run({ type: "deleteBranch", name, force: false });
      }
    },
    async deleteRemoteBranch(remote: string, branch: string) {
      const ok = await dialogs.confirm({
        title: `원격 브랜치 ${remote}/${branch}를 삭제할까요?`,
        message: "원격 저장소에서 브랜치가 삭제되어 다른 사람에게도 영향을 줍니다.",
        confirmLabel: "원격에서 삭제",
        danger: true,
      });
      if (ok) await run({ type: "deleteRemoteBranch", remote, branch });
    },
    async reset(target: string, label: string, mode: ResetMode) {
      if (mode === "hard") {
        const ok = await dialogs.confirm({
          title: `${label}(으)로 hard 리셋할까요?`,
          message: "커밋되지 않은 변경 사항이 모두 사라집니다.",
          confirmLabel: "Hard 리셋",
          danger: true,
        });
        if (!ok) return;
      }
      await run({ type: "reset", target, mode });
    },
    async createTag(target: string, annotated: boolean) {
      const name = await dialogs.prompt({ title: annotated ? "주석 태그 만들기" : "태그 만들기", placeholder: "v1.0.0", confirmLabel: "다음" });
      if (!name) return;
      let message: string | null = null;
      if (annotated) {
        message = await dialogs.prompt({ title: `${name} 태그 메시지`, multiline: true, confirmLabel: "태그 만들기" });
        if (message === null) return;
      }
      await run({ type: "createTag", name, target, message });
    },
    async deleteTag(name: string) {
      if (await dialogs.confirm({ title: `태그 ${name}을(를) 삭제할까요?`, confirmLabel: "삭제", danger: true })) {
        await run({ type: "deleteTag", name });
      }
    },
    async stashSave() {
      const message = await dialogs.prompt({ title: "변경 사항 stash", placeholder: "메시지 (선택)", confirmLabel: "Stash" });
      if (message !== null) await run({ type: "stashSave", message: message || null });
    },
    async stashDrop(stash: Stash) {
      const ok = await dialogs.confirm({
        title: "stash를 삭제할까요?",
        message: `"${stash.message}" — 되돌릴 수 없습니다.`,
        confirmLabel: "삭제",
        danger: true,
      });
      if (ok) await run({ type: "stashDrop", index: stash.index });
    },
  };
}

function resetSubmenu(ctx: MenuContext, target: string, label: string): MenuItem[] {
  const f = flows(ctx);
  return [
    { label: "Soft — 모든 변경 유지", onClick: () => void f.reset(target, label, "soft") },
    { label: "Mixed — 작업 파일 유지, 인덱스 초기화", onClick: () => void f.reset(target, label, "mixed") },
    { label: "Hard — 모든 변경 버리기", danger: true, onClick: () => void f.reset(target, label, "hard") },
  ];
}

function visibilityItems(ctx: MenuContext, fullName: string, name: string): MenuItem[] {
  return [
    { label: ctx.isSoloed(fullName) ? `${name} solo 해제` : `${name}만 보기 (Solo)`, onClick: () => ctx.toggleSolo(fullName) },
    { label: ctx.isHidden(fullName) ? `${name} 그래프에 표시` : `${name} 그래프에서 숨기기`, onClick: () => ctx.toggleHidden(fullName) },
  ];
}

/** Merge/rebase entries for a ref other than the checked-out branch. */
function integrateItems(ctx: MenuContext, target: string): MenuItem[] {
  if (!ctx.current || target === ctx.current) return [];
  return [
    { label: `${target} → ${ctx.current} 머지`, onClick: () => void ctx.run({ type: "merge", target }) },
    { label: `${ctx.current} 브랜치를 ${target} 위로 리베이스`, onClick: () => void ctx.run({ type: "rebase", onto: target }) },
  ];
}

export function commitMenu(ctx: MenuContext, row: GraphRow, onStageAll: () => void, onUnstageAll: () => void): MenuItem[] {
  const f = flows(ctx);
  if (row.isWip) {
    return [
      { label: "모든 변경 stash", onClick: () => void f.stashSave() },
      "separator",
      { label: "모두 스테이징", hint: "⌘⇧S", onClick: onStageAll },
      { label: "모두 언스테이징", hint: "⌘⇧U", onClick: onUnstageAll },
    ];
  }
  const locals = row.refs.filter((r) => r.kind === "local");
  const remotes = row.refs.filter((r) => r.kind === "remote");
  const firstRef: RefLabel | undefined = row.refs.find((r) => !r.isHead) ?? row.refs[0];
  const label = firstRef?.name ?? short(row.sha);

  return [
    ...locals.filter((b) => !b.isHead).map((b) => ({ label: `${b.name} 체크아웃`, onClick: () => void ctx.run({ type: "checkout", target: b.name }) })),
    ...remotes.map((r) => {
      const [remote, ...rest] = r.name.split("/");
      return { label: `${r.name} 체크아웃`, onClick: () => void ctx.run({ type: "checkoutRemote", remote, branch: rest.join("/") }) };
    }),
    ...(firstRef && !firstRef.isHead ? integrateItems(ctx, firstRef.name) : []),
    ...(!firstRef && ctx.current && row.sha !== ctx.head
      ? [{ label: `${ctx.current} 브랜치를 이 커밋 위로 리베이스`, onClick: () => void ctx.run({ type: "rebase", onto: row.sha }) }]
      : []),
    "separator",
    { label: "이 커밋 체크아웃 (detached)", onClick: () => void ctx.run({ type: "checkout", target: row.sha }) },
    { label: "여기서 브랜치 만들기", hint: "⌘B", onClick: () => void f.createBranch(row.sha, label) },
    ...locals.map((b) => ({ label: `${b.name} 이름 바꾸기`, onClick: () => void f.renameBranch(b.name) })),
    ...(row.sha !== ctx.head ? [{ label: "커밋 체리픽", onClick: () => void ctx.run({ type: "cherryPick", sha: row.sha }) }] : []),
    ...(ctx.current ? [{ label: `${ctx.current} 브랜치를 이 커밋으로 리셋`, submenu: resetSubmenu(ctx, row.sha, short(row.sha)) }] : []),
    ...(ctx.current && row.sha !== ctx.head
      ? [{ label: `${ctx.current} 브랜치를 여기서부터 인터랙티브 리베이스`, onClick: () => ctx.interactiveRebase(row.sha) }]
      : []),
    { label: "커밋 되돌리기 (revert)", onClick: () => void ctx.run({ type: "revert", sha: row.sha }) },
    "separator",
    ...locals.filter((b) => !b.isHead).map((b) => ({ label: `${b.name} 삭제`, danger: true, onClick: () => void f.deleteBranch(b.name) })),
    "separator",
    { label: "커밋 SHA 복사", onClick: () => ctx.copy(row.sha, "커밋 SHA") },
    ...(firstRef ? [{ label: "브랜치 이름 복사", onClick: () => ctx.copy(firstRef.name, "브랜치 이름") }] : []),
    "separator",
    ...(firstRef ? visibilityItems(ctx, firstRef.fullName, firstRef.name) : []),
    "separator",
    { label: "여기에 태그 만들기", onClick: () => void f.createTag(row.sha, false) },
    { label: "여기에 주석 태그 만들기", onClick: () => void f.createTag(row.sha, true) },
  ];
}

export function localBranchMenu(ctx: MenuContext, b: LocalBranch): MenuItem[] {
  const f = flows(ctx);
  const full = `refs/heads/${b.name}`;
  return [
    ...(!b.isHead ? [{ label: `${b.name} 체크아웃`, onClick: () => void ctx.run({ type: "checkout", target: b.name }) }] : []),
    ...integrateItems(ctx, b.name),
    ...(b.isHead
      ? [
          { label: "Pull", onClick: () => void ctx.run({ type: "pull", mode: "merge" }) },
          { label: b.upstream ? `Push → ${b.upstream}` : "Push (upstream 설정)", onClick: () => void ctx.run({ type: "push" }) },
        ]
      : []),
    "separator",
    { label: "여기서 브랜치 만들기", onClick: () => void f.createBranch(b.name, b.name) },
    { label: `${b.name} 이름 바꾸기`, onClick: () => void f.renameBranch(b.name) },
    ...(!b.isHead ? [{ label: `${b.name} 삭제`, danger: true, onClick: () => void f.deleteBranch(b.name) }] : []),
    "separator",
    { label: "브랜치 이름 복사", onClick: () => ctx.copy(b.name, "브랜치 이름") },
    { label: "커밋 SHA 복사", onClick: () => ctx.copy(b.sha, "커밋 SHA") },
    "separator",
    ...visibilityItems(ctx, full, b.name),
  ];
}

export function remoteBranchMenu(ctx: MenuContext, r: RemoteBranch): MenuItem[] {
  const f = flows(ctx);
  return [
    { label: `${r.name} 체크아웃`, onClick: () => void ctx.run({ type: "checkoutRemote", remote: r.remote, branch: r.branch }) },
    ...integrateItems(ctx, r.name),
    "separator",
    { label: "여기서 브랜치 만들기", onClick: () => void f.createBranch(r.name, r.name) },
    { label: `${r.name} 원격에서 삭제`, danger: true, onClick: () => void f.deleteRemoteBranch(r.remote, r.branch) },
    "separator",
    { label: "브랜치 이름 복사", onClick: () => ctx.copy(r.name, "브랜치 이름") },
    "separator",
    ...visibilityItems(ctx, `refs/remotes/${r.name}`, r.name),
  ];
}

export function tagMenu(ctx: MenuContext, t: Tag): MenuItem[] {
  const f = flows(ctx);
  return [
    { label: `${t.name} 커밋 체크아웃 (detached)`, onClick: () => void ctx.run({ type: "checkout", target: `refs/tags/${t.name}` }) },
    ...integrateItems(ctx, t.name),
    { label: "여기서 브랜치 만들기", onClick: () => void f.createBranch(t.name, t.name) },
    "separator",
    { label: `태그 ${t.name} 삭제`, danger: true, onClick: () => void f.deleteTag(t.name) },
    { label: "태그 이름 복사", onClick: () => ctx.copy(t.name, "태그 이름") },
    "separator",
    ...visibilityItems(ctx, `refs/tags/${t.name}`, t.name),
  ];
}

export function stashMenu(ctx: MenuContext, s: Stash): MenuItem[] {
  const f = flows(ctx);
  return [
    { label: "Stash 적용 (apply)", onClick: () => void ctx.run({ type: "stashApply", index: s.index }) },
    { label: "Stash pop", onClick: () => void ctx.run({ type: "stashPop", index: s.index }) },
    "separator",
    { label: "Stash 삭제", danger: true, onClick: () => void f.stashDrop(s) },
  ];
}
