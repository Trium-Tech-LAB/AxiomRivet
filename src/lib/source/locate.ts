/**
 * Locating a cited passage, or a searched text, in the text runs of one PDF page, as pdf.js
 * gives them. Spacing is ignored: the stored fragment joined the runs with its own spaces and line
 * breaks (src/lib/specification/split.ts), so only the visible characters are compared.
 */

/** A text run of a page: its string, and where pdf.js placed it. */
export type Run = { str: string; transform: number[]; width: number; fontName?: string };
/** Characters [from, to) of run `run`, counted in the NFC form of its string. */
export type Span = { run: number; from: number; to: number };
export type Box = { left: number; top: number; width: number; height: number };

const visible = (c: string) => {
  const code = c.codePointAt(0) ?? 0;
  return code >= 32 && code !== 127 && !/\s/u.test(c);
};
// Per UTF-16 unit, so that every index of the stripped text maps back to one unit of a run.
const strip = (text: string) => text.normalize("NFC").split("").filter(visible).join("");
const fold = (text: string) =>
  text
    .split("")
    .map((c) => {
      const lower = c.toLowerCase();
      return lower.length === 1 ? lower : c;
    })
    .join("");

function index(runs: readonly Pick<Run, "str">[]) {
  let text = "";
  const at: { run: number; offset: number }[] = [];
  runs.forEach((r, run) => {
    const s = r.str.normalize("NFC");
    for (let offset = 0; offset < s.length; offset++) {
      const c = s[offset] as string;
      if (!visible(c)) continue;
      text += c;
      at.push({ run, offset });
    }
  });
  return { text, at };
}

function starts(text: string, needle: string) {
  const found: number[] = [];
  for (let i = text.indexOf(needle); i >= 0; i = text.indexOf(needle, i + 1)) found.push(i);
  return found;
}

function spans(at: { run: number; offset: number }[], start: number, length: number): Span[] {
  const out: Span[] = [];
  for (const { run, offset } of at.slice(start, start + length)) {
    const last = out.at(-1);
    if (last && last.run === run) last.to = offset + 1;
    else out.push({ run, from: offset, to: offset + 1 });
  }
  return out;
}

/**
 * The cited passage on the page: of its occurrences, the one nearest to its place in the fragment
 * (a short value such as "3" may appear many times on a page). Empty when it is not on the page.
 */
export function locatePassage(
  runs: readonly Pick<Run, "str">[],
  passage: string,
  fragmentText = "",
): Span[] {
  const { text, at } = index(runs);
  const needle = strip(passage);
  if (!needle) return [];
  const hits = starts(text, needle);
  const [first] = hits;
  if (first === undefined) return [];
  let expected = -1;
  const before = fragmentText.indexOf(passage);
  const head = strip(fragmentText).slice(0, 40);
  const fragmentAt = head ? text.indexOf(head) : -1;
  if (fragmentAt >= 0 && before >= 0)
    expected = fragmentAt + strip(fragmentText.slice(0, before)).length;
  const best =
    expected < 0
      ? first
      : hits.reduce((a, b) => (Math.abs(b - expected) < Math.abs(a - expected) ? b : a));
  return spans(at, best, needle.length);
}

/** Every occurrence of a searched text on the page, case and spacing ignored. */
export function findOnPage(runs: readonly Pick<Run, "str">[], query: string): Span[][] {
  const { text, at } = index(runs);
  const needle = fold(strip(query));
  if (!needle) return [];
  return starts(fold(text), needle).map((start) => spans(at, start, needle.length));
}

/**
 * The box over the characters of a span, in viewport pixels. `measure` gives the advance of a
 * text in the run's font; the run's width scales it, as pdf.js's own text layer does.
 * shortcut: horizontal text only (a rotated run gets a box along the x axis); upgrade when a
 * cited piece has rotated pages.
 */
export function spanBox(
  run: Run,
  span: Span,
  toViewport: (x: number, y: number) => number[],
  scale: number,
  measure: (text: string) => number,
): Box {
  const s = run.str.normalize("NFC");
  const [x = 0, y = 0] = toViewport(run.transform[4] ?? 0, run.transform[5] ?? 0);
  const height = Math.hypot(run.transform[2] ?? 0, run.transform[3] ?? 0) * scale;
  const width = run.width * scale;
  const total = measure(s) || 1;
  const left = x + (measure(s.slice(0, span.from)) / total) * width;
  return {
    left: left - 1,
    top: y - height,
    width: (measure(s.slice(span.from, span.to)) / total) * width + 2,
    height: height * 1.25,
  };
}
