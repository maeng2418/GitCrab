import { describe, expect, it } from "vitest";
import { parseInline, parseMarkdown, toggleTask } from "./markdown";
import { setLanguage } from "./i18n";

describe("markdown", () => {
  it("parses inline marks without touching snake_case or code", () => {
    expect(parseInline("a **b** `c_d_e` use_ext_flag ~~x~~ *i*")).toEqual([
      "a ",
      { t: "strong", children: ["b"] },
      " ",
      { t: "code", text: "c_d_e" },
      " use_ext_flag ",
      { t: "del", children: ["x"] },
      " ",
      { t: "em", children: ["i"] },
    ]);
  });
  it("links only web addresses and keeps sentence punctuation out of bare URLs", () => {
    expect(parseInline("[docs](https://example.com/a) and [x](javascript:alert(1))")[0]).toEqual({ t: "link", href: "https://example.com/a", children: ["docs"] });
    expect(parseInline("[x](javascript:alert)").some((n) => typeof n !== "string" && n.t === "link")).toBe(false);
    expect(parseInline("see https://example.com/p.")).toEqual(["see ", { t: "link", href: "https://example.com/p", children: ["https://example.com/p"] }, "."]);
  });
  it("drops HTML tags and comments instead of rendering them", () => {
    expect(parseMarkdown("<!-- hint -->\n<details><summary>More</summary>\n\n<script>x</script>ok &amp; done\n</details>")).toEqual([
      { t: "p", children: ["More"] },
      { t: "p", children: ["xok & done"] },
    ]);
  });
  it("drops tags whose attributes contain URLs, but keeps code as written", () => {
    const md =
      '<picture><source media="(prefers-color-scheme: dark)" srcset="https://x.example/a.svg"><img src="https://x.example/b.svg"></picture> Title\n\n`<b>` stays\n\n```html\n<i>raw</i>\n```';
    expect(parseMarkdown(md)).toEqual([
      { t: "p", children: [{ t: "link", href: "https://x.example/b.svg", children: ["이미지: 이미지"] }, " Title"] },
      { t: "p", children: [{ t: "code", text: "<b>" }, " stays"] },
      { t: "code", lang: "html", text: "<i>raw</i>" },
    ]);
  });
  it("parses headings, alerts, nested and task lists, code and tables", () => {
    const blocks = parseMarkdown(
      [
        "> [!NOTE]",
        "> - one",
        "> - two",
        "",
        "### Title",
        "- [x] done",
        "- [ ] todo",
        "  - child",
        "1. first",
        "2. second",
        "",
        "```ts",
        "const a = `<b>`;",
        "```",
        "",
        "| a | b |",
        "|---|---|",
        "| 1 | `2` |",
        "",
        "---",
      ].join("\n"),
    );
    expect(blocks.map((b) => b.t)).toEqual(["quote", "h", "list", "list", "code", "table", "hr"]);
    const [quote, , tasks, ordered, code, table] = blocks;
    expect(quote).toMatchObject({ alert: "NOTE", blocks: [{ t: "list", items: [{}, {}] }] });
    expect(tasks).toMatchObject({ ordered: false, items: [{ task: true }, { task: false, blocks: [{ t: "p" }, { t: "list" }] }] });
    expect(ordered).toMatchObject({ ordered: true, start: 1, items: [{}, {}] });
    expect(code).toEqual({ t: "code", lang: "ts", text: "const a = `<b>`;" });
    expect(table).toMatchObject({ head: [["a"], ["b"]], rows: [[["1"], [{ t: "code", text: "2" }]]] });
  });
  it("toggles the nth task and nothing else", () => {
    const src = ["- [ ] a", "```", "- [ ] in code", "```", "<!--", "- [ ] hidden", "-->", "> - [x] quoted", "  1. [ ] nested", "- [link](x) not a task"].join("\n");
    expect(toggleTask(src, 0).split("\n")[0]).toBe("- [x] a");
    expect(toggleTask(src, 1).split("\n")[7]).toBe("> - [ ] quoted");
    expect(toggleTask(src, 2).split("\n")[8]).toBe("  1. [x] nested");
    expect(toggleTask(src, 3)).toBe(src);
    // Only the one line changes.
    expect(
      toggleTask(src, 2)
        .split("\n")
        .filter((l, i) => l !== src.split("\n")[i]),
    ).toHaveLength(1);
  });
  it("keeps line breaks inside a paragraph", () => {
    expect(parseMarkdown("a\nb")).toEqual([{ t: "p", children: ["a", { t: "br" }, "b"] }]);
  });
});

describe("markdown code fidelity", () => {
  it("keeps a fenced block verbatim: <br>, comments and <img> inside", () => {
    const src = '```html\n<br>\n<!-- note -->\n<img src="https://x/y.png">\n```';
    expect(parseMarkdown(src)).toEqual([{ t: "code", lang: "html", text: '<br>\n<!-- note -->\n<img src="https://x/y.png">' }]);
  });

  it("keeps inline code verbatim", () => {
    expect(parseMarkdown('use `<br>` and `<img src="x">` here')).toEqual([
      { t: "p", children: ["use ", { t: "code", text: "<br>" }, " and ", { t: "code", text: '<img src="x">' }, " here"] },
    ]);
  });

  it("still cleans the same three outside code", () => {
    setLanguage("en");
    const blocks = parseMarkdown('<!-- hint -->\na<br>b\n\n<img src="https://x/y.png">');
    expect(blocks[0]).toEqual({ t: "p", children: ["a", { t: "br" }, "b"] });
    expect(blocks[1]).toEqual({ t: "p", children: [{ t: "link", href: "https://x/y.png", children: ["Image: Image"] }] });
  });

  it("a multi-line comment with backticks outside code disappears whole", () => {
    expect(parseMarkdown("before\n<!-- a ` b\nc -->\nafter")).toEqual([
      { t: "p", children: ["before"] },
      { t: "p", children: ["after"] },
    ]);
  });

  it("toggleTask still flips the rendered task, not one inside a fence", () => {
    const src = "```\n- [ ] inside\n```\n- [ ] outside";
    expect(toggleTask(src, 0)).toBe("```\n- [ ] inside\n```\n- [x] outside");
  });
});
