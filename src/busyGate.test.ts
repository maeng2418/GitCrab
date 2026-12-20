import { describe, expect, it } from "vitest";
import { createBusyGate, runGuarded } from "./busyGate";

describe("busy gate", () => {
  it("rejects a second call while the first is pending, without touching the busy label", async () => {
    const gate = createBusyGate();
    let busy: string | null = null;
    let release!: () => void;
    // The first operation starts synchronously up to its await, like a git call in flight.
    const first = runGuarded(
      gate,
      async () => {
        busy = "push";
        await new Promise<void>((r) => (release = r));
        busy = null; // the operation's own cleanup
        return "first";
      },
      () => "rejected",
    );
    expect(busy).toBe("push");
    const second = await runGuarded(
      gate,
      async () => {
        busy = null;
        return "second";
      },
      () => "rejected",
    );
    expect(second).toBe("rejected");
    // The refusal neither ran the operation nor cleared the label of the one in flight.
    expect(busy).toBe("push");
    expect(gate.held()).toBe(true);
    release();
    expect(await first).toBe("first");
    expect(busy).toBeNull();
    expect(gate.held()).toBe(false);
  });

  it("runs a sequential second call after the first resolves (push after commit)", async () => {
    const gate = createBusyGate();
    const order: string[] = [];
    const commit = await runGuarded(
      gate,
      async () => {
        order.push("commit");
        return true;
      },
      () => false,
    );
    const push = await runGuarded(
      gate,
      async () => {
        order.push("push");
        return true;
      },
      () => false,
    );
    expect(commit).toBe(true);
    expect(push).toBe(true);
    expect(order).toEqual(["commit", "push"]);
  });

  it("releases the gate when the operation throws", async () => {
    const gate = createBusyGate();
    await expect(
      runGuarded(
        gate,
        async () => {
          throw new Error("git failed");
        },
        () => "rejected",
      ),
    ).rejects.toThrow("git failed");
    expect(gate.held()).toBe(false);
    expect(gate.tryEnter()).toBe(true);
  });
});
