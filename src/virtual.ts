export interface Range {
  start: number;
  /** Exclusive. */
  end: number;
}

/** Window of rows to mount; both ends snap outward to multiples of `step`. */
export function visibleRange(scrollTop: number, viewport: number, count: number, rowHeight: number, overscan: number, step: number): Range {
  const first = Math.floor(scrollTop / rowHeight) - overscan;
  const last = Math.ceil((scrollTop + viewport) / rowHeight) + overscan;
  const start = Math.floor(first / step) * step;
  const end = Math.ceil(last / step) * step;
  return { start: Math.min(Math.max(0, start), count), end: Math.min(Math.max(0, end), count) };
}

export function sameRange(a: Range, b: Range): boolean {
  return a.start === b.start && a.end === b.end;
}
