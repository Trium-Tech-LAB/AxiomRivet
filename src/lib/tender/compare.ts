// R87: the tender documents as priced, set against the signed baseline. Pure: two pieces already
// paired by a person are compared here, by the server, without a model and without the rule
// engine (second separation). Nothing here reads a price.
//
// A text piece is compared article by article, a workbook row by row. What cannot be matched is
// counted on each side, never reported as a change.
import { createHash } from "node:crypto";

/** One run of any white space, the non-breaking ones included; `tender_normal_text` in SQL. */
const SPACES = /[ \t\n\r\f\v\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+/g;

/** A text as the comparison reads it: two clauses that differ only by their spaces are equal. */
export const normalText = (text: string) => text.replace(SPACES, " ").replace(/^ | $/g, "");

const digest = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");

/**
 * An article or row number as a key: "02.1." is "2.1", "a.2" is "A.2". A segment that is not a
 * number is kept, so that "A.2" and "B.2" stay two articles.
 */
export function articleKey(written: string | null | undefined): string | null {
  if (!written) return null;
  const segments = written
    .trim()
    .replace(/^art(?:icle)?\.?\s*/iu, "")
    .replace(/[\s.)\-–:]+$/u, "")
    .split(".")
    .map((segment) => segment.trim());
  if (segments.some((s) => !/^[0-9A-Za-z]{1,12}$/.test(s))) return null;
  const key = segments
    .map((s) => (/^\d+$/.test(s) ? BigInt(s).toString() : s.toUpperCase()))
    .join(".");
  // A finding's detail holds values of 50 characters at most.
  return key.length <= 50 ? key : null;
}

// --- Text pieces -----------------------------------------------------------------------------

export type TextFragment = { id: string; article: string | null; text: string };

export type ArticleDifference = {
  kind: "article_only_in_tender" | "article_only_in_baseline" | "article_changed";
  article: string;
  /** The fragments the difference rests on: every fragment left unmatched, per side. */
  tender: TextFragment[];
  baseline: TextFragment[];
  /** For a changed article one of whose sides has no unmatched fragment: what to cite there. */
  citeTender: TextFragment[];
  citeBaseline: TextFragment[];
};

export type TextComparison = {
  differences: ArticleDifference[];
  counts: {
    /** Articles carried by both pieces, and those among them whose text is the same. */
    articlesCompared: number;
    articlesIdentical: number;
    /** Fragments without an article number that found no fragment of the same text. */
    unnumberedUnmatchedTender: number;
    unnumberedUnmatchedBaseline: number;
  };
};

/** The fragments of each side that no fragment of the other side equals, text for text. */
function unmatched(tender: TextFragment[], baseline: TextFragment[]) {
  const left = new Map<string, TextFragment[]>();
  for (const f of baseline) {
    const key = normalText(f.text);
    left.set(key, [...(left.get(key) ?? []), f]);
  }
  const onlyTender: TextFragment[] = [];
  for (const f of tender) {
    const same = left.get(normalText(f.text));
    if (same?.length) same.shift();
    else onlyTender.push(f);
  }
  return { onlyTender, onlyBaseline: [...left.values()].flat() };
}

function byArticle(fragments: TextFragment[]) {
  const numbered = new Map<string, TextFragment[]>();
  const without: TextFragment[] = [];
  for (const f of fragments) {
    const key = articleKey(f.article);
    if (key === null) without.push(f);
    else numbered.set(key, [...(numbered.get(key) ?? []), f]);
  }
  return { numbered, without };
}

/**
 * Two text pieces, article by article: an article one side alone carries, or whose fragments do
 * not read the same on both sides. A fragment without a number is matched by its exact text only.
 */
export function compareText(tender: TextFragment[], baseline: TextFragment[]): TextComparison {
  const t = byArticle(tender);
  const b = byArticle(baseline);
  const differences: ArticleDifference[] = [];
  let articlesCompared = 0;
  let articlesIdentical = 0;
  for (const [article, mine] of t.numbered) {
    const theirs = b.numbered.get(article);
    if (!theirs) {
      differences.push({
        kind: "article_only_in_tender",
        article,
        tender: mine,
        baseline: [],
        citeTender: mine,
        citeBaseline: [],
      });
      continue;
    }
    articlesCompared++;
    // The same text cut otherwise (a page break that moved cuts a PDF article in two) is the
    // same article: the fragments are compared one by one only when the whole text differs.
    const whole = (fragments: TextFragment[]) => normalText(fragments.map((f) => f.text).join(" "));
    const { onlyTender, onlyBaseline } =
      whole(mine) === whole(theirs)
        ? { onlyTender: [], onlyBaseline: [] }
        : unmatched(mine, theirs);
    if (onlyTender.length === 0 && onlyBaseline.length === 0) articlesIdentical++;
    else
      differences.push({
        kind: "article_changed",
        article,
        tender: onlyTender,
        baseline: onlyBaseline,
        citeTender: onlyTender.length ? onlyTender : mine.slice(0, 1),
        citeBaseline: onlyBaseline.length ? onlyBaseline : theirs.slice(0, 1),
      });
  }
  for (const [article, theirs] of b.numbered)
    if (!t.numbered.has(article))
      differences.push({
        kind: "article_only_in_baseline",
        article,
        tender: [],
        baseline: theirs,
        citeTender: [],
        citeBaseline: theirs,
      });
  const loose = unmatched(t.without, b.without);
  return {
    differences,
    counts: {
      articlesCompared,
      articlesIdentical,
      unnumberedUnmatchedTender: loose.onlyTender.length,
      unnumberedUnmatchedBaseline: loose.onlyBaseline.length,
    },
  };
}

// --- Rows of a workbook ------------------------------------------------------------------------

export type Row = {
  id: string;
  /** The fragment's whole text, as stored: what a finding cites. */
  text: string;
  article: string | null;
  /** The number was read from the start of the designation, not from a column of its own. */
  articleFromText?: boolean;
  designation: string;
  quantity: string | null;
  unit: string | null;
};

const GROUPS = /[\s\u00a0\u202f]/g;

/**
 * A written number as an exact fraction, or null when it is not one number. A lone comma or dot
 * is the decimal mark ("1,250" is one and a quarter, as a French workbook writes it); with both,
 * the last one is, and the other groups digits by three.
 */
export function readNumber(written: string): [bigint, bigint] | null {
  const s = written.trim().replace(GROUPS, "");
  const m = /^([+-]?)(\d[\d.,]*)$/.exec(s);
  if (!m?.[2]) return null;
  const body = m[2];
  const dots = body.split(".").length - 1;
  const commas = body.split(",").length - 1;
  let whole = body;
  let decimals = "";
  const grouped = (text: string, mark: string) => {
    const parts = text.split(mark);
    return (
      (parts[0]?.length ?? 0) >= 1 &&
      (parts[0]?.length ?? 0) <= 3 &&
      parts.slice(1).every((p) => p.length === 3)
    );
  };
  if (dots + commas > 0) {
    const decimalMark =
      dots && commas
        ? body.lastIndexOf(".") > body.lastIndexOf(",")
          ? "."
          : ","
        : dots
          ? "."
          : ",";
    const groupMark = decimalMark === "." ? "," : ".";
    const count = decimalMark === "." ? dots : commas;
    if (count === 1) {
      const at = body.lastIndexOf(decimalMark);
      whole = body.slice(0, at);
      decimals = body.slice(at + 1);
      if (!/^\d+$/.test(decimals)) return null;
      if (whole.includes(groupMark)) {
        if (!grouped(whole, groupMark)) return null;
        whole = whole.replaceAll(groupMark, "");
      }
    } else {
      // Several marks of one kind group digits by three: "1.250.000".
      if (dots && commas) return null;
      if (!grouped(body, decimalMark)) return null;
      whole = body.replaceAll(decimalMark, "");
    }
  }
  if (!/^\d+$/.test(whole)) return null;
  const value = BigInt(whole + decimals) * (m[1] === "-" ? -1n : 1n);
  return [value, 10n ** BigInt(decimals.length)];
}

const sameNumber = (a: [bigint, bigint], b: [bigint, bigint]) => a[0] * b[1] === b[0] * a[1];

/** A unit as written, without case, spaces or a final dot: "M²" is "m2", "U." is "u". */
export const foldWrittenUnit = (unit: string | null) =>
  (unit ?? "").normalize("NFKC").toLowerCase().replace(/\s+/g, "").replace(/\.$/, "");

const CURRENCY = /[€$£]|^(?:eur|euros?|ht|ttc|k€)$/iu;

/**
 * The designation, quantity and unit of a baseline DPGF row, whose stored text is "designation —
 * quantity unit" (R8). The tail is taken for an amount only when it is one number, alone or
 * before a short unit; anything else stays in the designation and the quantity is not read.
 */
export function splitRowText(text: string): Pick<Row, "designation" | "quantity" | "unit"> {
  const at = text.lastIndexOf(" — ");
  if (at > 0) {
    const tail = text.slice(at + 3).trim();
    if (readNumber(tail)) return { designation: text.slice(0, at), quantity: tail, unit: null };
    const cut = tail.search(/\s\S+$/u);
    if (cut > 0) {
      const head = tail.slice(0, cut);
      const unit = tail.slice(cut).trim();
      // An amount is not a quantity: a currency after the number leaves it in the designation.
      if (readNumber(head) && unit.length <= 20 && !/^[\d.,]/.test(unit) && !CURRENCY.test(unit))
        return { designation: text.slice(0, at), quantity: head, unit };
    }
    // A unit alone: a row without a quantity, as R8 writes it.
    if (/^\p{L}[\p{L}\p{N}²³/.]{0,9}$/u.test(tail))
      return { designation: text.slice(0, at), quantity: null, unit: tail };
  }
  return { designation: text, quantity: null, unit: null };
}

/**
 * The designation of a row of the tender file, whose stored text is "designation — quantity
 * unit" built from its own columns (R86): the text without that tail.
 */
export function tenderDesignation(text: string, quantity: string | null, unit: string | null) {
  const amount = [quantity, unit].filter(Boolean).join(" ");
  return amount && text.endsWith(` — ${amount}`) ? text.slice(0, -(amount.length + 3)) : text;
}

export type RowDifference =
  | { kind: "row_only_in_tender"; ref: string; tender: Row }
  | { kind: "row_only_in_baseline"; ref: string; baseline: Row }
  | {
      kind: "row_quantity_changed";
      ref: string;
      tender: Row;
      baseline: Row;
      changed: ("quantity" | "unit")[];
    }
  /** Listed, not a difference: a quantity that is not one written number. */
  | { kind: "quantity_not_compared"; ref: string; tender: Row; baseline: Row }
  /** Listed, not a difference: a row found by its number, whose designation reads otherwise. */
  | { kind: "row_designation_differs"; ref: string; tender: Row; baseline: Row };

export type RowComparison = {
  differences: RowDifference[];
  counts: {
    rowsCompared: number;
    rowsIdentical: number;
    quantitiesNotCompared: number;
    /** Rows matched by their number whose designation is not written the same. */
    rowsDesignationDiffers: number;
    /** Rows that share their number or designation with another row of their side. */
    rowsUnmatchedTender: number;
    rowsUnmatchedBaseline: number;
  };
};

/** A designation as a key of 32 hexadecimal digits: what a row without a number is known by. */
export const designationDigest = (designation: string) =>
  digest(normalText(designation)).slice(0, 32);
const designationKey = (row: Row) => designationDigest(row.designation);
/** A designation without its row's own number, which some workbooks repeat in front of it. */
export function designationWithoutNumber(designation: string, number: string | null) {
  const lead = /^\s*([0-9A-Za-z]{1,12}(?:\.[0-9A-Za-z]{1,12})*)[\s.)\-–:]+/u.exec(designation);
  return normalText(
    number !== null && lead?.[1] && articleKey(lead[1]) === number
      ? designation.slice(lead[0].length)
      : designation,
  );
}
const bareDesignation = (row: Row, number: string) =>
  designationWithoutNumber(row.designation, number);

function group<T>(rows: T[], key: (row: T) => string | null) {
  const groups = new Map<string, T[]>();
  const without: T[] = [];
  for (const row of rows) {
    const k = key(row);
    if (k === null) without.push(row);
    else groups.set(k, [...(groups.get(k) ?? []), row]);
  }
  return { groups, without };
}

/**
 * Two workbooks row by row. A row is matched by its number when one row of each side carries it;
 * rows that share a number are matched within it by their exact designation; a row without a
 * number is matched by its exact designation. A matched pair is compared on its written quantity,
 * as an exact number, and on its unit as written. No tolerance.
 */
export function compareRows(tender: Row[], baseline: Row[]): RowComparison {
  const differences: RowDifference[] = [];
  const counts = {
    rowsCompared: 0,
    rowsIdentical: 0,
    quantitiesNotCompared: 0,
    rowsDesignationDiffers: 0,
    rowsUnmatchedTender: 0,
    rowsUnmatchedBaseline: 0,
  };

  const pair = (ref: string, mine: Row, theirs: Row) => {
    counts.rowsCompared++;
    // Found by their number alone: the item itself may have changed under it.
    const number = ref.startsWith("n:") ? ref.slice(2) : null;
    if (number !== null && bareDesignation(mine, number) !== bareDesignation(theirs, number)) {
      counts.rowsDesignationDiffers++;
      differences.push({ kind: "row_designation_differs", ref, tender: mine, baseline: theirs });
    }
    const changed: ("quantity" | "unit")[] = [];
    const a = mine.quantity === null ? null : normalText(mine.quantity);
    const b = theirs.quantity === null ? null : normalText(theirs.quantity);
    if ((a === null) !== (b === null)) changed.push("quantity");
    else if (a !== null && b !== null && a !== b) {
      const x = readNumber(a);
      const y = readNumber(b);
      if (!x || !y) {
        counts.quantitiesNotCompared++;
        differences.push({ kind: "quantity_not_compared", ref, tender: mine, baseline: theirs });
        return;
      }
      if (!sameNumber(x, y)) changed.push("quantity");
    }
    if (foldWrittenUnit(mine.unit) !== foldWrittenUnit(theirs.unit)) changed.push("unit");
    if (changed.length === 0) counts.rowsIdentical++;
    else
      differences.push({
        kind: "row_quantity_changed",
        ref,
        tender: mine,
        baseline: theirs,
        changed,
      });
  };

  /** Rows of each side sharing one key, matched by their exact designation. */
  const within = (prefix: string, mine: Row[], theirs: Row[]) => {
    const t = group(mine, designationKey);
    const b = group(theirs, designationKey);
    for (const [key, rows] of t.groups) {
      const other = b.groups.get(key) ?? [];
      if (rows.length === 1 && other.length === 1)
        pair(`${prefix}${key}`, rows[0] as Row, other[0] as Row);
      else if (other.length === 0 && rows.length === 1)
        differences.push({
          kind: "row_only_in_tender",
          ref: `${prefix}${key}`,
          tender: rows[0] as Row,
        });
      else {
        counts.rowsUnmatchedTender += rows.length;
        counts.rowsUnmatchedBaseline += other.length;
      }
    }
    for (const [key, rows] of b.groups) {
      if (t.groups.has(key)) continue;
      if (rows.length === 1)
        differences.push({
          kind: "row_only_in_baseline",
          ref: `${prefix}${key}`,
          baseline: rows[0] as Row,
        });
      else counts.rowsUnmatchedBaseline += rows.length;
    }
  };

  // First, the rows whose whole stored text is the same on both sides: the same row, however
  // its number, quantity and unit are read back from the text of the signed piece. Among
  // several of one text, those of the same number first.
  const sameText = new Map<string, Row[]>();
  for (const row of baseline) {
    const key = normalText(row.text);
    sameText.set(key, [...(sameText.get(key) ?? []), row]);
  }
  /** A number written in a column of its own; one read from a designation is only a guess. */
  const firm = (row: Row) => (row.articleFromText ? null : articleKey(row.article));
  const apart = (a: Row, b: Row) => firm(a) !== null && firm(b) !== null && firm(a) !== firm(b);
  const matched = new Set<Row>();
  const restTender: Row[] = [];
  for (const row of tender) {
    // Never two rows whose own columns carry different numbers.
    const same =
      sameText.get(normalText(row.text))?.filter((r) => !matched.has(r) && !apart(row, r)) ?? [];
    const other = same.find((r) => articleKey(r.article) === articleKey(row.article)) ?? same[0];
    if (!other) {
      restTender.push(row);
      continue;
    }
    matched.add(other);
    counts.rowsCompared++;
    counts.rowsIdentical++;
  }
  const restBaseline = baseline.filter((row) => !matched.has(row));

  const t = group(restTender, (row) => articleKey(row.article));
  const b = group(restBaseline, (row) => articleKey(row.article));
  // A row without a number on one side may be the numbered row of the other: once the numbers
  // have paired what they can, what is left on both sides is matched by designation.
  const looseTender = [...t.without];
  const looseBaseline = [...b.without];
  for (const [number, mine] of t.groups) {
    const theirs = b.groups.get(number) ?? [];
    if (mine.length === 1 && theirs.length === 1)
      pair(`n:${number}`, mine[0] as Row, theirs[0] as Row);
    else if (theirs.length === 0) looseTender.push(...mine);
    else within(`nd:${number}:`, mine, theirs);
  }
  for (const [number, theirs] of b.groups) if (!t.groups.has(number)) looseBaseline.push(...theirs);

  // By designation, but never two rows that both carry a number: their numbers differ.
  const numberOf = (row: Row) => articleKey(row.article);
  const lt = group(looseTender, designationKey);
  const lb = group(looseBaseline, designationKey);
  const taken = new Set<string>();
  for (const [key, mine] of lt.groups) {
    const theirs = lb.groups.get(key) ?? [];
    const one = mine.length === 1 && theirs.length === 1;
    if (one && !apart(mine[0] as Row, theirs[0] as Row)) {
      taken.add(key);
      pair(`d:${key}`, mine[0] as Row, theirs[0] as Row);
    } else if (theirs.length > 0 && !one) {
      // The designation is on both sides, more than once on one of them: nothing tells which
      // row answers which.
      taken.add(key);
      counts.rowsUnmatchedTender += mine.length;
      counts.rowsUnmatchedBaseline += theirs.length;
    }
  }
  const alone = (rows: Row[], side: "tender" | "baseline") => {
    const sameKey = group(rows, (row) => numberOf(row) ?? `d:${designationKey(row)}`);
    for (const [, set] of sameKey.groups) {
      const row = set[0] as Row;
      if (set.length > 1) {
        if (side === "tender") counts.rowsUnmatchedTender += set.length;
        else counts.rowsUnmatchedBaseline += set.length;
        continue;
      }
      const number = numberOf(row);
      const ref = number ? `n:${number}` : `d:${designationKey(row)}`;
      if (side === "tender") differences.push({ kind: "row_only_in_tender", ref, tender: row });
      else differences.push({ kind: "row_only_in_baseline", ref, baseline: row });
    }
  };
  alone(
    [...lt.groups].filter(([key]) => !taken.has(key)).flatMap(([, rows]) => rows),
    "tender",
  );
  alone(
    [...lb.groups].filter(([key]) => !taken.has(key)).flatMap(([, rows]) => rows),
    "baseline",
  );
  return { differences, counts };
}
