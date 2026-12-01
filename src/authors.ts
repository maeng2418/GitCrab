/** Who "me" is in a repo: effective user.name / user.email from git config. */
export interface Identity {
  name: string;
  email: string;
}

const hash = (s: string) => {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return Math.abs(h);
};

/** Stable per-author colour so the same person looks the same everywhere. */
export function authorColor(email: string, name: string): string {
  const key = (email || name).trim().toLowerCase();
  return `hsl(${hash(key) % 360} 52% 46%)`;
}

const HANGUL = /^[가-힣]/; // i18n-ignore

/** "Jane Doe" -> "JD", "김명성 STAY" -> "김", "octocat" -> "O". */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "?";
  if (HANGUL.test(words[0])) return words[0][0];
  const letters = words
    .filter((w) => /^[A-Za-z]/.test(w))
    .slice(0, 2)
    .map((w) => w[0].toUpperCase());
  return letters.join("") || words[0][0].toUpperCase();
}

export function isMine(me: Identity | null, email: string, name: string): boolean {
  if (!me) return false;
  if (me.email && email) return me.email.trim().toLowerCase() === email.trim().toLowerCase();
  return !!me.name && me.name === name;
}
