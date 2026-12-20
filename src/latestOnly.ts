/** Guards overlapping async calls: each call takes a ticket before its request, and only the
 * newest ticket may apply its result. A late response to an older call is dropped whole —
 * state, error reporting and cleanup alike — so the newest call's view of the world wins. */
export function latestOnly() {
  let seq = 0;
  return {
    /** Takes the next ticket, before starting the request. */
    take: () => ++seq,
    /** Whether the ticket is still the newest one. */
    isLatest: (ticket: number) => ticket === seq,
  };
}
