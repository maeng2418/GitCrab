/** Conflict-marker parsing for the in-app conflict editor. */

export interface ConflictSegment {
  kind: "conflict";
  /** Marker lines exactly as found, so an unresolved conflict is written back unchanged. */
  startMarker: string;
  baseMarker: string | null;
  endMarker: string;
  ours: string[];
  /** Present with merge.conflictStyle = diff3 / zdiff3. */
  base: string[] | null;
  theirs: string[];
  /** The text chosen or typed for this conflict (lines joined by "\n"); null while unresolved. */
  resolved: string | null;
}

export type Segment = { kind: "text"; lines: string[] } | ConflictSegment;

export interface ConflictDoc {
  /** Line ending of the file; every line is written back with it. */
  eol: "\n" | "\r\n";
  segments: Segment[];
}

const isMarker = (line: string, mark: string) => line === mark || line.startsWith(`${mark} `);

/** Text after a marker ("<<<<<<< HEAD" → "HEAD"). */
export const markerLabel = (marker: string) => marker.slice(8).trim();

/**
 * Splits a file into plain text and conflict blocks. Markers that never close are kept as text.
 * The final segment is always text; it holds the empty line that stands for a trailing newline.
 */
export function parseConflicts(text: string): ConflictDoc {
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const segments: Segment[] = [];
  let plain: string[] = [];
  // Lines of a conflict being read, kept so an unclosed one can be put back as text.
  let raw: string[] = [];
  let open: ConflictSegment | null = null;
  let part: "ours" | "base" | "theirs" = "ours";

  for (const line of text.split(/\r?\n/)) {
    if (isMarker(line, "<<<<<<<")) {
      // A second start marker means the first one was not a conflict.
      plain.push(...raw);
      raw = [line];
      open = { kind: "conflict", startMarker: line, baseMarker: null, endMarker: "", ours: [], base: null, theirs: [], resolved: null };
      part = "ours";
      continue;
    }
    if (!open) {
      plain.push(line);
      continue;
    }
    raw.push(line);
    if (part === "ours" && isMarker(line, "|||||||")) {
      open.baseMarker = line;
      open.base = [];
      part = "base";
    } else if (part !== "theirs" && line === "=======") {
      part = "theirs";
    } else if (part === "theirs" && isMarker(line, ">>>>>>>")) {
      open.endMarker = line;
      if (plain.length > 0) segments.push({ kind: "text", lines: plain });
      segments.push(open);
      plain = [];
      raw = [];
      open = null;
    } else if (part === "ours") open.ours.push(line);
    else if (part === "base") open.base!.push(line);
    else open.theirs.push(line);
  }
  plain.push(...raw);
  segments.push({ kind: "text", lines: plain });
  return { eol, segments };
}

const resolvedLines = (resolved: string) => (resolved === "" ? [] : resolved.split("\n"));

export function serializeConflicts(segments: Segment[], eol: string): string {
  const out: string[] = [];
  for (const s of segments) {
    if (s.kind === "text") out.push(...s.lines);
    else if (s.resolved !== null) out.push(...resolvedLines(s.resolved));
    else {
      out.push(s.startMarker, ...s.ours);
      if (s.base && s.baseMarker !== null) out.push(s.baseMarker, ...s.base);
      out.push("=======", ...s.theirs, s.endMarker);
    }
  }
  return out.join(eol);
}

export type Side = "ours" | "theirs" | "both";

export function pickSide(c: ConflictSegment, side: Side): string {
  const lines = side === "ours" ? c.ours : side === "theirs" ? c.theirs : [...c.ours, ...c.theirs];
  return lines.join("\n");
}

export const unresolvedCount = (segments: Segment[]) => segments.filter((s) => s.kind === "conflict" && s.resolved === null).length;
