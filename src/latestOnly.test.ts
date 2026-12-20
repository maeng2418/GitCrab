import { describe, expect, it } from "vitest";
import { latestOnly } from "./latestOnly";

/** One guarded call: take a ticket, await the request, apply only while the ticket is newest. */
async function call(gate: ReturnType<typeof latestOnly>, name: string, request: Promise<void>, applied: string[]) {
  const ticket = gate.take();
  await request;
  if (gate.isLatest(ticket)) applied.push(name);
}

describe("latestOnly", () => {
  it("drops the older result when two promises resolve in reverse order", async () => {
    const gate = latestOnly();
    const applied: string[] = [];
    let releaseOld!: () => void;
    let releaseNew!: () => void;
    const old = call(gate, "old", new Promise<void>((r) => (releaseOld = r)), applied);
    const newer = call(gate, "new", new Promise<void>((r) => (releaseNew = r)), applied);
    releaseNew();
    await newer;
    releaseOld();
    await old;
    expect(applied).toEqual(["new"]);
  });

  it("lets sequential calls apply normally", async () => {
    const gate = latestOnly();
    const applied: string[] = [];
    await call(gate, "first", Promise.resolve(), applied);
    await call(gate, "second", Promise.resolve(), applied);
    expect(applied).toEqual(["first", "second"]);
  });

  it("lets only the latest call run its cleanup", async () => {
    const gate = latestOnly();
    let loadingMore = true;
    let releaseOld!: () => void;
    const older = (async () => {
      const ticket = gate.take();
      await new Promise<void>((r) => (releaseOld = r));
      if (gate.isLatest(ticket)) loadingMore = false;
    })();
    const newer = (async () => {
      const ticket = gate.take();
      if (gate.isLatest(ticket)) loadingMore = false;
    })();
    await newer;
    expect(loadingMore).toBe(false);
    loadingMore = true;
    releaseOld();
    await older;
    // The superseded call's cleanup must not touch the newer call's state.
    expect(loadingMore).toBe(true);
  });

  it("supersedes the previous ticket as soon as a new one is taken", () => {
    const gate = latestOnly();
    const first = gate.take();
    expect(gate.isLatest(first)).toBe(true);
    const second = gate.take();
    expect(gate.isLatest(first)).toBe(false);
    expect(gate.isLatest(second)).toBe(true);
  });
});
