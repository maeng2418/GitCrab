const rtf = new Intl.RelativeTimeFormat("ko", { numeric: "auto" });

export function relativeTime(unixSeconds: number): string {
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

// Reused: constructing a formatter per call is far slower than formatting.
const FULL_DATE = new Intl.DateTimeFormat("ko-KR", {
  year: "numeric",
  month: "numeric",
  day: "numeric",
  hour: "numeric",
  minute: "numeric",
  second: "numeric",
});

export function fullDate(unixSeconds: number): string {
  return FULL_DATE.format(new Date(unixSeconds * 1000));
}

export function splitPath(path: string): { dir: string; name: string } {
  const i = path.lastIndexOf("/");
  return i < 0 ? { dir: "", name: path } : { dir: path.slice(0, i + 1), name: path.slice(i + 1) };
}

export const STATUS_LABEL: Record<string, string> = {
  M: "수정",
  A: "추가",
  D: "삭제",
  R: "이름 변경",
  C: "복사",
  T: "타입 변경",
  U: "충돌",
  "?": "새 파일",
};
