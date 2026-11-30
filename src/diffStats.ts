/** File-change counts in GitKraken's four buckets (modified, added, deleted, renamed). */
export interface DiffStats {
  modified: number;
  added: number;
  deleted: number;
  renamed: number;
}

export type DiffKind = keyof DiffStats;

/** Maps a git status letter to its bucket. Conflicts and type changes count as modified. */
export function diffKind(status: string): DiffKind | null {
  switch (status) {
    case "M":
    case "T":
    case "U":
      return "modified";
    case "A":
    case "C":
    case "?":
    case "N":
      return "added";
    case "D":
      return "deleted";
    case "R":
      return "renamed";
    default:
      return null;
  }
}

export function countDiffStats(statuses: Iterable<string>): DiffStats {
  const stats: DiffStats = { modified: 0, added: 0, deleted: 0, renamed: 0 };
  for (const s of statuses) {
    const kind = diffKind(s);
    if (kind) stats[kind]++;
  }
  return stats;
}

export const hasChanges = (s: DiffStats) => s.modified + s.added + s.deleted + s.renamed > 0;
