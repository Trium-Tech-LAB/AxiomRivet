// R90: no amount of money in a field of the register, on a screen or in an export. Pure.
//
// An amount is a number beside a currency sign, code or word, or followed by "HT" or "TTC",
// whatever blank separates them (a space, a thin or no-break space, a tab, a line break). The
// text of an item that holds one is refused (the database refuses it too:
// public.tender_holds_amount, which this mirrors and which the tests compare case by case). A
// cited passage is the piece's own text and stays exact where it is stored; wherever one is
// shown or exported its amounts are masked, read with the text around it in its fragment, so
// that a passage cut between a number and its sign shows no number either.
//
// Limit, said in docs/ROADMAP.md (R90, as built): an amount written with no currency and no tax
// mark ("prix : 12 500") is not recognised, and "HT" in front of a number or in "HT/BT" is not
// a mark of one ("HT 20 kV" is a voltage). Where a whole fragment is shown (the audit of R90b),
// every number is masked instead (maskNumbers).

/** Every blank a number or a sign may be separated by, by code point (the database's list). */
export const AMOUNT_BLANKS = [
  9, 10, 11, 12, 13, 32, 160, 5760, 8192, 8193, 8194, 8195, 8196, 8197, 8198, 8199, 8200, 8201,
  8202, 8232, 8233, 8239, 8287, 12288,
];
const S = `[${String.fromCharCode(...AMOUNT_BLANKS)}]`;
/** A letter, a digit or an underscore: what ends or starts a word here (Latin letters). */
const WORD = "a-z0-9_\\u00c0-\\u024f";
const END = `(?![${WORD}])`;
const START = `(?<![${WORD}])`;
const APOSTROPHES = `'${String.fromCharCode(0x2019)}`;
const DASHES = `\\-${String.fromCharCode(0x2013, 0x2014)}`;
/** Digits, each group after at most two separators: it never ends on a separator. */
const NUMBER = `[0-9](?:(?:[.,${APOSTROPHES}]|${S}){0,2}[0-9])*`;
const CURRENCY = `(?:eur|euros?|usd|gbp|chf|cad|xpf|francs?|dollars?)${END}`;
const AFTER = `(?:[.,]?[${DASHES}])?${S}*\\(?(?:(?:[km]${S}?)?(?:€|eur${END}|euros?${END})|us\\$|\\$|£|${CURRENCY}|ht${END}(?!/bt)|ttc${END}|h\\.t\\.?|t\\.t\\.c\\.?|h${S}t${END})`;
const BEFORE = `(?:€|\\$|£|${START}(?:eur|euros?|usd|gbp|chf|cad|xpf))${S}*:?${S}*`;
const AMOUNT = `${NUMBER}${AFTER}|${BEFORE}${NUMBER}`;

/** Whether a text holds an amount of money. Compatibility forms (full-width digits) count. */
export const holdsAmount = (text: string) => new RegExp(AMOUNT, "iu").test(text.normalize("NFKC"));

/** What stands for an amount that is not shown: the same in every locale, and no digit. */
export const AMOUNT_MASK = "[…]";

const mask = (text: string) => text.replace(new RegExp(AMOUNT, "giu"), AMOUNT_MASK);

/** A range of a text, from its first code unit to the one after its last. */
type Range = readonly [number, number];

/**
 * The ranges of a text that hold an amount (every number too when `numbers` is set), read on
 * its shadow with what is written just before and just after it: an amount that starts or ends
 * outside the text, or that mixes full-width and ASCII digits, is seen whole.
 */
function amountRanges(
  text: string,
  around: { before?: string; after?: string } = {},
  options: { numbers?: boolean } = {},
): Range[] {
  const before = around.before ?? "";
  const whole = shadow(`${before}${text}${around.after ?? ""}`);
  const rule = options.numbers ? `${AMOUNT}|${NUMBER}` : AMOUNT;
  const ranges: Range[] = [];
  for (const found of whole.matchAll(new RegExp(rule, "giu"))) {
    const from = Math.max(found.index - before.length, 0);
    const to = Math.min(found.index + found[0].length - before.length, text.length);
    if (to > from) ranges.push([from, to]);
  }
  return ranges;
}

/**
 * A text with every range given masked, ranges that overlap or touch as one mask. An amount
 * left that only its compatibility form shows is masked on that form, rather than shown.
 */
function withMasks(text: string, ranges: Range[]) {
  let out = "";
  let at = 0;
  let open: [number, number] | null = null;
  for (const [from, to] of [...ranges].sort((a, b) => a[0] - b[0] || a[1] - b[1])) {
    if (open && from <= open[1]) open[1] = Math.max(open[1], to);
    else {
      if (open) {
        out += text.slice(at, open[0]) + AMOUNT_MASK;
        at = open[1];
      }
      open = [from, to];
    }
  }
  if (open) {
    out += text.slice(at, open[0]) + AMOUNT_MASK;
    at = open[1];
  }
  out += text.slice(at);
  return holdsAmount(out) ? mask(out.normalize("NFKC")) : out;
}

/** A text as it is shown or exported: its amounts replaced, the rest word for word. */
export const maskAmounts = (text: string) => withMasks(text, amountRanges(text));

/** Characters of the fragment read on each side of a passage to mask it. */
export const AMOUNT_CONTEXT = 32;

/**
 * A passage as it is shown or exported, read with what its fragment writes just before and
 * just after it: an amount that starts or ends outside the passage is masked in it too.
 */
export function maskPassage(passage: string, before = "", after = "") {
  return withMasks(passage, [
    ...amountRanges(passage),
    ...amountRanges(passage, { before, after }),
  ]);
}

/** Every place a fragment writes a passage at, by the passage's first code unit. */
function placesOf(fragment: string, passage: string) {
  const places: number[] = [];
  if (passage === "") return places;
  for (let at = fragment.indexOf(passage); at >= 0; at = fragment.indexOf(passage, at + 1))
    places.push(at);
  return places;
}

/**
 * A passage as it is shown or exported, read in the fragment that writes it. A fragment may
 * write the passage more than once: it is read at every place, and what any place makes an
 * amount of is masked, so that two places each making a different number of it an amount show
 * neither.
 */
export function maskPassageIn(fragment: string, passage: string) {
  return withMasks(passage, [
    ...amountRanges(passage),
    ...placesOf(fragment, passage).flatMap((at) =>
      amountRanges(passage, {
        before: fragment.slice(Math.max(0, at - AMOUNT_CONTEXT), at),
        after: fragment.slice(at + passage.length, at + passage.length + AMOUNT_CONTEXT),
      }),
    ),
  ]);
}

/** A decimal digit of any script, and the digits that follow it across at most two separators. */
const ANY_NUMBER = new RegExp(`\\p{Nd}(?:(?:[.,${APOSTROPHES}]|${S}){0,2}\\p{Nd})*`, "gu");

/**
 * A text shown with no number at all: its amounts masked with their sign, then every number
 * left. For a whole fragment of a tender piece shown to be read, not cited: a price table
 * writes amounts with no currency beside them, which the rule of an amount does not see.
 */
export const maskNumbers = (text: string) => maskAmounts(text).replace(ANY_NUMBER, AMOUNT_MASK);

/**
 * A text of the same length, code unit for code unit, where a character whose compatibility form
 * is one character is written as that form (full-width or superscript digits, full-width signs)
 * and a decimal digit of any other script as "0": the rule of an amount read on it finds the
 * amounts the text writes in those forms, at their own place.
 */
export function shadow(text: string): string {
  let out = "";
  for (const ch of text) {
    const form = ch.normalize("NFKC");
    if (/\p{Nd}/u.test(ch) || /^[0-9]$/.test(form))
      out += (/^[0-9]$/.test(form) ? form : "0").repeat(ch.length);
    else out += form.length === ch.length ? form : ch;
  }
  return out;
}

/**
 * R91: a text as it is handed to be read for something other than its prices: each amount the
 * rule recognises replaced by the mask, and the way back. `span` gives, for a range of the
 * masked text, the range of the original that writes it; a range that starts or ends inside a
 * mask takes the whole amount, so that a passage cut inside a mask never names part of one.
 */
export function maskForReading(
  text: string,
  around: { before?: string; after?: string } = {},
  options: { numbers?: boolean } = {},
): {
  text: string;
  span: (start: number, end: number) => [number, number];
} {
  // Each piece of the masked text, with the range of the original it stands for.
  const pieces: { at: number; length: number; from: number; to: number; masked: boolean }[] = [];
  let masked = "";
  let at = 0;
  const push = (from: number, to: number, mask: boolean) => {
    if (to <= from) return;
    const written = mask ? AMOUNT_MASK : text.slice(from, to);
    pieces.push({ at: masked.length, length: written.length, from, to, masked: mask });
    masked += written;
  };
  // Read with what the neighbouring fragments write (an amount split between two of them is
  // masked on both sides) and on its shadow, so that compatibility and other scripts' digits are
  // seen at their own place. R92b: a price table read as text writes its amounts with no sign:
  // there every number goes.
  for (const [start, to] of amountRanges(text, around, options)) {
    const from = Math.max(start, at);
    if (to <= from) continue;
    push(at, from, false);
    push(from, to, true);
    at = to;
  }
  push(at, text.length, false);
  const original = (offset: number, end: boolean) => {
    for (const p of pieces) {
      const inside = end ? offset > p.at && offset <= p.at + p.length : offset < p.at + p.length;
      if (!inside || offset < p.at) continue;
      if (p.masked) return end ? p.to : p.from;
      return p.from + (offset - p.at);
    }
    return text.length;
  };
  return {
    text: masked,
    span: (start, end) => {
      const from = original(start, false);
      return [from, end > start ? Math.max(from, original(end, true)) : from];
    },
  };
}

/**
 * R92b: a stored passage as a screen shows it, masked by the very rule it was read under
 * (`maskForReading`): on the shadow of the text, with what its fragment and the neighbouring
 * fragments write around it, every number gone when `numbers` is set. A passage the fragment
 * writes more than once is read at every place, and what any place masks is masked.
 */
export function shownPassage(
  fragment: string,
  passage: string,
  around: { before?: string; after?: string } = {},
  options: { numbers?: boolean } = {},
) {
  const read = (before: string, after: string) =>
    amountRanges(
      passage,
      { before: before.slice(-2 * AMOUNT_CONTEXT), after: after.slice(0, 2 * AMOUNT_CONTEXT) },
      options,
    );
  return withMasks(passage, [
    ...read("", ""),
    ...placesOf(fragment, passage).flatMap((at) =>
      read(
        `${around.before ?? ""}${fragment.slice(0, at)}`,
        `${fragment.slice(at + passage.length)}${around.after ?? ""}`,
      ),
    ),
  ]);
}
