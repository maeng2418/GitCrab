// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { isRateLimit, pollInterval, RATE_LIMIT_MARKER } from "./shared";

describe("pollInterval", () => {
  const runs = [{ status: "in_progress" }, { status: "completed" }];
  const base = (q: { state: { data: unknown } }) => ((q.state.data as { status: string }[] | null)?.some((r) => r.status !== "completed") ? 8000 : 60000);

  it("pauses on a rate-limit error", () => {
    expect(pollInterval(base, { state: { data: runs, error: new Error(`API rate limit exceeded${RATE_LIMIT_MARKER}`) } })).toBe(false);
    expect(pollInterval(60000, { state: { data: null, error: `paused${RATE_LIMIT_MARKER}` } })).toBe(false);
  });

  it("polls fast while a run is going, slow otherwise", () => {
    expect(pollInterval(base, { state: { data: runs, error: null } })).toBe(8000);
    expect(pollInterval(base, { state: { data: [{ status: "completed" }], error: null } })).toBe(60000);
    expect(pollInterval(60000, { state: { data: null, error: null } })).toBe(60000);
    expect(pollInterval(false, { state: { data: null, error: null } })).toBe(false);
  });

  it("keeps polling on other errors", () => {
    expect(pollInterval(base, { state: { data: runs, error: new Error("HTTP 404") } })).toBe(8000);
  });
});

describe("isRateLimit", () => {
  it("recognises the backend marker only", () => {
    expect(isRateLimit(`API rate limit exceeded${RATE_LIMIT_MARKER}`)).toBe(true);
    expect(isRateLimit("API rate limit exceeded")).toBe(false);
  });
});
