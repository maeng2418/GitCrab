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
