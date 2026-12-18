/** A file's text with "\n" only, and the ending that followed each line in the file. */
export interface SplitText {
  text: string;
  eols: string[];
}

const EOL = /\r\n|\r|\n/g;

/**
 * Splits file text for a textarea, which only knows "\n", remembering every line's own ending.
 * A lone "\r" counts as an ending too: the textarea would turn it into "\n" anyway.
 */
export function splitEols(raw: string): SplitText {
  return { text: raw.replace(EOL, "\n"), eols: raw.match(EOL) ?? [] };
}

/** Above this many line pairs the changed part is not aligned line by line (the table would be huge). */
const ALIGN_LIMIT = 4_000_000;

/**
 * For each line of `now`, the index of the line of `old` it is, or -1 for a new line. Lines are
 * paired by a longest common subsequence, so a line that only moved up or down is still found.
 * A run of changed lines that replaces as many old lines is paired in order (an edit in place).
 */
function alignLines(old: string[], now: string[]): number[] {
  const at: number[] = Array.from({ length: now.length }, () => -1);
  const n = old.length;
  const m = now.length;
  const matches: [number, number][] = [];
  if (n * m <= ALIGN_LIMIT) {
    // lcs[i * w + j]: length of the longest common subsequence of old[i..] and now[j..].
    const w = m + 1;
    const lcs = new Uint32Array((n + 1) * w);
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        lcs[i * w + j] = old[i] === now[j] ? lcs[(i + 1) * w + j + 1] + 1 : Math.max(lcs[(i + 1) * w + j], lcs[i * w + j + 1]);
      }
    }
    for (let i = 0, j = 0; i < n && j < m;) {
      if (old[i] === now[j]) matches.push([i++, j++]);
      else if (lcs[(i + 1) * w + j] >= lcs[i * w + j + 1]) i++;
      else j++;
    }
  }
  matches.push([n, m]);
  let i = 0;
  let j = 0;
  for (const [mi, mj] of matches) {
    // Between two paired lines: the same number of lines on both sides is an edit in place.
    if (mi - i === mj - j) for (let k = 0; j + k < mj; k++) at[j + k] = i + k;
    if (mj < m) at[mj] = mi;
    i = mi + 1;
    j = mj + 1;
  }
  return at;
}

/**
 * Puts the line endings back on edited text. Lines the edit left alone keep their own ending, so a
 * file that mixes LF and CRLF is not rewritten as a whole; new lines take the file's usual ending.
 */
export function joinEols(original: SplitText, edited: string): string {
  const { eols } = original;
  const count = (eol: string) => eols.filter((e) => e === eol).length;
  // The ending most lines have; "\n" wins a tie and names a file without any.
  const usual = ["\n", "\r\n", "\r"].reduce((best, eol) => (count(eol) > count(best) ? eol : best));
  const now = edited.replace(EOL, "\n").split("\n");
  if (count(usual) === eols.length) return now.join(usual);

  // Most of a file is untouched: only the lines between the unchanged start and end are aligned.
  const old = original.text.split("\n");
  const shorter = Math.min(old.length, now.length);
  let head = 0;
  while (head < shorter && old[head] === now[head]) head++;
  let tail = 0;
  while (tail < shorter - head && old[old.length - 1 - tail] === now[now.length - 1 - tail]) tail++;
  const middle = alignLines(old.slice(head, old.length - tail), now.slice(head, now.length - tail));

  const ends: string[] = [];
  for (let i = 0; i < now.length - 1; i++) {
    let at = i;
    if (i >= now.length - tail) at = i - now.length + old.length;
    else if (i >= head) at = middle[i - head] < 0 ? -1 : middle[i - head] + head;
    ends.push(eols[at] ?? usual);
    // "\r" then an empty line ending in "\n" would read back as one "\r\n": the empty line would be gone.
    if (i > 0 && ends[i - 1] === "\r" && now[i] === "" && ends[i] === "\n") ends[i] = "\r";
  }
  const out = now.map((line, i) => line + (ends[i] ?? "")).join("");
  // Whatever the endings, the lines written must be the lines edited.
  return splitEols(out).text === now.join("\n") ? out : now.join(usual);
}
