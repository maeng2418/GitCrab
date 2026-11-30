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

/** Variable-height window. `tops[i]` is row i's offset; binary search for the first visible row. */
export function visibleSlice(tops: readonly number[], heights: readonly number[], scrollTop: number, viewport: number, overscanPx: number): Range {
  const n = tops.length;
  const lo = scrollTop - overscanPx;
  const hi = scrollTop + viewport + overscanPx;
  // First row whose bottom edge is below `lo`.
  let a = 0;
  let b = n;
  while (a < b) {
    const mid = (a + b) >> 1;
    if (tops[mid] + heights[mid] > lo) b = mid;
    else a = mid + 1;
  }
  const start = a;
  // First row whose top edge is at or past `hi`.
  b = n;
  while (a < b) {
    const mid = (a + b) >> 1;
    if (tops[mid] >= hi) b = mid;
    else a = mid + 1;
  }
  return { start, end: a };
}
