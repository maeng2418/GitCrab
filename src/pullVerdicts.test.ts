import { describe, expect, it } from "vitest";
import type { GhCheck, GhReview } from "./github";
import { checkSummary, latestVerdicts, reviewCounts } from "./pullVerdicts";

let nextId = 1;
const review = (login: string | null, state: GhReview["state"]): GhReview => ({
  id: nextId++,
  user: login ? { login } : null,
  state,
  body: "",
  submitted_at: "",
});
const check = (status: string, conclusion: string | null): GhCheck => ({ id: nextId++, name: "c", status, conclusion });
const counts = (reviews: GhReview[]) => reviewCounts(latestVerdicts(reviews));

describe("latestVerdicts", () => {
  it("keeps an approval when a plain comment follows", () => {
    expect(counts([review("a", "APPROVED"), review("a", "COMMENTED")])).toEqual({ approvals: 1, changes: 0 });
  });

  it("lets a change request replace an approval", () => {
    expect(counts([review("a", "APPROVED"), review("a", "CHANGES_REQUESTED")])).toEqual({ approvals: 0, changes: 1 });
  });

  it("lets an approval replace a change request", () => {
    expect(counts([review("a", "CHANGES_REQUESTED"), review("a", "APPROVED")])).toEqual({ approvals: 1, changes: 0 });
  });

  it("ignores pending reviews", () => {
    expect(counts([review("a", "APPROVED"), review("a", "PENDING")])).toEqual({ approvals: 1, changes: 0 });
    expect(latestVerdicts([review("a", "PENDING")]).size).toBe(0);
  });

  it("a dismissed review clears the earlier verdict, and a comment does not resurrect it", () => {
    expect(counts([review("a", "APPROVED"), review("a", "DISMISSED")])).toEqual({ approvals: 0, changes: 0 });
    expect(counts([review("a", "CHANGES_REQUESTED"), review("a", "DISMISSED"), review("a", "COMMENTED")])).toEqual({ approvals: 0, changes: 0 });
    expect(latestVerdicts([review("a", "APPROVED"), review("a", "DISMISSED")]).get("a")).toBe("DISMISSED");
  });

  it("a comment-only reviewer stands as commented, and a later verdict replaces it", () => {
    expect(counts([review("a", "COMMENTED")])).toEqual({ approvals: 0, changes: 0 });
    expect(counts([review("a", "COMMENTED"), review("a", "APPROVED")])).toEqual({ approvals: 1, changes: 0 });
  });

  it("groups deleted accounts as one ghost, the last verdict winning", () => {
    const verdicts = latestVerdicts([review(null, "APPROVED"), review(null, "CHANGES_REQUESTED")]);
    expect(verdicts.size).toBe(1);
    expect(verdicts.get("ghost")).toBe("CHANGES_REQUESTED");
    expect(reviewCounts(verdicts)).toEqual({ approvals: 0, changes: 1 });
  });

  it("counts reviewers independently", () => {
    expect(counts([review("a", "APPROVED"), review("b", "CHANGES_REQUESTED"), review("c", "COMMENTED")])).toEqual({ approvals: 1, changes: 1 });
    expect(reviewCounts(new Map())).toEqual({ approvals: 0, changes: 0 });
  });
});

describe("checkSummary", () => {
  it("counts failing and pending among mixed conclusions", () => {
    const checks = [
      check("completed", "success"),
      check("completed", "failure"),
      check("in_progress", null),
      check("queued", null),
      check("completed", "skipped"),
      check("completed", "cancelled"),
      check("completed", "neutral"),
    ];
    expect(checkSummary(checks)).toEqual({ failing: 1, pending: 2 });
  });

  it("an empty list counts nothing", () => {
    expect(checkSummary([])).toEqual({ failing: 0, pending: 0 });
  });
});
