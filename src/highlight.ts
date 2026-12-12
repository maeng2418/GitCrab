import hljs from "highlight.js/lib/common";
import dart from "highlight.js/lib/languages/dart";
import dockerfile from "highlight.js/lib/languages/dockerfile";
import elixir from "highlight.js/lib/languages/elixir";
import groovy from "highlight.js/lib/languages/groovy";
import haskell from "highlight.js/lib/languages/haskell";
import nginx from "highlight.js/lib/languages/nginx";
import powershell from "highlight.js/lib/languages/powershell";
import properties from "highlight.js/lib/languages/properties";
import protobuf from "highlight.js/lib/languages/protobuf";
import scala from "highlight.js/lib/languages/scala";
import type { DiffLine, Hunk } from "./types";

hljs.registerLanguage("dart", dart);
hljs.registerLanguage("dockerfile", dockerfile);
hljs.registerLanguage("elixir", elixir);
hljs.registerLanguage("groovy", groovy);
hljs.registerLanguage("haskell", haskell);
hljs.registerLanguage("nginx", nginx);
hljs.registerLanguage("powershell", powershell);
hljs.registerLanguage("properties", properties);
hljs.registerLanguage("protobuf", protobuf);
hljs.registerLanguage("scala", scala);

/** File extension -> highlight.js language. */
const BY_EXT: Record<string, string> = {
  ts: "typescript",
  tsx: "typescript",
  mts: "typescript",
  cts: "typescript",
  js: "javascript",
  jsx: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  json: "json",
  jsonc: "json",
  json5: "json",
  webmanifest: "json",
  html: "xml",
  htm: "xml",
  xml: "xml",
  svg: "xml",
  vue: "xml",
  svelte: "xml",
  plist: "xml",
  xaml: "xml",
  astro: "xml",
  css: "css",
  scss: "scss",
  sass: "scss",
  less: "less",
  md: "markdown",
  mdx: "markdown",
  markdown: "markdown",
  rs: "rust",
  go: "go",
  py: "python",
  pyi: "python",
  rb: "ruby",
  php: "php",
  java: "java",
  kt: "kotlin",
  kts: "kotlin",
  swift: "swift",
  scala: "scala",
  sc: "scala",
  groovy: "groovy",
  gradle: "groovy",
  dart: "dart",
  c: "c",
  h: "c",
  cpp: "cpp",
  cc: "cpp",
  cxx: "cpp",
  hpp: "cpp",
  hh: "cpp",
  hxx: "cpp",
  m: "objectivec",
  mm: "objectivec",
  cs: "csharp",
  vb: "vbnet",
  sh: "bash",
  bash: "bash",
  zsh: "bash",
  fish: "bash",
  ps1: "powershell",
  psm1: "powershell",
  yml: "yaml",
  yaml: "yaml",
  toml: "ini",
  ini: "ini",
  cfg: "ini",
  conf: "ini",
  editorconfig: "ini",
  properties: "properties",
  env: "bash",
  sql: "sql",
  graphql: "graphql",
  gql: "graphql",
  proto: "protobuf",
  lua: "lua",
  pl: "perl",
  pm: "perl",
  r: "r",
  ex: "elixir",
  exs: "elixir",
  hs: "haskell",
  mk: "makefile",
  diff: "diff",
  patch: "diff",
  wasm: "wasm",
  wat: "wasm",
};

/** Whole file names (lower case) that have no telling extension. */
const BY_NAME: Record<string, string> = {
  dockerfile: "dockerfile",
  containerfile: "dockerfile",
  makefile: "makefile",
  gnumakefile: "makefile",
  gemfile: "ruby",
  rakefile: "ruby",
  podfile: "ruby",
  fastfile: "ruby",
  brewfile: "ruby",
  jenkinsfile: "groovy",
  "nginx.conf": "nginx",
  ".bashrc": "bash",
  ".zshrc": "bash",
  ".bash_profile": "bash",
  ".zprofile": "bash",
  ".profile": "bash",
  ".gitconfig": "ini",
  ".npmrc": "ini",
  ".babelrc": "json",
  ".prettierrc": "json",
  ".eslintrc": "json",
};

/** The language to highlight a path as, or null when it is not a known source file. */
export function languageOf(path: string): string | null {
  const name = path.slice(path.lastIndexOf("/") + 1).toLowerCase();
  if (BY_NAME[name]) return BY_NAME[name];
  // ".env.local", "Dockerfile.dev"
  if (name.startsWith(".env")) return "bash";
  if (name.startsWith("dockerfile.")) return "dockerfile";
  const dot = name.lastIndexOf(".");
  return dot > 0 ? (BY_EXT[name.slice(dot + 1)] ?? null) : null;
}

/**
 * Splits highlighted HTML at newlines. A span left open at a line break (a block comment, a
 * template string) is closed on that line and reopened on the next, so every line is valid HTML.
 */
export function splitHtmlLines(html: string): string[] {
  const lines: string[] = [];
  const open: string[] = [];
  let line = "";
  let last = 0;
  const re = /<span[^>]*>|<\/span>|\n/g;
  for (let m = re.exec(html); m; m = re.exec(html)) {
    line += html.slice(last, m.index);
    last = re.lastIndex;
    const tok = m[0];
    if (tok === "\n") {
      lines.push(line + "</span>".repeat(open.length));
      line = open.join("");
    } else {
      if (tok === "</span>") open.pop();
      else open.push(tok);
      line += tok;
    }
  }
  lines.push(line + html.slice(last));
  return lines;
}

/** Past these sizes a hunk is shown plain: minified or generated text is slow to tokenise. */
const MAX_HUNK_CHARS = 400_000;
const MAX_LINE_CHARS = 2_000;

function highlightLines(lines: DiffLine[], lang: string): string[] | null {
  if (lines.length === 0) return [];
  // A lone "\r" would not survive as its own character inside one <td>, and "\n" never occurs in a line.
  const html = hljs.highlight(lines.map((l) => l.text).join("\n"), { language: lang, ignoreIllegals: true }).value;
  const out = splitHtmlLines(html);
  return out.length === lines.length ? out : null;
}

export type Highlighted = Map<DiffLine, string>;

const cache = new WeakMap<Hunk, Highlighted | null>();

/**
 * Highlighted HTML for each line of a hunk, or null when the hunk is shown plain. The old side
 * (context + deletions) and the new side (context + additions) are tokenised as two whole texts,
 * so a construct that spans lines keeps its colour; a hunk that starts inside one cannot know it.
 */
export function highlightHunk(hunk: Hunk, lang: string | null): Highlighted | null {
  if (!lang || !hljs.getLanguage(lang)) return null;
  const hit = cache.get(hunk);
  if (hit !== undefined) return hit;

  let result: Highlighted | null = null;
  let chars = 0;
  const tooBig = hunk.lines.some((l) => l.text.length > MAX_LINE_CHARS || (chars += l.text.length) > MAX_HUNK_CHARS);
  if (!tooBig) {
    try {
      const news = hunk.lines.filter((l) => l.kind === "context" || l.kind === "add");
      const dels = hunk.lines.filter((l) => l.kind === "del");
      // Context lines are taken from the new side, so the old side is only needed when something was deleted.
      const olds = dels.length ? hunk.lines.filter((l) => l.kind === "context" || l.kind === "del") : [];
      const newHtml = highlightLines(news, lang);
      const oldHtml = highlightLines(olds, lang);
      if (newHtml && oldHtml) {
        result = new Map();
        news.forEach((l, i) => result!.set(l, newHtml[i]));
        olds.forEach((l, i) => l.kind === "del" && result!.set(l, oldHtml[i]));
      }
    } catch {
      result = null;
    }
  }
  cache.set(hunk, result);
  return result;
}
