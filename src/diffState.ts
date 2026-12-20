import type { DiffTarget, FileDiff } from "./types";

/** Whether two targets show the same file's diff: kind, path, staged flag and sha. The file's
 * status is not part of the identity — the follow effect refreshes it while the same diff stays. */
export function sameDiffTarget(a: DiffTarget | null, b: DiffTarget | null): boolean {
  if (a === b) return true;
  if (!a || !b || a.kind !== b.kind) return false;
  if (a.kind === "working" && b.kind === "working") return a.file.path === b.file.path && a.staged === b.staged;
  if (a.kind === "commit" && b.kind === "commit") return a.sha === b.sha && a.file.path === b.file.path;
  return false;
}

export type DiffLoad = { ok: true; diff: FileDiff } | { ok: false };

/** What the panel shows after a load attempt for nextTarget while prevTarget's diff (current)
 * is on screen: a success shows the loaded diff; a failure keeps the current diff only for the
 * same target — a new target's failed load must not leave the previous file's hunks under the
 * new header. */
export function nextDiffState(prevTarget: DiffTarget | null, nextTarget: DiffTarget | null, result: DiffLoad, current: FileDiff | null): FileDiff | null {
  if (result.ok) return result.diff;
  return sameDiffTarget(prevTarget, nextTarget) ? current : null;
}
