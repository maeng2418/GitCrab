import type { RefLabel } from "./types";

/** One chip per branch name: a local branch and its remote counterparts share a chip. */
export interface ChipGroup {
  label: string;
  local?: RefLabel;
  remotes: RefLabel[];
  tag?: RefLabel;
  isHead: boolean;
}

const remoteBranch = (r: RefLabel) => r.fullName.replace(/^refs\/remotes\/[^/]+\//, "");
export const remoteName = (r: RefLabel) => r.fullName.split("/")[2] ?? r.name;

export function groupRefs(refs: RefLabel[]): ChipGroup[] {
  const remotes = refs.filter((r) => r.kind === "remote");
  const used = new Set<RefLabel>();
  const groups: ChipGroup[] = [];
  for (const l of refs.filter((r) => r.kind === "local")) {
    const twins = remotes.filter((r) => remoteBranch(r) === l.name);
    twins.forEach((t) => used.add(t));
    groups.push({ label: l.name, local: l, remotes: twins, isHead: l.isHead });
  }
  for (const r of remotes) if (!used.has(r)) groups.push({ label: r.name, remotes: [r], isHead: false });
  for (const t of refs.filter((r) => r.kind === "tag")) groups.push({ label: t.name, tag: t, remotes: [], isHead: false });
  return groups;
}
