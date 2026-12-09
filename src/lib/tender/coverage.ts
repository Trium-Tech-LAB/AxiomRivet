// R88: the pricing coverage. Pure: the baseline in force (the DPGF's rows and the CCTP's articles
// of one work package) set against the rows of the pricing study and of the take-offs, by
// article number, by the server, without a model and without the rule engine (second
// separation). A price is never read: a row of the pricing study says only whether its price
// cell was filled, empty, a mention or unread (R86).
//
// What cannot be matched is counted, never reported as a gap. A difference of quantities is two
// written values set side by side, never a check result.
import { isGeneralTitle } from "../baseline-review/articles";
import {
  articleKey,
  designationDigest,
  designationWithoutNumber,
  foldWrittenUnit,
  normalText,
  readNumber,
} from "./compare";

export type ReferenceArticle = {
  id: string;
  documentId: string;
  article: string | null;
  /** The article's heading, as split at import. */
  title: string;
  text: string;
};

export type ReferenceRow = {
  id: string;
  documentId: string;
  text: string;
  article: string | null;
  designation: string;
  quantity: string | null;
  unit: string | null;
};

export type PricingRow = {
  id: string;
  pieceId: string;
  text: string;
  article: string | null;
  designation: string;
  quantity: string | null;
  unit: string | null;
  /** Null for a take-off, and for a pricing study whose price column nobody mapped. */
  priceState: "filled" | "empty" | "mention" | "unread" | null;
  priceMention: string | null;
};

type Cited = { id: string; text: string };

export type CoverageFinding =
  | { kind: "article_without_pricing_line"; ref: string; article: string; baseline: Cited[] }
  | {
      kind: "pricing_line_without_price" | "pricing_line_with_mention";
      ref: string;
      article: string;
      tender: PricingRow;
      baseline: Cited[];
    }
  | { kind: "pricing_line_without_article"; ref: string; article: string; tender: PricingRow }
  | {
      kind: "quantity_differs" | "quantity_units_differ" | "pricing_quantity_not_compared";
      ref: string;
      article: string | null;
      tender: PricingRow;
      baseline: ReferenceRow;
    };

export type CoverageCounts = {
  /** No row of the pricing study in this work package: nothing is said of its articles. */
  groupsWithoutPricing: number;
  /** A pricing study none of whose rows carries a number: the articles are not set against it. */
  pricingWithoutNumbers: number;
  referenceRows: number;
  rowsWithoutNumber: number;
  leafArticles: number;
  /** Articles and rows whose title is that of general provisions: not expected in the pricing. */
  generalArticles: number;
  articlesWithoutNumber: number;
  /**
   * Rows and articles of a piece fewer than half of whose numbers the pricing study carries:
   * it numbers otherwise, or leaves most of the piece unpriced. None is reported one by one.
   */
  articlesOtherNumbering: number;
  pricingRows: number;
  pricingRowsWithoutNumber: number;
  /** Numbered rows of a pricing study that follows the numbering of no piece: not reported. */
  pricingRowsOtherNumbering: number;
  /** Priced rows whose number found its contract article or row (R93 measures their share). */
  pricingRowsMatched: number;
  takeoffRows: number;
  pricesUnread: number;
  quantitiesCompared: number;
  quantitiesIdentical: number;
  /** A quantity written on one side only: nothing to set it against. */
  quantitiesOneSide: number;
  /** Rows that share their number or their designation with another row of their piece. */
  rowsAmbiguous: number;
};

/** Same number, or one is a part of the other ("5.2" and "5.2.1"). */
const covers = (a: string, b: string) => a === b || b.startsWith(`${a}.`) || a.startsWith(`${b}.`);

// The units a bill of quantities writes, by kind, with the exact factor to the kind's own unit.
// Two units of one kind are compared; anything else is compared only when written the same.
const UNITS: Record<string, [kind: string, numerator: bigint, denominator: bigint]> = {
  m: ["length", 1n, 1n],
  ml: ["length", 1n, 1n],
  "m.l": ["length", 1n, 1n],
  cm: ["length", 1n, 100n],
  mm: ["length", 1n, 1000n],
  km: ["length", 1000n, 1n],
  m2: ["area", 1n, 1n],
  m3: ["volume", 1n, 1n],
  l: ["volume", 1n, 1000n],
  u: ["count", 1n, 1n],
  un: ["count", 1n, 1n],
  unité: ["count", 1n, 1n],
  unite: ["count", 1n, 1n],
  pce: ["count", 1n, 1n],
  pièce: ["count", 1n, 1n],
  piece: ["count", 1n, 1n],
  ens: ["lump", 1n, 1n],
  ensemble: ["lump", 1n, 1n],
  ft: ["lump", 1n, 1n],
  fft: ["lump", 1n, 1n],
  forfait: ["lump", 1n, 1n],
  kg: ["mass", 1n, 1n],
  t: ["mass", 1000n, 1n],
  h: ["duration", 1n, 1n],
};

/**
 * Two written quantities with their units: the same, different, or not comparable (a quantity
 * that is not one written number; units that are not of one kind). No tolerance.
 */
export function compareQuantities(
  a: { quantity: string | null; unit: string | null },
  b: { quantity: string | null; unit: string | null },
): "none" | "oneSide" | "same" | "differs" | "units" | "unread" {
  const written = (q: string | null) => q !== null && q.trim() !== "";
  if (!written(a.quantity) && !written(b.quantity)) return "none";
  if (!written(a.quantity) || !written(b.quantity)) return "oneSide";
  const x = readNumber(normalText(a.quantity ?? ""));
  const y = readNumber(normalText(b.quantity ?? ""));
  if (!x || !y) return "unread";
  const ua = foldWrittenUnit(a.unit);
  const ub = foldWrittenUnit(b.unit);
  let fa: [bigint, bigint] = [1n, 1n];
  let fb: [bigint, bigint] = [1n, 1n];
  if (ua !== ub) {
    const ka = UNITS[ua];
    const kb = UNITS[ub];
    if (!ka || !kb || ka[0] !== kb[0]) return "units";
    fa = [ka[1], ka[2]];
    fb = [kb[1], kb[2]];
  }
  // x * fa = y * fb, on whole numbers.
  return x[0] * fa[0] * y[1] * fb[1] === y[0] * fb[0] * x[1] * fa[1] ? "same" : "differs";
}

/** A designation as rows are matched by it: without the row's own number in front, any case. */
const designationKey = (designation: string, number: string | null) =>
  designationWithoutNumber(designation, number).toLowerCase();

/** The rows of one side that are alone to carry their key. */
function alone<T>(rows: T[], key: (row: T) => string | null) {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const k = key(row);
    if (k !== null) groups.set(k, [...(groups.get(k) ?? []), row]);
  }
  const unique = new Map<string, T>();
  let ambiguous = 0;
  for (const [k, set] of groups) {
    if (set.length === 1) unique.set(k, set[0] as T);
    else ambiguous += set.length;
  }
  return { unique, ambiguous };
}

const segments = (n: string) => n.split(".").length;
const isLeaf = (n: string, all: string[]) => !all.some((a) => a.startsWith(`${n}.`));
/** The designation as written, any case and spacing: the other way two rows are the same one. */
const writtenKey = (designation: string) => normalText(designation).toLowerCase();

/**
 * The pricing coverage of one work package. `pricing` holds the rows of the pricing studies,
 * `takeoff` those of the take-offs; the reference is the DPGF's rows and the CCTP's articles.
 */
export function compareCoverage(input: {
  cctp: ReferenceArticle[];
  dpgf: ReferenceRow[];
  pricing: PricingRow[];
  takeoff: PricingRow[];
}): { findings: CoverageFinding[]; counts: CoverageCounts } {
  const { cctp, dpgf, pricing, takeoff } = input;
  const findings: CoverageFinding[] = [];

  // --- The reference: numbered rows and articles, piece by piece. ---
  const rows = dpgf.map((row) => ({ row, key: articleKey(row.article) }));
  const articles = cctp.map((fragment) => ({ fragment, key: articleKey(fragment.article) }));
  const articlesWithoutNumber = articles.filter((a) => a.key === null).length;
  type Expected = { n: string; documentId: string; cited: Cited; general: boolean };
  const expected: Expected[] = [];
  const numbersOf = new Map<string, string[]>();
  for (const { key, documentId } of [
    ...rows.map((r) => ({ key: r.key, documentId: r.row.documentId })),
    ...articles.map((a) => ({ key: a.key, documentId: a.fragment.documentId })),
  ])
    if (key) numbersOf.set(documentId, [...(numbersOf.get(documentId) ?? []), key]);
  const leafOf = (n: string, documentId: string) => isLeaf(n, numbersOf.get(documentId) ?? []);
  // A general title heads everything numbered under it, in its own piece.
  const general = new Map<string, string[]>();
  for (const a of articles)
    if (a.key && isGeneralTitle(a.fragment.title))
      general.set(a.fragment.documentId, [...(general.get(a.fragment.documentId) ?? []), a.key]);
  const underGeneral = (n: string, documentId: string) =>
    (general.get(documentId) ?? []).some((g) => n === g || n.startsWith(`${g}.`));
  // The same number twice in one piece is one article.
  const once = new Set<string>();
  const first = (documentId: string, n: string) => {
    const k = `${documentId}:${n}`;
    if (once.has(k)) return false;
    once.add(k);
    return true;
  };
  for (const r of rows)
    if (r.key && leafOf(r.key, r.row.documentId) && first(r.row.documentId, r.key))
      expected.push({
        n: r.key,
        documentId: r.row.documentId,
        cited: r.row,
        general: isGeneralTitle(designationWithoutNumber(r.row.designation, r.key)),
      });
  let leafArticles = 0;
  for (const a of articles)
    if (a.key && leafOf(a.key, a.fragment.documentId) && first(a.fragment.documentId, a.key)) {
      leafArticles++;
      expected.push({
        n: a.key,
        documentId: a.fragment.documentId,
        cited: a.fragment,
        general: underGeneral(a.key, a.fragment.documentId),
      });
    }

  // --- The pricing studies: numbered rows, piece by piece. ---
  const priced = pricing.map((row) => ({ row, key: articleKey(row.article) }));
  const pricedNumbers = priced.flatMap((p) => (p.key ? [p.key] : []));
  const numbersOfPiece = new Map<string, string[]>();
  for (const p of priced)
    if (p.key)
      numbersOfPiece.set(p.row.pieceId, [...(numbersOfPiece.get(p.row.pieceId) ?? []), p.key]);
  const pricedLeaf = (p: (typeof priced)[number]) =>
    p.key !== null && isLeaf(p.key, numbersOfPiece.get(p.row.pieceId) ?? []);

  const counts: CoverageCounts = {
    groupsWithoutPricing: pricing.length === 0 ? 1 : 0,
    pricingWithoutNumbers: pricing.length > 0 && pricedNumbers.length === 0 ? 1 : 0,
    referenceRows: dpgf.length,
    rowsWithoutNumber: rows.filter((r) => r.key === null).length,
    leafArticles,
    generalArticles: expected.filter((e) => e.general).length,
    articlesWithoutNumber,
    articlesOtherNumbering: 0,
    pricingRows: pricing.length,
    pricingRowsWithoutNumber: priced.length - pricedNumbers.length,
    pricingRowsOtherNumbering: 0,
    pricingRowsMatched: 0,
    takeoffRows: takeoff.length,
    pricesUnread: 0,
    quantitiesCompared: 0,
    quantitiesIdentical: 0,
    quantitiesOneSide: 0,
    rowsAmbiguous: 0,
  };

  // --- Which pieces a set of numbers follows the numbering of. ---
  // A number of the piece is shared when a row bears it, a finer one, or a coarser one of two
  // levels at least: a lone "1" shares nothing with "1.1". A piece is followed when at least
  // half of its numbers at the lowest level are shared; under that, the study numbers otherwise
  // or leaves most of the piece unpriced, and nothing of it is reported one by one.
  const followedBy = (numbers: string[]) => {
    const shared = (n: string) =>
      numbers.some(
        (p) => p === n || p.startsWith(`${n}.`) || (n.startsWith(`${p}.`) && segments(p) >= 2),
      );
    const followed = new Set<string>();
    for (const documentId of new Set(expected.map((e) => e.documentId))) {
      const own = expected.filter((e) => e.documentId === documentId && !e.general);
      if (own.length > 0 && own.filter((e) => shared(e.n)).length * 2 >= own.length)
        followed.add(documentId);
    }
    return followed;
  };

  // A study whose own numbers follow no signed piece is the estimator's own breakdown: its
  // numbers neither make a piece followed nor carry an article that happens to share them.
  const following = new Set(
    [...numbersOfPiece].filter(([, numbers]) => followedBy(numbers).size > 0).map(([id]) => id),
  );
  const follower = (p: (typeof priced)[number]) => following.has(p.row.pieceId);

  if (pricedNumbers.length > 0) {
    const followed = followedBy(priced.flatMap((p) => (p.key && follower(p) ? [p.key] : [])));

    // --- An article or a row whose number no row of the pricing study carries. ---
    // A finer pricing row carries it. A coarser one does when it is at the lowest level of its
    // own piece and its price cell is not empty: a chapter title, or a subtotal above the rows
    // the study itself breaks the chapter into, prices nothing of what it heads.
    const carried = (n: string) =>
      priced.some(
        (p) =>
          p.key !== null &&
          follower(p) &&
          (p.key === n ||
            p.key.startsWith(`${n}.`) ||
            (n.startsWith(`${p.key}.`) && pricedLeaf(p) && p.row.priceState !== "empty")),
      );
    // A signed row a pricing row is written like is carried, whatever number its designation
    // seems to open with ("2 ventilateurs" is not article 2).
    const pricedNames = new Set(
      priced.flatMap((p) => [
        designationKey(p.row.designation, p.key),
        writtenKey(p.row.designation),
      ]),
    );
    const rowById = new Map(rows.map((r) => [r.row.id, r]));
    const writtenAlike = (e: Expected) => {
      const r = rowById.get(e.cited.id);
      return (
        r !== undefined &&
        (pricedNames.has(designationKey(r.row.designation, r.key)) ||
          pricedNames.has(writtenKey(r.row.designation)))
      );
    };
    const missing = new Map<string, Cited[]>();
    for (const e of expected) {
      if (e.general) continue;
      if (!followed.has(e.documentId)) counts.articlesOtherNumbering++;
      else if (!carried(e.n) && !writtenAlike(e))
        missing.set(e.n, [...(missing.get(e.n) ?? []), e.cited]);
    }
    for (const [n, cited] of missing)
      findings.push({
        kind: "article_without_pricing_line",
        ref: `n:${n}`,
        article: n,
        baseline: cited,
      });

    // --- The rows of each pricing study, at its lowest level. ---
    // Each study by its own numbering: another study that follows the signed pieces does not
    // make the estimator's own breakdown mean the same articles.
    const referenceOf = (n: string, followedHere: Set<string>): Cited[] => {
      const inFollowed = <T extends { documentId: string }>(x: T) => followedHere.has(x.documentId);
      const exactRow = rows.find((r) => r.key === n && inFollowed(r.row));
      const exactArticle = articles.find((a) => a.key === n && inFollowed(a.fragment));
      if (exactRow || exactArticle)
        return [
          ...(exactRow ? [exactRow.row] : []),
          ...(exactArticle ? [exactArticle.fragment] : []),
        ];
      const row = rows.find((r) => r.key !== null && covers(r.key, n) && inFollowed(r.row));
      if (row) return [row.row];
      const article = articles.find(
        (a) => a.key !== null && covers(a.key, n) && inFollowed(a.fragment),
      );
      return article ? [article.fragment] : [];
    };
    for (const pieceId of new Set(priced.map((p) => p.row.pieceId))) {
      const followedHere = followedBy(numbersOfPiece.get(pieceId) ?? []);
      const lines = alone(
        priced.filter((p) => p.row.pieceId === pieceId && pricedLeaf(p)),
        (p) => p.key,
      );
      counts.rowsAmbiguous += lines.ambiguous;
      for (const [n, p] of lines.unique) {
        const baseline = referenceOf(n, followedHere);
        if (baseline.length === 0) {
          // A study that follows no piece is the estimator's own breakdown: counted.
          if (followedHere.size === 0) counts.pricingRowsOtherNumbering++;
          else
            findings.push({
              kind: "pricing_line_without_article",
              ref: `n:${n}`,
              article: n,
              tender: p.row,
            });
          continue;
        }
        counts.pricingRowsMatched++;
        if (p.row.priceState === "empty")
          findings.push({
            kind: "pricing_line_without_price",
            ref: `n:${n}`,
            article: n,
            tender: p.row,
            baseline,
          });
        else if (p.row.priceState === "mention")
          findings.push({
            kind: "pricing_line_with_mention",
            ref: `n:${n}`,
            article: n,
            tender: p.row,
            baseline,
          });
        else if (p.row.priceState === "unread") counts.pricesUnread++;
      }
    }
  }

  // --- Quantities: a row of the DPGF against the row of a pricing study or of a take-off. ---
  // By number when one row of each side carries it and the pieces are numbered alike, else by
  // the exact designation.
  const referenceByNumber = alone(rows, (r) => r.key);
  const referenceByDesignation = alone(rows, (r) => designationKey(r.row.designation, r.key));
  const byPiece = new Map<string, PricingRow[]>();
  for (const row of [...pricing, ...takeoff])
    byPiece.set(row.pieceId, [...(byPiece.get(row.pieceId) ?? []), row]);
  for (const piece of byPiece.values()) {
    // Each piece, pricing study or take-off, by its own numbers.
    const follows = followedBy(piece.flatMap((row) => articleKey(row.article) ?? []));
    const numbered = alone(piece, (row) => articleKey(row.article));
    const named = alone(piece, (row) => designationKey(row.designation, articleKey(row.article)));
    for (const row of piece) {
      const number = articleKey(row.article);
      let other: ReferenceRow | undefined;
      let ref = "";
      if (number !== null && numbered.unique.has(number)) {
        // A number means the same row only in a piece numbered alike.
        const same = referenceByNumber.unique.get(number)?.row;
        if (same && follows.has(same.documentId)) {
          other = same;
          ref = `n:${number}`;
        }
      }
      if (!other) {
        const name = designationKey(row.designation, number);
        const same = named.unique.has(name) ? referenceByDesignation.unique.get(name) : undefined;
        // Never two rows that carry different numbers, in pieces numbered alike.
        const apart =
          same !== undefined &&
          number !== null &&
          same.key !== null &&
          same.key !== number &&
          follows.has(same.row.documentId);
        if (same && !apart) {
          other = same.row;
          ref = `d:${designationDigest(row.designation)}`;
        }
      }
      if (!other) continue;
      const outcome = compareQuantities(row, other);
      if (outcome === "none") continue;
      if (outcome === "oneSide") {
        counts.quantitiesOneSide++;
        continue;
      }
      counts.quantitiesCompared++;
      if (outcome === "same") {
        counts.quantitiesIdentical++;
        continue;
      }
      findings.push({
        kind:
          outcome === "differs"
            ? "quantity_differs"
            : outcome === "units"
              ? "quantity_units_differ"
              : "pricing_quantity_not_compared",
        ref,
        article: number,
        tender: row,
        baseline: other,
      });
    }
  }
  return { findings, counts };
}
