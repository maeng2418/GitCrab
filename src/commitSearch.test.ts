import { describe, expect, it } from "vitest";
import { searchRows } from "./commitSearch";
import type { GraphRow } from "./types";

const row = (sha: string, subject: string, author = "Kim", refs: string[] = [], isWip = false): GraphRow =>
  ({
    sha,
    subject,
    author,
    email: `${author.toLowerCase()}@example.com`,
    refs: refs.map((name) => ({ name })),
    isWip,
    parents: [],
    timestamp: 0,
    column: 0,
    color: 0,
    segments: [],
  }) as unknown as GraphRow;

const rows = [
  row("WIP", "wip", "", [], true),
  row("abc1234f", "[STGL-1] feat: Add login", "Kim", ["main"]),
  row("def5678a", "fix: Crash on startup", "Lee", ["feature/login"]),
  row("0123abcd", "docs: README", "Kim"),
];

describe("searchRows", () => {
  it("matches subject, author, ref and sha prefix, case-insensitively", () => {
    expect(searchRows(rows, "LOGIN")).toEqual(["abc1234f", "def5678a"]);
    expect(searchRows(rows, "lee")).toEqual(["def5678a"]);
    expect(searchRows(rows, "0123a")).toEqual(["0123abcd"]);
    expect(searchRows(rows, "stgl-1")).toEqual(["abc1234f"]);
  });
  it("requires every term and ignores the WIP row and empty queries", () => {
    expect(searchRows(rows, "kim readme")).toEqual(["0123abcd"]);
    expect(searchRows(rows, "wip")).toEqual([]);
    expect(searchRows(rows, "  ")).toEqual([]);
  });
});
