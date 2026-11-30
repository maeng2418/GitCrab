export const POLL_FOCUSED_MS = 4000;
export const POLL_BLURRED_MS = 15000;

/** Milliseconds until the next poll, or null to stop polling until the window is visible again. */
export function pollDelay(state: { focused: boolean; hidden: boolean; lastMs: number }): number | null {
  if (state.hidden) return null;
  // Scale with the last poll's cost so slow repositories keep git under ~10% duty.
  return Math.max(state.focused ? POLL_FOCUSED_MS : POLL_BLURRED_MS, state.lastMs * 10);
}
