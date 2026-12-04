import { expect, test } from "vitest";
import { parseConflicts, pickSide, serializeConflicts, unresolvedCount, type ConflictSegment } from "./conflict";

const FILE = "top\n<<<<<<< HEAD\nours 1\nours 2\n=======\ntheirs\n>>>>>>> abc123 (feat: x)\nbottom\n";

const conflictOf = (text: string, n = 0) => parseConflicts(text).segments.filter((s) => s.kind === "conflict")[n] as ConflictSegment;

test("splits text and conflict blocks", () => {
  const { eol, segments } = parseConflicts(FILE);
  expect(eol).toBe("\n");
  expect(segments.map((s) => s.kind)).toEqual(["text", "conflict", "text"]);
  const c = segments[1] as ConflictSegment;
  expect(c.ours).toEqual(["ours 1", "ours 2"]);
  expect(c.theirs).toEqual(["theirs"]);
  expect(c.base).toBeNull();
  expect(unresolvedCount(segments)).toBe(1);
});

test("an untouched file is written back byte for byte", () => {
  const diff3 = "a\n<<<<<<< HEAD\no\n||||||| base\nb\n=======\nt\n>>>>>>> other\nz";
  const crlf = FILE.replace(/\n/g, "\r\n");
  for (const text of [FILE, diff3, crlf, "", "no conflicts\n"]) {
    const { eol, segments } = parseConflicts(text);
    expect(serializeConflicts(segments, eol)).toBe(text);
  }
});

test("reads the base part of diff3 conflicts", () => {
  const c = conflictOf("<<<<<<< HEAD\no\n||||||| base\nb\n=======\nt\n>>>>>>> other\n");
  expect([c.ours, c.base, c.theirs]).toEqual([["o"], ["b"], ["t"]]);
});

test("picking a side replaces the block", () => {
  const { eol, segments } = parseConflicts(FILE);
  const c = segments[1] as ConflictSegment;
  const write = (resolved: string) => serializeConflicts([segments[0], { ...c, resolved }, segments[2]], eol);
  expect(write(pickSide(c, "ours"))).toBe("top\nours 1\nours 2\nbottom\n");
  expect(write(pickSide(c, "theirs"))).toBe("top\ntheirs\nbottom\n");
  expect(write(pickSide(c, "both"))).toBe("top\nours 1\nours 2\ntheirs\nbottom\n");
  expect(unresolvedCount([{ ...c, resolved: "" }])).toBe(0);
});

test("an empty side resolves to no lines", () => {
  const text = "a\n<<<<<<< HEAD\n=======\nt\n>>>>>>> x\nb\n";
  const { eol, segments } = parseConflicts(text);
  const c = segments[1] as ConflictSegment;
  expect(serializeConflicts([segments[0], { ...c, resolved: pickSide(c, "ours") }, segments[2]], eol)).toBe("a\nb\n");
});

test("keeps CRLF line endings after a resolution", () => {
  const { eol, segments } = parseConflicts(FILE.replace(/\n/g, "\r\n"));
  const c = segments[1] as ConflictSegment;
  expect(serializeConflicts([segments[0], { ...c, resolved: pickSide(c, "ours") }, segments[2]], eol)).toBe("top\r\nours 1\r\nours 2\r\nbottom\r\n");
});

test("markers that never close stay as text", () => {
  const text = "a\n<<<<<<< HEAD\nb\n=======\nc\n";
  const { segments } = parseConflicts(text);
  expect(segments).toEqual([{ kind: "text", lines: ["a", "<<<<<<< HEAD", "b", "=======", "c", ""] }]);
  // A restarted block: only the complete one is a conflict.
  const again = parseConflicts("<<<<<<< one\nx\n<<<<<<< two\no\n=======\nt\n>>>>>>> end\n");
  expect(again.segments.map((s) => s.kind)).toEqual(["text", "conflict", "text"]);
  expect(serializeConflicts(again.segments, "\n")).toBe("<<<<<<< one\nx\n<<<<<<< two\no\n=======\nt\n>>>>>>> end\n");
});

test("a ======= line inside the incoming side is content", () => {
  const c = conflictOf("<<<<<<< HEAD\no\n=======\nt\n=======\nu\n>>>>>>> x\n");
  expect(c.theirs).toEqual(["t", "=======", "u"]);
});
