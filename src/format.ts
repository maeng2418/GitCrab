import { language, type Key, type Lang } from "./i18n";

const LOCALE: Record<Lang, string> = { ko: "ko-KR", en: "en-US", zh: "zh-CN", ja: "ja-JP" };

// Reused: constructing a formatter per call is far slower than formatting. One per language.
const rtfs: Partial<Record<Lang, Intl.RelativeTimeFormat>> = {};
const relative = () => (rtfs[language()] ??= new Intl.RelativeTimeFormat(language(), { numeric: "auto" }));

export function relativeTime(unixSeconds: number): string {
  const rtf = relative();
  const diff = unixSeconds - Date.now() / 1000;
  const abs = Math.abs(diff);
  const steps: [number, Intl.RelativeTimeFormatUnit][] = [
    [60, "second"],
    [3600, "minute"],
    [86400, "hour"],
    [86400 * 7, "day"],
    [86400 * 30, "week"],
    [86400 * 365, "month"],
  ];
  let unitSeconds = 1;
  for (const [limit, unit] of steps) {
    if (abs < limit) return rtf.format(Math.round(diff / unitSeconds), unit);
    unitSeconds = limit;
  }
  return rtf.format(Math.round(diff / (86400 * 365)), "year");
}

const fullDates: Partial<Record<Lang, Intl.DateTimeFormat>> = {};
const fullDateFormat = () =>
  (fullDates[language()] ??= new Intl.DateTimeFormat(LOCALE[language()], {
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    second: "numeric",
  }));

export function fullDate(unixSeconds: number): string {
  return fullDateFormat().format(new Date(unixSeconds * 1000));
}

export function splitPath(path: string): { dir: string; name: string } {
  const i = path.lastIndexOf("/");
  return i < 0 ? { dir: "", name: path } : { dir: path.slice(0, i + 1), name: path.slice(i + 1) };
}

/** Translation keys: show with `t(STATUS_LABEL[status])`. */
export const STATUS_LABEL: Record<string, Key> = {
  M: "repo.fileStatus.label.modified",
  A: "repo.fileStatus.label.added",
  D: "repo.fileStatus.label.deleted",
  R: "repo.fileStatus.label.renamed",
  C: "repo.fileStatus.label.copied",
  T: "repo.fileStatus.label.typeChanged",
  U: "repo.fileStatus.label.conflicted",
  "?": "repo.fileStatus.label.untracked",
};
