/**
 * The part of a long passage the answer model reads. A passage longer than the model's allowance
 * used to reach it by its first characters only, so a section whose answer sits further down was
 * read and judged silent. The window chosen here holds the most distinct words of the question,
 * then the most of their occurrences, the earliest on a tie. It is a substring of the passage, so
 * a citation copied from it is a span of the stored fragment, checked against the full text.
 */

/** Longest passage text sent to the answer model, in characters. */
export const EXCERPT_CHARS = 4000;
/** Text kept before the first word found, so the window starts with the sentence around it. */
const LEAD_CHARS = 300;

/**
 * A text folded character by character, its length unchanged: lower case, accents removed, so
 * the folded lexemes of the search (`public.search_words`) are found at their place in it.
 */
export function foldInPlace(text: string): string {
  let folded = "";
  for (let i = 0; i < text.length; i++) {
    const unit = text[i] as string;
    const code = unit.charCodeAt(0);
    // A surrogate half stays as it is: folding works on whole letters of the basic plane.
    if (code >= 0xd800 && code <= 0xdfff) folded += unit;
    else folded += (unit.normalize("NFD")[0] ?? unit).toLowerCase()[0] ?? unit;
  }
  return folded;
}

const WORD_CHAR = /[\p{L}\p{N}]/u;

/** Where each term starts a word of the folded text, as sorted offsets. */
function occurrences(folded: string, terms: readonly string[]): number[][] {
  return terms.map((term) => {
    const found: number[] = [];
    if (!term) return found;
    let at = folded.indexOf(term);
    while (at >= 0) {
      if (at === 0 || !WORD_CHAR.test(folded[at - 1] as string)) found.push(at);
      at = folded.indexOf(term, at + 1);
    }
    return found;
  });
}

/** How many of `sorted` fall in [from, to). */
function countIn(sorted: number[], from: number, to: number): number {
  const first = (bound: number) => {
    let lo = 0;
    let hi = sorted.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if ((sorted[mid] as number) < bound) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  return first(to) - first(from);
}

/** A window start moved back to the line or word start before it, never before 0. */
function snapStart(text: string, at: number, floor: number): number {
  if (at <= 0) return 0;
  const line = text.lastIndexOf("\n", at);
  if (line >= floor) return line + 1;
  const space = text.lastIndexOf(" ", at);
  return space >= floor ? space + 1 : at;
}

/** A window end that does not split a surrogate pair. */
function safeEnd(text: string, end: number): number {
  if (end >= text.length) return text.length;
  const code = text.charCodeAt(end - 1);
  return code >= 0xd800 && code <= 0xdbff ? end - 1 : end;
}

/**
 * The excerpt of `text` sent to the model: the whole text when it fits, else the window of
 * `max` characters holding the most of `terms` (folded search lexemes), else its beginning.
 */
export function excerpt(text: string, terms: readonly string[], max = EXCERPT_CHARS): string {
  if (text.length <= max) return text;
  const head = text.slice(0, safeEnd(text, max));
  const wanted = [...new Set(terms.map((t) => t.trim()).filter((t) => t.length > 1))];
  if (wanted.length === 0) return head;
  const found = occurrences(foldInPlace(text), wanted);
  // Each word found gives two starts: with the text before it, and at the word itself, so that
  // two words almost a window apart can still be sent together.
  const starts = new Set<number>([0]);
  for (const list of found)
    for (const at of list) {
      starts.add(snapStart(text, at - LEAD_CHARS, at - LEAD_CHARS * 2));
      starts.add(at);
    }
  let best = { start: 0, distinct: -1, total: -1 };
  for (const start of [...starts].sort((a, b) => a - b)) {
    const end = start + max;
    let distinct = 0;
    let total = 0;
    for (const list of found) {
      const n = countIn(list, start, end);
      if (n > 0) distinct++;
      total += n;
    }
    if (distinct > best.distinct || (distinct === best.distinct && total > best.total))
      best = { start, distinct, total };
  }
  if (best.start === 0) return head;
  return text.slice(best.start, safeEnd(text, best.start + max));
}
