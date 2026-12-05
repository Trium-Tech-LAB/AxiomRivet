import type { Anchor } from "../comments/types";

/**
 * R37a: where a remark of the project manager points in the index it reviews, and whether that
 * passage changed since the previous index. A candidate, never a finding: a person confirms.
 *
 * Reliability, as the screen states it: an annotation on the PDF (page and area) is reliable; a
 * line of a sheet that names a page or a section in its text is partial; anything else has no
 * location and is never a candidate.
 */
export type Reliability = "reliable" | "partial";

export type Location =
  | { kind: "annotation"; page: number; quote: string | null; reliability: "reliable" }
  | { kind: "page"; page: number; reliability: "partial" }
  | { kind: "section"; article: string; reliability: "partial" };

/** A paragraph of the text layer of an index, as the import stored it. */
export type IndexFragment = { page: number | null; article: string | null; text: string };

/** unchanged: same text in both indices; modified: it differs; absent: the location is not in
 * the reviewed index (a page past its end, a section it does not have, a quote its page does not
 * hold); noText: the page has no text layer in one of the indices. */
export type PassageState = "unchanged" | "modified" | "absent" | "noText";

/** Compared without what a re-export changes: Unicode form, case and runs of white space. */
export const normalize = (text: string) =>
  text.normalize("NFKC").toLowerCase().replace(/\s+/gu, " ").trim();

const PAGE = /(?:^|[^\p{L}])(?:page|pages|p\.|pg\.?|folio)\s*(\d{1,4})(?!\d)/giu;
// "section" alone is a duct cross-section in this trade: taken only with a dotted number.
const SECTION =
  /(?:§|(?:^|[^\p{L}])(?:art(?:icle)?\.?|chapitre|chapter|paragraphe|paragraph|clause))\s*(\d{1,3}(?:\.\d{1,3}){0,5})(?![\d.]*\d)|(?:^|[^\p{L}])section\s+(\d{1,3}(?:\.\d{1,3}){1,5})/giu;
// A range or a list of places ("pages 3 à 5", "p. 3 et 7", "§ 2-4"): no single place.
const RANGE =
  /(?:page|pages|p\.|pg\.?|folio|§|art(?:icle)?s?\.?|section|chapitre|chapter|paragraphes?|clause)\s*\d[\d.]*\s*(?:à|a|au|to|-|–|et|and|&|,|\/)\s*\d/iu;
// A place in another piece than the reviewed index: the CCTP, a standard, a drawing, an annex.
const OTHER_PIECE =
  /(?:^|[^\p{L}])(?:cctp|ccap|cctg|dpgf|dqe|bpu|dtu|nf|iso|plan|plans|drawing|annexe|annex|appendix|norme|standard|fiche|datasheet|carnet)(?![\p{L}])/iu;

/** Where a remark points, from its anchor in the return and its own text; null when nowhere or
 * when the text names several places, a range, or a place in another piece. */
export function locate(anchor: Anchor, text: string): Location | null {
  if (anchor.kind === "pdf") {
    if (!Number.isInteger(anchor.page) || anchor.page < 1) return null;
    const quote = anchor.quote ? normalize(anchor.quote) : "";
    return {
      kind: "annotation",
      page: anchor.page,
      quote: quote === "" ? null : quote,
      reliability: "reliable",
    };
  }
  if (anchor.kind !== "cell") return null;
  if (RANGE.test(text) || OTHER_PIECE.test(text)) return null;
  const sections = [...text.matchAll(SECTION)].map((m) => m[1] ?? m[2] ?? "");
  const pages = [...text.matchAll(PAGE)].map((m) => Number(m[1]));
  // One place only: two places, or a section and a page, are not a single passage.
  if (sections.length + pages.length !== 1) return null;
  const article = sections[0];
  if (article) return { kind: "section", article, reliability: "partial" };
  const page = pages[0] ?? 0;
  return page >= 1 ? { kind: "page", page, reliability: "partial" } : null;
}

const onPage = (fragments: IndexFragment[], page: number) =>
  fragments.filter((f) => f.page === page);

const inSection = (fragments: IndexFragment[], article: string) =>
  fragments.filter(
    (f) => f.article !== null && (f.article === article || f.article.startsWith(`${article}.`)),
  );

const texts = (fragments: IndexFragment[]) => fragments.map((f) => normalize(f.text));

const sameList = (a: string[], b: string[]) =>
  a.length === b.length && a.every((value, i) => value === b[i]);

/** The paragraphs compared, as they read in the reviewed index, shown to the person. */
export type Comparison = { state: PassageState; passage: string[] };

/** Pages the import listed as without text, per index: a passage on one is not compared. */
export type BlankPages = { previous: ReadonlySet<number>; reviewed: ReadonlySet<number> };

const NO_BLANK: BlankPages = { previous: new Set(), reviewed: new Set() };

function comparePage(
  previous: IndexFragment[],
  reviewed: IndexFragment[],
  page: number,
): Comparison {
  const now = onPage(reviewed, page);
  if (now.length === 0) return { state: "absent", passage: [] };
  const passage = now.map((f) => f.text);
  return {
    state: sameList(texts(onPage(previous, page)), texts(now)) ? "unchanged" : "modified",
    passage,
  };
}

/**
 * Whether the passage a remark points to in the reviewed index is unchanged since the previous
 * index, on the text layers: page by page, paragraph by paragraph. A re-layout shows as modified
 * or absent (no candidate), never as unchanged.
 */
export function comparePassage(
  location: Location,
  previous: IndexFragment[],
  reviewed: IndexFragment[],
  blank: BlankPages = NO_BLANK,
): Comparison {
  if (location.kind === "section") {
    const now = inSection(reviewed, location.article);
    if (now.length === 0) return { state: "absent", passage: [] };
    return {
      state: sameList(texts(inSection(previous, location.article)), texts(now))
        ? "unchanged"
        : "modified",
      passage: now.map((f) => f.text),
    };
  }
  if (blank.previous.has(location.page) || blank.reviewed.has(location.page))
    return { state: "noText", passage: [] };
  if (location.kind === "page") return comparePage(previous, reviewed, location.page);
  const page = onPage(reviewed, location.page);
  if (page.length === 0) return { state: "absent", passage: [] };
  const quote = location.quote;
  if (!quote) return comparePage(previous, reviewed, location.page);
  // The paragraphs of the annotated page that hold the quote, each found as is in the previous
  // index; a quote spanning paragraphs, the whole page; a quote the page does not hold (the
  // annotated file is paged otherwise), absent.
  const holding = page.filter((f) => normalize(f.text).includes(quote));
  if (holding.length === 0)
    return normalize(page.map((f) => f.text).join(" ")).includes(quote)
      ? comparePage(previous, reviewed, location.page)
      : { state: "absent", passage: [] };
  const before = new Set(texts(previous));
  return {
    state: texts(holding).every((t) => before.has(t)) ? "unchanged" : "modified",
    passage: holding.map((f) => f.text),
  };
}
