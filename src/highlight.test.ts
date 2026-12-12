import { expect, test } from "vitest";
import { highlightHunk, languageOf, splitHtmlLines } from "./highlight";
import type { DiffLine, Hunk } from "./types";

const line = (kind: DiffLine["kind"], text: string): DiffLine => ({ kind, oldNo: null, newNo: null, text });
const plain = (html: string) =>
  html
    .replace(/<[^>]+>/g, "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, "&");

test("picks the language from the extension or the file name", () => {
  expect(languageOf("src/components/GraphView.tsx")).toBe("typescript");
  expect(languageOf("src-tauri/src/diff.rs")).toBe("rust");
  expect(languageOf("docker/Dockerfile")).toBe("dockerfile");
  expect(languageOf(".env.local")).toBe("bash");
  expect(languageOf("LICENSE")).toBeNull();
  expect(languageOf("assets/logo.png")).toBeNull();
});

test("closes a span at a line break and reopens it on the next line", () => {
  expect(splitHtmlLines('a <span class="c">/* x\ny */</span> b\nc')).toEqual(['a <span class="c">/* x</span>', '<span class="c">y */</span> b', "c"]);
});

test("gives every line its own text back, with tokens marked", () => {
  const hunk: Hunk = {
    header: "@@",
    lines: [
      line("context", "function f(a: string) {"),
      line("del", '  return "<old>";'),
      line("add", "  /* a comment"),
      line("add", "     over two lines */"),
      line("add", "  return a && 1;"),
      line("context", "}"),
      line("meta", "\\ No newline at end of file"),
    ],
  };
  const out = highlightHunk(hunk, "typescript")!;
  for (const l of hunk.lines.slice(0, 6)) expect(plain(out.get(l)!)).toBe(l.text);
  expect(out.has(hunk.lines[6])).toBe(false);
  expect(out.get(hunk.lines[0])).toContain("hljs-keyword");
  expect(out.get(hunk.lines[1])).toContain("hljs-string");
  // The second comment line is coloured as a comment although it does not open one.
  expect(out.get(hunk.lines[3])).toMatch(/^<span class="hljs-comment">/);
});

test("leaves unknown languages and very long lines plain", () => {
  expect(highlightHunk({ header: "@@", lines: [line("add", "x")] }, null)).toBeNull();
  expect(highlightHunk({ header: "@@", lines: [line("add", "x".repeat(5000))] }, "javascript")).toBeNull();
});
