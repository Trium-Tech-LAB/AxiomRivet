// R80, pass 2: the CCTP's articles set against the DPGF's rows, by article number. Pure.
//
// A CCTP article at the lowest level of its work package expects a row of the DPGF that shares
// its number (the row may be finer, "5.2.1.3", or coarser, "5.2"); a row whose number no article of
// that work package carries is listed too. Articles whose title says they are general clauses
// ("Généralités", "Normes"...) are counted apart, never reported missing. Rows and articles without
// a number are counted as unmatched. Quantities and prices are never read.

/** An article or row number as written at the start of a text: "5.2.1", "Art. 5.2.1 -", "5.2.1)". */
const LEADING = /^\s*(?:art(?:icle)?\.?\s*)?(\d{1,3}(?:\.\d{1,3}){0,6})(?=[\s.)\-–:]|$)/iu;

export function leadingArticle(text: string): string | null {
  const m = LEADING.exec(text);
  return m?.[1] ? normalArticle(m[1]) : null;
}

export const normalArticle = (article: string) =>
  article
    .trim()
    .replace(/\.$/, "")
    .split(".")
    .map((n) => String(Number(n)))
    .join(".");

/** Titles of clauses that describe the work package as a whole, not an item to price. */
const GENERAL_TITLE =
  /\b(g[ée]n[ée]ralit[ée]s?|objet|consistance|normes?|r[ée]glementation|textes?\s+de\s+r[ée]f[ée]rence|documents?\s+de\s+r[ée]f[ée]rence|prescriptions?\s+g[ée]n[ée]rales?|dispositions?\s+g[ée]n[ée]rales?|essais|r[ée]ception|doe|dossier\s+des\s+ouvrages|garanties?|general|scope|standards|regulations|testing|commissioning|as[- ]built)\b/iu;

export const isGeneralTitle = (title: string) => GENERAL_TITLE.test(title);

export type ArticleFragment = {
  fragmentId: string;
  documentId: string;
  article: string | null;
  /** The title of the article, its heading as split at import. */
  title: string;
  text: string;
};

export type DpgfRow = {
  fragmentId: string;
  documentId: string;
  /** The mapped article column, when the DPGF had one. */
  article: string | null;
  text: string;
  sheet: string | null;
  rowNumber: number | null;
};

export type ArticleGap =
  | { kind: "article_without_row"; article: string; source: ArticleFragment }
  | { kind: "row_without_article"; article: string; source: DpgfRow };

export type ArticleComparison = {
  gaps: ArticleGap[];
  /** Counted, never listed as missing (R80). */
  counts: {
    leafArticles: number;
    generalArticles: number;
    articlesWithoutNumber: number;
    rows: number;
    rowsWithoutNumber: number;
  };
  /** No row of the DPGF carries a number: the pass does not apply. */
  dpgfWithoutNumbers: boolean;
};

const covers = (a: string, b: string) => a === b || b.startsWith(`${a}.`) || a.startsWith(`${b}.`);

/** The number of a DPGF row: its mapped column, else the number its designation starts with. */
export function rowArticle(row: DpgfRow): string | null {
  return row.article ? normalArticle(row.article) : leadingArticle(row.text);
}

/**
 * Compares the CCTP fragments of one work package with the DPGF rows of the same work package.
 * One gap per article number and side.
 */
export function compareArticles(cctp: ArticleFragment[], dpgf: DpgfRow[]): ArticleComparison {
  const numbered = cctp.flatMap((f) =>
    f.article ? [{ ...f, article: normalArticle(f.article) }] : [],
  );
  const all = numbered.map((f) => f.article);
  const leaves = numbered.filter((f) => !all.some((a) => a.startsWith(`${f.article}.`)));
  // A sub-article of a general clause is general too ("1 Généralités" > "1.2 Normes").
  const generalNumbers = numbered.filter((f) => isGeneralTitle(f.title)).map((f) => f.article);
  const isUnderGeneral = (a: string) =>
    generalNumbers.some((g) => a === g || a.startsWith(`${g}.`));
  const expected = leaves.filter((f) => !isUnderGeneral(f.article));
  const rows = dpgf.map((r) => ({ row: r, article: rowArticle(r) }));
  const rowNumbers = rows.flatMap((r) => (r.article ? [r.article] : []));
  const counts = {
    leafArticles: leaves.length,
    generalArticles: leaves.length - expected.length,
    articlesWithoutNumber: cctp.length - numbered.length,
    rows: dpgf.length,
    rowsWithoutNumber: rows.length - rowNumbers.length,
  };
  if (rowNumbers.length === 0) return { gaps: [], counts, dpgfWithoutNumbers: true };
  const gaps: ArticleGap[] = [];
  const seen = new Set<string>();
  for (const f of expected) {
    if (seen.has(`a:${f.article}`) || rowNumbers.some((n) => covers(n, f.article))) continue;
    seen.add(`a:${f.article}`);
    gaps.push({ kind: "article_without_row", article: f.article, source: f });
  }
  for (const r of rows) {
    if (!r.article || seen.has(`r:${r.article}`)) continue;
    if (all.some((a) => covers(a, r.article as string))) continue;
    seen.add(`r:${r.article}`);
    gaps.push({ kind: "row_without_article", article: r.article, source: r.row });
  }
  return { gaps, counts, dpgfWithoutNumbers: false };
}
