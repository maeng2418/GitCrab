/** Serializes git operations: one at a time. The gate is synchronous — unlike the busy state
 * (a ref assigned during render, still stale right after setBusy(null)), it is free the instant
 * an operation's finally releases it, so a sequential follow-up (push after commit) starts normally. */
export interface BusyGate {
  /** Takes the gate; false when another operation already holds it. */
  tryEnter(): boolean;
  /** Releases the gate; call from the operation's finally. */
  exit(): void;
  /** Whether an operation holds the gate right now. */
  held(): boolean;
}

export function createBusyGate(): BusyGate {
  let held = false;
  return {
    tryEnter: () => {
      if (held) return false;
      held = true;
      return true;
    },
    exit: () => {
      held = false;
    },
    held: () => held,
  };
}

/** Runs op under the gate. When another operation holds it, nothing runs and no state is
 * touched: onBusy reports the refusal (a toast, a false result) instead. */
export async function runGuarded<T>(gate: BusyGate, op: () => Promise<T>, onBusy: () => T): Promise<T> {
  if (!gate.tryEnter()) return onBusy();
  try {
    return await op();
  } finally {
    gate.exit();
  }
}
