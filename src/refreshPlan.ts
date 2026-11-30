import type { Fingerprint, Status } from "./types";

export type RefreshKind = "none" | "status" | "full";

/** Smallest refresh that covers the difference between two fingerprints. */
export function planRefresh(prev: Fingerprint | null, next: Fingerprint): RefreshKind {
  if (!prev || prev.refs !== next.refs) return "full";
  return prev.status === next.status ? "none" : "status";
}

const dirty = (s: Status) => s.staged.length + s.unstaged.length + s.conflicted.length > 0;

/** True when the working tree went clean <-> dirty, which adds or removes the WIP row in the graph. */
export function wipFlipped(prev: Status | null, next: Status): boolean {
  return !prev || dirty(prev) !== dirty(next);
}
