import { runState, type GhCheck, type GhReview } from "./github";

/** The latest verdict per reviewer, in submission order.
 * - A plain comment never replaces an approval or a change request; it only stands when the
 *   reviewer has no verdict yet.
 * - A DISMISSED review clears that reviewer's earlier verdict: it replaces the entry, counting
 *   as neither approval nor change request, and a later comment does not resurrect the old one.
 * - Deleted accounts (user: null) group as "ghost": two deleted reviewers collapse into one
 *   entry, the last one winning — the API shape carries no id to tell them apart.
 * - Pending reviews are ignored. */
export function latestVerdicts(reviews: GhReview[]): Map<string, string> {
  const verdicts = new Map<string, string>();
  for (const r of reviews) {
    if (r.state === "PENDING") continue;
    const login = r.user?.login ?? "ghost";
    if (r.state !== "COMMENTED" || !verdicts.has(login)) verdicts.set(login, r.state);
  }
  return verdicts;
}

/** Approvals and change requests among the latest verdicts; comments and dismissals count as neither. */
export function reviewCounts(verdicts: Map<string, string>): { approvals: number; changes: number } {
  let approvals = 0;
  let changes = 0;
  for (const s of verdicts.values()) {
    if (s === "APPROVED") approvals++;
    else if (s === "CHANGES_REQUESTED") changes++;
  }
  return { approvals, changes };
}

/** Failing and pending checks, on the same runState the Actions list uses. Cancelled, skipped
 * and neutral checks count as neither. */
export function checkSummary(checks: GhCheck[]): { failing: number; pending: number } {
  let failing = 0;
  let pending = 0;
  for (const c of checks) {
    const s = runState(c.status, c.conclusion);
    if (s === "failure") failing++;
    else if (s === "running" || s === "waiting") pending++;
  }
  return { failing, pending };
}
