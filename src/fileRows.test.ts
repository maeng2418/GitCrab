import { expect, test } from "vitest";
import { buildFileTree } from "./fileTree";
import { fileRows } from "./fileRows";

const tree = buildFileTree(["src/a.ts", "src/ui/b.tsx", "src/ui/c.tsx", "docs/x.md", "README.md"], (p) => p, "asc");
const brief = (isOpen: (p: string) => boolean) =>
  fileRows(tree, isOpen).map((r) => `${" ".repeat(r.depth)}${r.kind === "dir" ? `${r.name}/${r.open ? "" : " (closed)"}` : r.name}`);

test("folders before files, depth-first", () => {
  expect(brief(() => true)).toEqual(["docs/", " x.md", "src/", " ui/", "  b.tsx", "  c.tsx", " a.ts", "README.md"]);
});

test("closed folders hide their children", () => {
  expect(brief((p) => p !== "src")).toEqual(["docs/", " x.md", "src/ (closed)", "README.md"]);
});

test("file rows carry the original item", () => {
  const file = fileRows(tree, () => true).find((r) => r.kind === "file" && r.name === "b.tsx");
  expect(file).toMatchObject({ kind: "file", item: "src/ui/b.tsx", depth: 2 });
});
