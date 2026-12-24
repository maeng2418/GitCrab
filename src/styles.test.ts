/// <reference types="node" />
// Node types only here: this test reads the stylesheets from disk.
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const files = readdirSync("src/styles").filter((f) => f !== "index.css");

describe("src/styles", () => {
  it("imports every file once", () => {
    const imported = [...readFileSync("src/styles/index.css", "utf8").matchAll(/@import "\.\/(.+?)";/g)].map((m) => m[1]);
    expect([...imported].sort()).toEqual([...files].sort());
  });

  // A lost "}" makes every later rule a nested rule of the open one, so those rules silently stop applying.
  it.each(files)("%s closes every block before the next top-level rule", (file) => {
    const lines = readFileSync(`src/styles/${file}`, "utf8")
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
