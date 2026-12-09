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

/** A text as it is shown or exported: its amounts replaced, the rest word for word. */
export const maskAmounts = (text: string) => {
  const masked = mask(text);
  // An amount only its compatibility form shows: the form is masked, rather than shown.
  return holdsAmount(masked) ? mask(masked.normalize("NFKC")) : masked;
};

/** Characters of the fragment read on each side of a passage to mask it. */
export const AMOUNT_CONTEXT = 32;

/**
 * A passage as it is shown or exported, read with what its fragment writes just before and
 * just after it: an amount that starts or ends outside the passage is masked in it too.
 */
export function maskPassage(passage: string, before = "", after = "") {
  const whole = `${before}${passage}${after}`;
  const start = before.length;
  const end = start + passage.length;
  let out = "";
  let at = start;
  for (const found of whole.matchAll(new RegExp(AMOUNT, "giu"))) {
    const from = found.index;
    const to = from + found[0].length;
    if (to <= start || from >= end) continue;
    out += whole.slice(at, Math.max(from, start)) + AMOUNT_MASK;
    at = Math.min(to, end);
  }
  return maskAmounts(out + whole.slice(at, end));
}

const masks = (text: string) => text.split(AMOUNT_MASK).length - 1;

/**
 * A passage as it is shown or exported, read in the fragment that writes it. A fragment may
 * write the passage more than once: it is read at every place, and the reading that masks the
 * most is the one shown, so that an amount one place makes of it is never shown.
 */
export function maskPassageIn(fragment: string, passage: string) {
  let shown = maskPassage(passage);
  if (passage === "") return shown;
  for (let at = fragment.indexOf(passage); at >= 0; at = fragment.indexOf(passage, at + 1)) {
    const here = maskPassage(
      passage,
      fragment.slice(Math.max(0, at - AMOUNT_CONTEXT), at),
      fragment.slice(at + passage.length, at + passage.length + AMOUNT_CONTEXT),
    );
    if (masks(here) > masks(shown)) shown = here;
  }
  return shown;
}

/** A decimal digit of any script, and the digits that follow it across at most two separators. */
const ANY_NUMBER = new RegExp(`\\p{Nd}(?:(?:[.,${APOSTROPHES}]|${S}){0,2}\\p{Nd})*`, "gu");

/**
 * A text shown with no number at all: its amounts masked with their sign, then every number
 * left. For a whole fragment of a tender piece shown to be read, not cited: a price table
 * writes amounts with no currency beside them, which the rule of an amount does not see.
 */
export const maskNumbers = (text: string) => maskAmounts(text).replace(ANY_NUMBER, AMOUNT_MASK);
