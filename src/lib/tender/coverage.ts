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
  generalArticles: number;
  articlesWithoutNumber: number;
  /** Rows and articles of a piece whose numbering the pricing study does not follow. */
  articlesOtherNumbering: number;
  pricingRows: number;
  pricingRowsWithoutNumber: number;
  takeoffRows: number;
  pricesUnread: number;
  quantitiesCompared: number;
  quantitiesIdentical: number;
  /** Rows that share their number or their designation with another row of their side. */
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
): "none" | "same" | "differs" | "units" | "unread" {
  if (a.quantity === null && b.quantity === null) return "none";
  if (a.quantity === null || b.quantity === null) return "unread";
  const x = readNumber(normalText(a.quantity));
  const y = readNumber(normalText(b.quantity));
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

  // --- The reference: numbered rows and articles, by piece. ---
  const rows = dpgf.map((row) => ({ row, key: articleKey(row.article) }));
  const articles = new Map<string, ReferenceArticle[]>();
  let articlesWithoutNumber = 0;
  for (const fragment of cctp) {
    const key = articleKey(fragment.article);
    if (key === null) articlesWithoutNumber++;
    else articles.set(key, [...(articles.get(key) ?? []), fragment]);
  }
  const articleNumbers = [...articles.keys()];
  const rowNumbers = rows.flatMap((r) => (r.key ? [r.key] : []));
  const isLeaf = (n: string, all: string[]) => !all.some((a) => a.startsWith(`${n}.`));
  const generalNumbers = articleNumbers.filter((n) =>
    (articles.get(n) ?? []).some((f) => isGeneralTitle(f.title)),
  );
  const isGeneral = (n: string) => generalNumbers.some((g) => n === g || n.startsWith(`${g}.`));
  const leafArticles = articleNumbers.filter((n) => isLeaf(n, articleNumbers));

  const priced = pricing.map((row) => ({ row, key: articleKey(row.article) }));
  const pricedNumbers = priced.flatMap((p) => (p.key ? [p.key] : []));
  const counts: CoverageCounts = {
    groupsWithoutPricing: pricing.length === 0 ? 1 : 0,
    pricingWithoutNumbers: pricing.length > 0 && pricedNumbers.length === 0 ? 1 : 0,
    referenceRows: dpgf.length,
    rowsWithoutNumber: rows.length - rowNumbers.length,
    leafArticles: leafArticles.length,
    generalArticles: leafArticles.filter(isGeneral).length,
    articlesWithoutNumber,
    articlesOtherNumbering: 0,
    pricingRows: pricing.length,
    pricingRowsWithoutNumber: priced.length - pricedNumbers.length,
    takeoffRows: takeoff.length,
    pricesUnread: 0,
    quantitiesCompared: 0,
    quantitiesIdentical: 0,
    rowsAmbiguous: 0,
  };

  if (pricedNumbers.length > 0) {
    // --- An article or a row whose number no row of the pricing study carries. ---
    // A finer pricing row carries it; a coarser one does when its own price cell is not empty
    // (a chapter title without a price prices nothing of what it heads).
    const carried = (n: string) =>
      priced.some(
        (p) =>
          p.key !== null &&
          (p.key === n ||
            p.key.startsWith(`${n}.`) ||
            (n.startsWith(`${p.key}.`) && p.row.priceState !== "empty")),
      );
    // A piece none of whose numbers the pricing study shares is numbered otherwise: its rows
    // and articles are counted, never reported missing.
    const follows = new Map<string, boolean>();
    const note = (documentId: string, n: string) => {
      if (pricedNumbers.some((p) => covers(p, n))) follows.set(documentId, true);
      else if (!follows.has(documentId)) follows.set(documentId, false);
    };
    for (const r of rows) if (r.key) note(r.row.documentId, r.key);
    for (const [n, set] of articles) for (const f of set) note(f.documentId, n);

    const missing = new Map<string, Cited[]>();
    const expect = (n: string, documentId: string, cited: Cited) => {
      if (follows.get(documentId) !== true) {
        counts.articlesOtherNumbering++;
        return;
      }
      if (carried(n)) return;
      missing.set(n, [...(missing.get(n) ?? []), cited]);
    };
    const seenRow = new Set<string>();
    for (const r of rows) {
      if (!r.key || !isLeaf(r.key, rowNumbers)) continue;
      // The same number twice in one piece is one article.
      const once = `${r.row.documentId}:${r.key}`;
      if (seenRow.has(once)) continue;
      seenRow.add(once);
      expect(r.key, r.row.documentId, r.row);
    }
    for (const n of leafArticles) {
      if (isGeneral(n)) continue;
      const first = (articles.get(n) ?? [])[0];
      if (first) expect(n, first.documentId, first);
    }
    for (const [n, cited] of missing)
      findings.push({
        kind: "article_without_pricing_line",
        ref: `n:${n}`,
        article: n,
        baseline: cited,
      });

    // --- The rows of the pricing study, at their lowest level. ---
    const lines = alone(
      priced.filter((p) => p.key !== null && isLeaf(p.key, pricedNumbers)),
      (p) => p.key,
    );
    counts.rowsAmbiguous += lines.ambiguous;
    const referenceOf = (n: string): Cited[] => {
      const exactRow = rows.find((r) => r.key === n);
      const exactArticle = articles.get(n)?.[0];
      if (exactRow || exactArticle)
        return [...(exactRow ? [exactRow.row] : []), ...(exactArticle ? [exactArticle] : [])];
      const row = rows.find((r) => r.key !== null && covers(r.key, n));
      if (row) return [row.row];
      const article = articleNumbers.find((a) => covers(a, n));
      const fragment = article ? articles.get(article)?.[0] : undefined;
      return fragment ? [fragment] : [];
    };
    for (const [n, p] of lines.unique) {
      const baseline = referenceOf(n);
      if (baseline.length === 0) {
        findings.push({
          kind: "pricing_line_without_article",
          ref: `n:${n}`,
          article: n,
          tender: p.row,
        });
        continue;
      }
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

  // --- Quantities: a row of the DPGF against the row of a pricing study or of a take-off. ---
  // By number when one row of each side carries it, else by the exact designation.
  const referenceByNumber = alone(rows, (r) => r.key);
  const referenceByDesignation = alone(rows, (r) => designationKey(r.row.designation, r.key));
  const byPiece = new Map<string, PricingRow[]>();
  for (const row of [...pricing, ...takeoff])
    byPiece.set(row.pieceId, [...(byPiece.get(row.pieceId) ?? []), row]);
  for (const [, piece] of byPiece) {
    const numbered = alone(piece, (row) => articleKey(row.article));
    const named = alone(piece, (row) => designationKey(row.designation, articleKey(row.article)));
    for (const row of piece) {
      const number = articleKey(row.article);
      let other: ReferenceRow | undefined;
      let ref = "";
      if (number !== null && numbered.unique.has(number)) {
        other = referenceByNumber.unique.get(number)?.row;
        ref = `n:${number}`;
      }
      if (!other) {
        const name = designationKey(row.designation, number);
        const same = named.unique.has(name) ? referenceByDesignation.unique.get(name) : undefined;
        // Never two rows that carry different numbers.
        if (same && !(number !== null && same.key !== null && same.key !== number)) {
          other = same.row;
          ref = `d:${designationDigest(row.designation)}`;
        }
      }
      if (!other) continue;
      const outcome = compareQuantities(row, other);
      if (outcome === "none") continue;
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
