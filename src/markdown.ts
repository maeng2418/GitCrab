/**
 * A small GitHub-flavoured Markdown parser. It produces a tree that the UI renders as React
 * elements, so text from GitHub is never inserted as HTML.
 */

import { t } from "./i18n";

export type Inline = string | { t: "code"; text: string } | { t: "strong" | "em" | "del"; children: Inline[] } | { t: "link"; href: string; children: Inline[] } | { t: "br" };

export type Block =
  | { t: "p"; children: Inline[] }
  | { t: "h"; level: number; children: Inline[] }
  | { t: "code"; lang: string; text: string }
  | { t: "hr" }
  | { t: "quote"; alert: string | null; blocks: Block[] }
  | { t: "list"; ordered: boolean; start: number; items: { task: boolean | null; blocks: Block[] }[] }
  | { t: "table"; head: Inline[][]; rows: Inline[][][] };

const ENTITIES: Record<string, string> = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'", "&nbsp;": " " };

/** Plain text as GitHub would show it: leftover HTML tags dropped, common entities decoded. */
const plain = (s: string) => s.replace(/<\/?[a-zA-Z][^>]*>/g, "").replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (m) => ENTITIES[m]);

/** Only web links are followed; anything else stays text. */
const safeHref = (href: string) => (/^https?:\/\//i.test(href) ? href : null);

// 1-2 code · 3-4 image · 5-6 link · 7 bare URL · 8-9 strong · 10-11 strike · 12-13 emphasis
const INLINE =
  /(`+)([^`]|[^`][\s\S]*?[^`])\1(?!`)|!\[([^\]]*)\]\(([^)\s]+)[^)]*\)|\[((?:[^[\]]|\[[^\]]*\])+)\]\(([^)\s]+)[^)]*\)|(https?:\/\/[^\s<>)\]]+)|(\*\*|__)(?=\S)([\s\S]+?)\8|(~~)(?=\S)([\s\S]+?)~~|(\*|_)(?=\S)([^*_\n]+?)\12/g;

export function parseInline(text: string): Inline[] {
  const out: Inline[] = [];
  const push = (s: string) => {
    // Line breaks inside a paragraph are kept, as in GitHub comments.
    plain(s)
      .split("\n")
      .forEach((part, i) => {
        if (i > 0) out.push({ t: "br" });
        if (!part) return;
        const last = out[out.length - 1];
        if (typeof last === "string") out[out.length - 1] = last + part;
        else out.push(part);
      });
  };
  const re = new RegExp(INLINE.source, "g");
  let at = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const marker = m[8] ?? m[12];
    // snake_case and 2*3*4 are not emphasis: an underscore marker must not sit inside a word.
    if (marker?.startsWith("_") && (/\w/.test(text[m.index - 1] ?? "") || /\w/.test(text[re.lastIndex] ?? ""))) {
      re.lastIndex = m.index + 1;
      continue;
    }
    push(text.slice(at, m.index));
    at = re.lastIndex;
    if (m[1]) out.push({ t: "code", text: m[2].replace(/^ (.*) $/, "$1") });
    else if (m[4] !== undefined) {
      const href = safeHref(m[4]);
      if (href) out.push({ t: "link", href, children: [m[3] ? t("github.markdown.label.image", { alt: m[3] }) : t("github.markdown.label.imageView")] });
      else push(m[3]);
    } else if (m[6] !== undefined) {
      const href = safeHref(m[6]);
      if (href) out.push({ t: "link", href, children: parseInline(m[5]) });
      else out.push(...parseInline(m[5]));
    } else if (m[7]) {
      // Trailing punctuation belongs to the sentence, not the address.
      const url = m[7].replace(/[.,;:!?]+$/, "");
      at -= m[7].length - url.length;
      re.lastIndex = at;
      out.push({ t: "link", href: url, children: [url] });
    } else if (m[9] !== undefined) out.push({ t: "strong", children: parseInline(m[9]) });
    else if (m[11] !== undefined) out.push({ t: "del", children: parseInline(m[11]) });
    else if (m[13] !== undefined) out.push({ t: "em", children: parseInline(m[13]) });
  }
  push(text.slice(at));
  // Lines that held only a dropped tag leave empty breaks behind.
  const isBr = (n: Inline | undefined) => typeof n === "object" && n.t === "br";
  const tidy = out.filter((n, i) => !(isBr(n) && (i === 0 || isBr(out[i - 1]))));
  while (isBr(tidy[tidy.length - 1])) tidy.pop();
  return tidy;
}

const FENCE = /^\s{0,3}(`{3,}|~{3,})\s*([\w+-]*)/;
const HEADING = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
const HR = /^\s{0,3}([-*_])(\s*\1){2,}\s*$/;
const ITEM = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;
const TABLE_RULE = /^\s*\|?\s*:?-{1,}:?\s*(\|\s*:?-{1,}:?\s*)*\|?\s*$/;

const cells = (line: string) =>
  line
    .trim()
    .replace(/^\||\|$/g, "")
    .split(/(?<!\\)\|/)
    .map((c) => parseInline(c.trim().replace(/\\\|/g, "|")));

const startsBlock = (line: string) => FENCE.test(line) || HEADING.test(line) || HR.test(line) || ITEM.test(line) || /^\s{0,3}>/.test(line);

export function parseMarkdown(source: string): Block[] {
  return parseBlocks(cleanHtml(source.replace(/\r\n?/g, "\n")).split("\n"));
}

/**
 * Cleans the HTML GitHub allows in descriptions, so a tag whose attributes hold URLs
 * (`<source srcset="https://…">`) cannot leak through as text and links. Code fences and inline
 * code keep every character as written: the comment, <br> and <img> rewrites run only outside
 * them, in that order, before the tag stripping.
 */
function cleanHtml(text: string): string {
  return text
    .split(/(^\s{0,3}(?:`{3,}|~{3,})[^\n]*\n[\s\S]*?^\s{0,3}(?:`{3,}|~{3,})\s*$)/m)
    .map((block, i) => {
      if (i % 2) return block;
      // Comments first, on the whole non-fence segment: they can span lines and hold backticks,
      // which would fragment them across the inline-code split below.
      const noComments = block.replace(/<!--[\s\S]*?-->/g, "");
      return noComments
        .split(/(`+[^`\n]*`+)/)
        .map((part, j) =>
          j % 2
            ? part
            : part
                .replace(/<br\s*\/?>/gi, "\n")
                .replace(/<img\b[^>]*?\bsrc=["']([^"']+)["'][^>]*>/gi, (_, src: string) => `![${t("github.markdown.label.imageAlt")}](${src})`)
                .replace(/<\/?[a-zA-Z][^>]*>/g, ""),
        )
        .join("");
    })
    .join("");
}

function parseBlocks(lines: string[]): Block[] {
  const blocks: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }
    const fence = FENCE.exec(line);
    if (fence) {
      const body: string[] = [];
      i++;
      while (i < lines.length && !new RegExp(`^\\s{0,3}${fence[1][0]}{${fence[1].length},}\\s*$`).test(lines[i])) body.push(lines[i++]);
      i++;
      blocks.push({ t: "code", lang: fence[2], text: body.join("\n") });
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      blocks.push({ t: "h", level: heading[1].length, children: parseInline(heading[2]) });
      i++;
      continue;
    }
    if (HR.test(line)) {
      blocks.push({ t: "hr" });
      i++;
      continue;
    }
    if (/^\s{0,3}>/.test(line)) {
      const inner: string[] = [];
      while (i < lines.length && /^\s{0,3}>/.test(lines[i])) inner.push(lines[i++].replace(/^\s{0,3}> ?/, ""));
      const alert = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*$/i.exec(inner[0] ?? "");
      blocks.push({ t: "quote", alert: alert ? alert[1].toUpperCase() : null, blocks: parseBlocks(alert ? inner.slice(1) : inner) });
      continue;
    }
    const item = ITEM.exec(line);
    if (item) {
      const ordered = /\d/.test(item[2]);
      const indent = item[1].length;
      const items: { task: boolean | null; blocks: Block[] }[] = [];
      while (i < lines.length) {
        const head = ITEM.exec(lines[i]);
        if (!head || head[1].length !== indent || /\d/.test(head[2]) !== ordered) break;
        const task = /^\[( |x|X)\]\s+(.*)$/.exec(head[3]);
        const body = [task ? task[2] : head[3]];
        const content = indent + head[2].length + 1;
        i++;
        // The item owns the following lines that are indented under it (nested lists, more text).
        while (i < lines.length) {
          const next = lines[i];
          const depth = next.length - next.trimStart().length;
          if (!next.trim()) {
            const after = lines.slice(i + 1).find((l) => l.trim());
            if (after === undefined || after.length - after.trimStart().length <= indent) break;
          } else if (depth <= indent) break;
          body.push(next.slice(Math.min(depth, content)));
          i++;
        }
        items.push({ task: task ? task[1] !== " " : null, blocks: parseBlocks(body) });
      }
      blocks.push({ t: "list", ordered, start: ordered ? Number.parseInt(item[2], 10) : 1, items });
      continue;
    }
    if (line.includes("|") && i + 1 < lines.length && TABLE_RULE.test(lines[i + 1]) && lines[i + 1].includes("-")) {
      const head = cells(line);
      const rows: Inline[][][] = [];
      i += 2;
      while (i < lines.length && lines[i].trim() && lines[i].includes("|")) rows.push(cells(lines[i++]));
      blocks.push({ t: "table", head, rows });
      continue;
    }
    const para = [line.trim()];
    i++;
    while (i < lines.length && lines[i].trim() && !startsBlock(lines[i])) para.push(lines[i++].trim());
    const children = parseInline(para.join("\n"));
    if (children.length) blocks.push({ t: "p", children });
  }
  return blocks;
}

/**
 * Flips the `index`-th task-list checkbox (0-based, in document order) in Markdown source and
 * returns the new source. Counts the same tasks `parseMarkdown` renders: those inside code fences
 * and HTML comments are skipped. Returns the source unchanged when there is no such task.
 */
export function toggleTask(source: string, index: number): string {
  const lines = source.split("\n");
  let fence: string | null = null;
  let inComment = false;
  let seen = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (inComment) {
      if (line.includes("-->")) inComment = false;
      continue;
    }
    const f = FENCE.exec(line.replace(/^(\s*>\s?)+/, ""));
    if (fence) {
      if (f && f[1][0] === fence[0] && f[1].length >= fence.length) fence = null;
      continue;
    }
    if (f) {
      fence = f[1];
      continue;
    }
    if (line.includes("<!--") && !line.includes("-->")) {
      inComment = true;
      continue;
    }
    const m = /^((?:\s*>)*\s*(?:[-*+]|\d{1,9}[.)])\s+\[)( |x|X)(\]\s)/.exec(line);
    if (!m) continue;
    if (seen++ === index) {
      lines[i] = m[1] + (m[2] === " " ? "x" : " ") + m[3] + line.slice(m[0].length);
      return lines.join("\n");
    }
  }
  return source;
}
