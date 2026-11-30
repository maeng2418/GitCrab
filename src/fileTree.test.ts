import { expect, it } from "vitest";
import { buildFileTree } from "./fileTree";

const id = (p: string) => p;

it("nests files under folders and folds single-child chains", () => {
  const t = buildFileTree(["src/components/A.tsx", "src/components/B.tsx", "README.md", "docs/x/y/z.md"], id, "asc");
  expect(t.files.map((f) => f.name)).toEqual(["README.md"]);
  expect(t.dirs.map((d) => [d.name, d.path])).toEqual([
    ["docs/x/y", "docs/x/y"],
    ["src/components", "src/components"],
  ]);
  expect(t.dirs[1].files.map((f) => f.name)).toEqual(["A.tsx", "B.tsx"]);
});

it("sorts descending", () => {
  const t = buildFileTree(["a.txt", "b.txt", "z/c.txt", "y/d.txt"], id, "desc");
  expect(t.files.map((f) => f.name)).toEqual(["b.txt", "a.txt"]);
  expect(t.dirs.map((d) => d.name)).toEqual(["z", "y"]);
});
