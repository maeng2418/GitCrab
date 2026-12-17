/** A file's text with "\n" only, and the ending that followed each line in the file. */
export interface SplitText {
  text: string;
  eols: string[];
}

/** Splits file text for a textarea, which only knows "\n", remembering every line's own ending. */
export function splitEols(raw: string): SplitText {
  return { text: raw.replace(/\r\n/g, "\n"), eols: raw.match(/\r\n|\n/g) ?? [] };
}

/**
 * Puts the line endings back on edited text. Lines the edit left alone keep their own ending, so a
 * file that mixes LF and CRLF is not rewritten as a whole; new lines take the file's usual ending.
 */
export function joinEols(original: SplitText, edited: string): string {
  const { eols } = original;
  const crlf = eols.filter((e) => e === "\r\n").length;
  const usual = crlf > eols.length - crlf ? "\r\n" : "\n";
  const now = edited.replace(/\r\n/g, "\n").split("\n");
  if (crlf === 0 || crlf === eols.length) return now.join(usual);

  const old = original.text.split("\n");
  const shorter = Math.min(old.length, now.length);
  let head = 0;
  while (head < shorter && old[head] === now[head]) head++;
  let tail = 0;
  while (tail < shorter - head && old[old.length - 1 - tail] === now[now.length - 1 - tail]) tail++;

  let out = "";
  for (let i = 0; i < now.length; i++) {
    out += now[i];
    if (i === now.length - 1) break;
    // The line's place in the original file: same index before the edit, counted from the end after it.
    const fromEnd = i >= now.length - tail;
    const same = i < head || old.length === now.length;
    const at = fromEnd ? i - now.length + old.length : same ? i : -1;
    out += eols[at] ?? usual;
  }
  return out;
}
