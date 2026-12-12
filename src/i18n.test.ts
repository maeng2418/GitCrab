/// <reference types="node" />
// Node types only here: this test reads the locale files from disk; app code runs in the webview.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { NAMESPACES, resolveLanguage, setLanguage, t, tn, type Key } from "./i18n";

const LANGS = ["ko", "en", "zh", "ja"] as const;
const PART = "[a-z][A-Za-z0-9]*";
const ROLES = ["title", "label", "help", "placeholder", "tooltip", "aria", "action", "option", "status", "empty", "message", "confirm", "error"];
/** <namespace>.<scope>.<role>[.<name>] — see src/locales/README.md. */
const KEY = new RegExp(`^${PART}\\.${PART}\\.(${ROLES.join("|")})(\\.${PART})?$`);

const entries = Object.entries(NAMESPACES).flatMap(([ns, file]) =>
  Object.entries(file as Record<string, Partial<Record<string, string>>>).map(([key, texts]) => ({ ns, key, texts })),
);

const sources = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "locales" ? [] : sources(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });

const placeholders = (text: string) =>
  [...text.matchAll(/\{(\w+)\}/g)]
    .map((m) => m[1])
    .sort()
    .join(",");

describe("translation keys", () => {
  it("follow <namespace>.<scope>.<role>[.<name>] and live in their namespace's file", () => {
    const bad = entries.filter(({ ns, key }) => !KEY.test(key) || !key.startsWith(`${ns}.`)).map(({ ns, key }) => `${ns}.json: ${key}`);
    expect(bad).toEqual([]);
  });

  it("have all four languages with the same placeholders", () => {
    const problems: string[] = [];
    for (const { key, texts } of entries) {
      for (const lang of LANGS) {
        const text = texts[lang];
        if (!text) problems.push(`[${lang}] missing: ${key}`);
        else if (placeholders(text) !== placeholders(texts.ko ?? "")) problems.push(`[${lang}] placeholders differ: ${key} → ${text}`);
      }
    }
    expect(problems).toEqual([]);
  });

  it("leave no Korean in the other languages", () => {
    const korean = entries.flatMap(({ key, texts }) => (["en", "zh", "ja"] as const).filter((lang) => /[가-힣]/.test(texts[lang] ?? "")).map((lang) => `[${lang}] ${key}`));
    expect(korean).toEqual([]);
  });

  it("are all used in the source", () => {
    const code = sources("src")
      .map((path) => readFileSync(path, "utf8"))
      .join("\n");
    const unused = entries.filter(({ key }) => !code.includes(`"${key}"`)).map(({ key }) => key);
    expect(unused).toEqual([]);
  });
});

describe("user-visible text", () => {
  it("is not hard-coded in Korean outside the locale files", () => {
    // Comments are fine; so are lines marked `i18n-ignore` (data matching, not shown to the user).
    const found = sources("src").flatMap((path) =>
      readFileSync(path, "utf8")
        .replace(/\/\*[\s\S]*?\*\//g, (block) => block.replace(/[^\n]/g, ""))
        .split("\n")
        .map((line, i) => ({ line: line.replace(/\/\/.*$/, ""), raw: line, at: `${path}:${i + 1}` }))
        .filter(({ line, raw }) => /[가-힣]/.test(line) && !raw.includes("i18n-ignore"))
        .map(({ at, raw }) => `${at}: ${raw.trim()}`),
    );
    // i18n.tsx names 한국어 in the language list.
    expect(found.filter((f) => !f.startsWith(join("src", "i18n.tsx")))).toEqual([]);
  });
});

describe("t", () => {
  const key = "prefs.language.label" as Key;

  it("gives the text in the current language and fills placeholders", () => {
    setLanguage("ko");
    expect(t(key)).toBe("언어");
    setLanguage("en");
    expect(t(key)).toBe("Language");
    setLanguage("ko");
  });

  it("shows the key itself when it does not exist", () => {
    expect(t("no.such.label" as Key, { x: 1 })).toBe("no.such.label");
    expect(tn("no.such.label" as Key, {})).toHaveLength(1);
  });
});

describe("resolveLanguage", () => {
  it("follows the system language and falls back to English", () => {
    expect(resolveLanguage("system", "ko-KR")).toBe("ko");
    expect(resolveLanguage("system", "zh-TW")).toBe("zh");
    expect(resolveLanguage("system", "fr-FR")).toBe("en");
    expect(resolveLanguage("ja", "ko-KR")).toBe("ja");
  });
});
