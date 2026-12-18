import { Fragment, type ReactNode } from "react";
import actions from "./locales/actions.json";
import commit from "./locales/commit.json";
import common from "./locales/common.json";
import diff from "./locales/diff.json";
import file from "./locales/file.json";
import github from "./locales/github.json";
import graph from "./locales/graph.json";
import issue from "./locales/issue.json";
import menu from "./locales/menu.json";
import newRepo from "./locales/newRepo.json";
import prefs from "./locales/prefs.json";
import profile from "./locales/profile.json";
import pull from "./locales/pull.json";
import rebase from "./locales/rebase.json";
import repo from "./locales/repo.json";
import update from "./locales/update.json";

/**
 * UI translations. Text is looked up by key; `src/locales/README.md` defines the key pattern.
 * Korean is the source language: a text missing in another language is shown in Korean.
 */

export type Lang = "ko" | "en" | "zh" | "ja";
export type LangPref = Lang | "system";

/** Languages offered in Preferences, each named in its own language. */
export const LANGUAGES: { id: Lang; name: string }[] = [
  { id: "ko", name: "한국어" },
  { id: "en", name: "English" },
  { id: "zh", name: "简体中文" },
  { id: "ja", name: "日本語" },
];

/** One file per namespace; a file holds only keys that start with its own name. */
export const NAMESPACES = { actions, commit, common, diff, file, github, graph, issue, menu, newRepo, prefs, profile, pull, rebase, repo, update };

type Files = typeof NAMESPACES;
/** Every translation key. A key that does not exist is a compile error. */
export type Key = { [N in keyof Files]: keyof Files[N] }[keyof Files] & string;

export const TRANSLATIONS: Record<string, Partial<Record<Lang, string>>> = Object.assign({}, ...Object.values(NAMESPACES));

let current: Lang = "ko";

export const language = (): Lang => current;

export function setLanguage(lang: Lang): void {
  current = lang;
  if (typeof document !== "undefined") document.documentElement.lang = lang === "zh" ? "zh-Hans" : lang;
}

/** "system" follows the OS language; a language the app does not have falls back to English. */
export function resolveLanguage(pref: LangPref, system: string = typeof navigator === "undefined" ? "ko" : navigator.language): Lang {
  if (pref !== "system") return pref;
  const code = system.toLowerCase().split("-")[0];
  return LANGUAGES.some((l) => l.id === code) ? (code as Lang) : "en";
}

const PLACEHOLDER = /\{(\w+)\}/g;

/** The text for `key` in `lang`, placeholders untouched. */
export function lookup(key: Key, lang: Lang = current): string {
  const texts = TRANSLATIONS[key];
  return texts?.[lang] ?? texts?.ko ?? key;
}

/**
 * The text for `key` in the current language, with `{name}` placeholders filled from `vars`.
 * `t("commit.files.status.selected", { n: 3 })`
 */
export function t(key: Key, vars?: Record<string, string | number>): string {
  const text = lookup(key);
  return vars ? text.replace(PLACEHOLDER, (whole, name: string) => (name in vars ? String(vars[name]) : whole)) : text;
}

/**
 * Like `t`, for sentences that hold elements: placeholders may be React nodes, and the result is
 * a node. `tn("menu.branch.confirm.delete", { branch: <b>{name}</b> })`
 */
export function tn(key: Key, vars: Record<string, ReactNode>): ReactNode {
  const parts = lookup(key).split(PLACEHOLDER);
  // split() with one capture group alternates text and placeholder names.
  return parts.map((part, i) => <Fragment key={i}>{i % 2 ? (part in vars ? vars[part] : `{${part}}`) : part}</Fragment>);
}
