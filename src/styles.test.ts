/// <reference types="node" />
// Node types only here: this test reads the stylesheet from disk.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("styles.css", () => {
  // A lost "}" makes every later rule a nested rule of the open one, so those rules silently stop applying.
  it("closes every block before the next top-level rule", () => {
    const lines = readFileSync("src/styles.css", "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ""))
      .split("\n");
    const problems: string[] = [];
    let depth = 0;
    let atRule = 0;
    lines.forEach((line, i) => {
      // Rules inside @media / @keyframes are indented; one starting at column 0 must be at the top level.
      if (depth > atRule && /^[^\s}@]/.test(line) && line.includes("{")) problems.push(`line ${i + 1}: ${line.trim()}`);
      if (/^@/.test(line) && line.includes("{")) atRule = 1;
      depth += (line.match(/{/g) ?? []).length - (line.match(/}/g) ?? []).length;
      if (depth === 0) atRule = 0;
    });
    expect(problems).toEqual([]);
    expect(depth).toBe(0);
  });
});
