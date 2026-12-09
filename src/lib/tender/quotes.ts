// R91: the equipment a quote prices, against the requirements. Pure: what the rules propose for
// a quote (the lines whose tag it names, its reference and its dates), the comparison of R22 run
// on a quote read without its amounts, and what of it is kept. The database access lives in
// quotes.server.ts; the bench calls this directly.
import { locatePassage, MIN_PASSAGE_CHARS, norm } from "../assessment/verify";
import { type Candidate, type Comparison, compareDatasheet, readValue } from "../datasheet/compare";
import {
  emergencyLightingVersion,
  type FireSafetyReason,
  fireSafetyReason,
} from "../datasheet/fire-safety";
import type { DatasheetInput, DocumentLanguage } from "../datasheet/values";
import type { DatasheetModel, Prompt } from "../llm";
import { AMOUNT_CONTEXT, holdsAmount, maskForReading, shownPassage } from "./amounts";

/** A cited passage as the database keeps it. */
const MAX_PASSAGE_CHARS = 4000;

// --- What the rules propose ---------------------------------------------------------------------

const TAG = /^[A-Z][A-Z0-9]{0,9}[-_./ ]?[0-9]{1,6}[A-Z]{0,2}$/;

/**
 * Whether a text names an equipment tag, as the database reads it (`text_names_tag`): the tag
 * with any separator or none between its letters and its number, and not inside a longer code.
 */
export function textNamesTag(text: string, tag: string): boolean {
  const upper = tag.toUpperCase();
  if (!TAG.test(upper)) return false;
  const number = /[0-9]+[A-Z]{0,2}$/.exec(upper)?.[0] ?? "";
  const stem = upper.slice(0, upper.length - number.length).replace(/[-_./ ]$/, "");
  return new RegExp(
    `(?<![\\p{L}\\p{N}]|[\\p{L}\\p{N}][-_.])${stem}[-_./ ]?${number}(?![\\p{L}\\p{N}]|[-_.][\\p{L}\\p{N}])`,
    "u",
  ).test(text.toUpperCase().replace(/[‐-―−]/g, "-"));
}

const MONTHS: Record<string, number> = {
  janvier: 1,
  fevrier: 2,
  mars: 3,
  avril: 4,
  mai: 5,
  juin: 6,
  juillet: 7,
  aout: 8,
  septembre: 9,
  octobre: 10,
  novembre: 11,
  decembre: 12,
  january: 1,
  february: 2,
  march: 3,
  april: 4,
  may: 5,
  june: 6,
  july: 7,
  august: 8,
  september: 9,
  october: 10,
  november: 11,
  december: 12,
};
const MONTH_NAME = Object.keys(MONTHS).join("|");
/** A day written in full ("12 mars 2026", "3 April 2026", "April 3, 2026") or as 12/03/2026. */
const DAY = `(?:\\d{1,2}(?:er|st|nd|rd|th)? (?:${MONTH_NAME}) \\d{4}|(?:${MONTH_NAME}) \\d{1,2}(?:st|nd|rd|th)?,? \\d{4}|\\d{1,2}[/.-]\\d{1,2}[/.-]\\d{4}|\\d{4}-\\d{2}-\\d{2})`;

const iso = (year: number, month: number, day: number) => {
  const date = new Date(Date.UTC(year, month - 1, day));
  // A day the calendar does not have ("31/02/2026") is no day.
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || year < 1990)
    return null;
  if (date.getUTCDate() !== day || year > 2199) return null;
  return date.toISOString().slice(0, 10);
};

/**
 * The day a text writes, as yyyy-mm-dd, or null. A numeric date is read day first in a French
 * piece; in an English one only when it can be read one way (a day above 12, or day and month
 * equal): the rules propose nothing they would have to guess.
 */
function dayOf(written: string, language: DocumentLanguage): string | null {
  const text = written.toLowerCase();
  let m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (m) return iso(Number(m[1]), Number(m[2]), Number(m[3]));
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(text);
  if (m) {
    const [a, b, year] = [Number(m[1]), Number(m[2]), Number(m[3])];
    if (language === "french" || a > 12 || a === b) return iso(year, b, a);
    return null;
  }
  m = new RegExp(`^(\\d{1,2})(?:er|st|nd|rd|th)? (${MONTH_NAME}) (\\d{4})$`).exec(text);
  if (m) return iso(Number(m[3]), MONTHS[m[2] ?? ""] ?? 0, Number(m[1]));
  m = new RegExp(`^(${MONTH_NAME}) (\\d{1,2})(?:st|nd|rd|th)?,? (\\d{4})$`).exec(text);
  if (m) return iso(Number(m[3]), MONTHS[m[1] ?? ""] ?? 0, Number(m[2]));
  return null;
}

const later = (day: string, count: number, unit: "day" | "week" | "month") => {
  const date = new Date(`${day}T00:00:00Z`);
  if (unit === "month") {
    const wanted = date.getUTCDate();
    date.setUTCMonth(date.getUTCMonth() + count);
    // "Three months" from the 31st ends on the last day of a shorter month.
    if (date.getUTCDate() !== wanted) date.setUTCDate(0);
  } else date.setUTCDate(date.getUTCDate() + count * (unit === "week" ? 7 : 1));
  return date.toISOString().slice(0, 10);
};

export type QuoteDetailProposal = {
  supplierReference: string | null;
  quotedOn: string | null;
  validUntil: string | null;
};

/**
 * What the rules propose for a quote from its own text, for a person to confirm or correct: the
 * reference written after the word that names the quote, the day written after it or after
 * "date", and the day its prices hold until, written as a day or as a duration from its date.
 * Fixed patterns, no model; a field the text does not write plainly is left empty.
 */
export function proposeQuoteDetail(text: string, language: DocumentLanguage): QuoteDetailProposal {
  // Accents folded and blanks as one space: the patterns read "réf.", "validité", a no-break
  // space; what is proposed is cut from the folded text, which keeps every other character.
  const folded = text.normalize("NFKD").replace(/\p{M}/gu, "").replace(/\s+/g, " ");
  const reference = new RegExp(
    "(?<![\\p{L}\\p{N}])(?:devis|offre(?: de prix)?|proposition|quotation|quote|proposal|offer)" +
      "(?: (?:n[o°.]{0,2}|number|ref(?:erence)?\\.?|#))? ?:? ?" +
      "([A-Z0-9][A-Z0-9_/.-]{2,38}[A-Z0-9])(?![\\p{L}\\p{N}])",
    "iu",
  ).exec(folded);
  // A reference holds a digit ("FAB-DV-2041"): a word after "Devis" is not one.
  const supplierReference =
    reference?.[1] && /\d/.test(reference[1]) && !holdsAmount(reference[1]) ? reference[1] : null;

  const dated = new RegExp(
    `(?:(?<![\\p{L}\\p{N}])(?:du|en date du|date du|dated|date|of|le) ?:? ?)(${DAY})`,
    "iu",
  );
  // The day written beside the reference first, else the first day written after "date".
  const beside = reference
    ? dated.exec(folded.slice(reference.index, reference.index + 200))
    : null;
  const quotedOn = dayOf((beside ?? dated.exec(folded))?.[1] ?? "", language);

  const VALID = "(?<![\\p{L}\\p{N}])(?:valable|validite|valid|validity)(?![\\p{L}\\p{N}])";
  const until = new RegExp(
    `${VALID}[^.\\n]{0,60}?(?:jusqu ?['’] ?au|jusqu au|until|up to|:) ?(?:le )?(${DAY})`,
    "iu",
  ).exec(folded);
  const during = new RegExp(
    `${VALID}[^.\\n\\d]{0,60}?(\\d{1,3}) ?(jours?|days?|semaines?|weeks?|mois|months?)(?![\\p{L}\\p{N}])`,
    "iu",
  ).exec(folded);
  let validUntil = dayOf(until?.[1] ?? "", language);
  if (!validUntil && during && quotedOn) {
    const unit = /^(?:j|d)/i.test(during[2] ?? "")
      ? "day"
      : /^(?:s|w)/i.test(during[2] ?? "")
        ? "week"
        : "month";
    validUntil = later(quotedOn, Number(during[1]), unit);
  }
  // A validity before the quote's own day is a misreading: nothing is proposed.
  if (validUntil && quotedOn && validUntil < quotedOn) validUntil = null;
  return { supplierReference, quotedOn, validUntil };
}

/** Letters and digits of a reference, upper case: "AF-3000" and "af 3000" are one reference. */
const referenceKey = (text: string) =>
  text
    .normalize("NFKD")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");

/**
 * Whether the reference of the model priced is written in what was submitted for the line (the
 * title and the code of its datasheet, the datasheet's text): `written`, `not_written`, or
 * `unread` when the reference is too short to be looked for or nothing was submitted to read.
 * Information for a person, never a gap: a datasheet may name its model another way.
 */
export function pricedReferenceState(
  reference: string,
  submitted: string[],
): "written" | "not_written" | "unread" {
  const key = referenceKey(reference);
  const text = submitted.map(referenceKey).join(" ");
  if (key.length < 4 || text.trim() === "") return "unread";
  return text.includes(key) ? "written" : "not_written";
}

// --- The comparison -----------------------------------------------------------------------------

/**
 * Why a quote follows the fire safety exception (R28), or null: a line it is linked to is of a
 * smoke control or sprinkler work package, or the quote, its name or the lines it is linked to
 * name a fire or smoke damper, emergency lighting, fire alarm equipment or a sprinkler. Nobody
 * marks a quote: a false positive only keeps "within" rows out.
 */
export function quoteFireSafety(quote: {
  workPackageIds: string[];
  smokePackages: ReadonlySet<string>;
  sprinklerPackages: ReadonlySet<string>;
  lowCurrentPackages: ReadonlySet<string>;
  /** The file name, the text of the quote, the tags and designations of the linked lines. */
  text: string;
}): FireSafetyReason | null {
  let reason: FireSafetyReason | null = null;
  for (const workPackageId of quote.workPackageIds) {
    const found = fireSafetyReason({ ...quote, workPackageId, marked: null });
    if (found === "package") return found;
    reason ??= found;
  }
  return reason;
}

export type QuoteComparison = Comparison & {
  /** Values found within their bound and not kept: a fire safety quote or requirement. */
  notShown: number;
};

/**
 * R22's comparison on a quote. The quote is read without its amounts: each fragment is handed
 * to the model with the amounts the rule recognises replaced (`maskForReading`), so that a price
 * is neither sent nor proposed as a value; a passage the model cites is then taken back to the
 * fragment's own words, where the server reads the value again, as the database will. On a fire
 * safety quote, and for an emergency lighting requirement in any quote, a value found within its
 * bound is counted and not kept: possible gaps only.
 */
export async function compareQuote(
  model: DatasheetModel,
  input: {
    language: DocumentLanguage;
    fragments: { id: string; text: string }[];
    requirements: Candidate[];
    fireSafety: boolean;
  },
  prompt: (input: DatasheetInput) => Prompt,
): Promise<QuoteComparison> {
  // Each fragment masked with what its neighbours write next to it in the prompt: an amount
  // split between two fragments ("12 500" | "€ HT") is masked in both.
  const read = new Map(
    input.fragments.map((f, i) => [
      f.id,
      {
        own: f.text,
        ...maskForReading(f.text, {
          before: `${input.fragments[i - 1]?.text.slice(-AMOUNT_CONTEXT) ?? ""}\n`,
          after: `\n${input.fragments[i + 1]?.text.slice(0, AMOUNT_CONTEXT) ?? ""}`,
        }),
      },
    ]),
  );
  const result = await compareDatasheet(
    model,
    {
      language: input.language,
      fragments: input.fragments.map((f) => ({ id: f.id, text: read.get(f.id)?.text ?? "" })),
      requirements: input.requirements,
    },
    prompt,
  );
  const emergencyLighting = new Set(
    input.requirements
      .filter((r) =>
        emergencyLightingVersion({
          text: r.text,
          passage: r.passage,
          quantity_kind: r.quantity?.kind ?? null,
          unit: r.quantity?.unit ?? null,
        }),
      )
      .map((r) => r.requirementId),
  );
  let removed = result.removed;
  let notShown = 0;
  const rows: Comparison["rows"] = [];
  for (const row of result.rows) {
    let characteristic = row.characteristic;
    if (characteristic) {
      const fragment = read.get(characteristic.fragmentId);
      const at = fragment ? fragment.text.indexOf(characteristic.passage) : -1;
      const [start, end] =
        fragment && at >= 0 ? fragment.span(at, at + characteristic.passage.length) : [0, 0];
      // The fragment's own words, amounts included: what the database keeps, exact.
      const passage = fragment ? locatePassage(fragment.own, fragment.own.slice(start, end)) : null;
      const value =
        passage && characteristic.value !== null && characteristic.unit !== null
          ? readValue(input.language, passage, characteristic.value, characteristic.unit)
          : null;
      if (
        !passage ||
        passage.length > MAX_PASSAGE_CHARS ||
        norm(passage).length < MIN_PASSAGE_CHARS ||
        // A value the fragment's own words do not state as the masked ones did is not kept.
        (characteristic.value !== null &&
          (value?.value !== characteristic.value || value.unit !== characteristic.unit))
      ) {
        removed++;
        continue;
      }
      characteristic = { ...characteristic, passage };
    }
    if (
      row.flag === "within" &&
      (input.fireSafety || emergencyLighting.has(row.requirement?.requirementId ?? ""))
    ) {
      notShown++;
      continue;
    }
    rows.push({ ...row, characteristic });
  }
  return {
    ...result,
    outcome: result.outcome === "compared" && rows.length === 0 ? "nothing_found" : result.outcome,
    rows,
    removed,
    notShown,
  };
}

/**
 * A passage of a quote as a screen or an export shows it: its amounts masked by the rule it was
 * read under (R92b review: on the shadow, with the neighbouring fragments around it).
 */
export const shownQuotePassage = (
  fragmentText: string,
  passage: string,
  around: { before?: string; after?: string } = {},
) => shownPassage(fragmentText, passage, around);
