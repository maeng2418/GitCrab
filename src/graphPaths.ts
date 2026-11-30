export interface RowPath {
  color: number;
  dashed: boolean;
  d: string;
}

/**
 * One path per (color % palette, dashed). Bottom-half segments are dashed when `wip`.
 * `segments` is a flat list of quads: from, to, top (1 = top half), color.
 */
export function rowPaths(
  segments: readonly number[],
  lane: number,
  lanePad: number,
  rowHeight: number,
  palette: number,
  wip: boolean,
): RowPath[] {
  const mid = rowHeight / 2;
  const byKey = new Map<number, RowPath>();
  const out: RowPath[] = [];
  for (let i = 0; i + 3 < segments.length; i += 4) {
    const x1 = lanePad + segments[i] * lane;
    const x2 = lanePad + segments[i + 1] * lane;
    const top = segments[i + 2] === 1;
    const color = segments[i + 3] % palette;
    const dashed = wip && !top;
    const [y1, y2] = top ? [0, mid] : [mid, rowHeight];
    const d =
      x1 === x2 ? `M${x1} ${y1}L${x2} ${y2}` : `M${x1} ${y1}C${x1} ${(y1 + y2) / 2} ${x2} ${(y1 + y2) / 2} ${x2} ${y2}`;
    const key = color * 2 + (dashed ? 1 : 0);
    const existing = byKey.get(key);
    if (existing) existing.d += d;
    else {
      const p = { color, dashed, d };
      byKey.set(key, p);
      out.push(p);
    }
  }
  return out;
}
