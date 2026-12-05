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
 * the reviewed index (a page past its end, a section it does not have). */
export type PassageState = "unchanged" | "modified" | "absent";

/** Compared without what a re-export changes: Unicode form, case and runs of white space. */
export const normalize = (text: string) =>
  text.normalize("NFKC").toLowerCase().replace(/\s+/gu, " ").trim();

const PAGE = /(?:^|[^\p{L}])(?:page|pages|p\.|pg\.?|folio)\s*(\d{1,4})(?!\d)/iu;
// "section" alone is a duct cross-section in this trade: taken only with a dotted number.
const SECTION =
  /(?:§|(?:^|[^\p{L}])(?:art(?:icle)?\.?|chapitre|chapter|paragraphe|paragraph|clause))\s*(\d{1,3}(?:\.\d{1,3}){0,5})(?![\d.]*\d)|(?:^|[^\p{L}])section\s+(\d{1,3}(?:\.\d{1,3}){1,5})/iu;

/** Where a remark points, from its anchor in the return and its own text; null when nowhere. */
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
  // A section is narrower than a page: taken first when the line names both.
  const section = SECTION.exec(text);
  const article = section?.[1] ?? section?.[2];
  if (article) return { kind: "section", article, reliability: "partial" };
  const page = PAGE.exec(text);
  const number = page?.[1] ? Number(page[1]) : 0;
  if (number >= 1) return { kind: "page", page: number, reliability: "partial" };
  return null;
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

function comparePage(previous: IndexFragment[], reviewed: IndexFragment[], page: number) {
  const now = onPage(reviewed, page);
  if (now.length === 0) return "absent";
  return sameList(texts(onPage(previous, page)), texts(now)) ? "unchanged" : "modified";
}

/**
 * Whether the passage a remark points to in the reviewed index is unchanged since the previous
 * index, on the text layers: page by page, paragraph by paragraph. A re-layout shows as modified
 * (no candidate), never as unchanged.
 */
export function comparePassage(
  location: Location,
  previous: IndexFragment[],
  reviewed: IndexFragment[],
): PassageState {
  if (location.kind === "section") {
    const now = inSection(reviewed, location.article);
    if (now.length === 0) return "absent";
    return sameList(texts(inSection(previous, location.article)), texts(now))
      ? "unchanged"
      : "modified";
  }
  if (location.kind === "page") return comparePage(previous, reviewed, location.page);
  // The paragraphs of the annotated page that hold the quote, each found as is in the previous
  // index; without a quote, or when it spans paragraphs, the whole page.
  const page = onPage(reviewed, location.page);
  if (page.length === 0) return "absent";
  const quote = location.quote;
  const holding = quote ? page.filter((f) => normalize(f.text).includes(quote)) : [];
  if (holding.length === 0) return comparePage(previous, reviewed, location.page);
  const before = new Set(texts(previous));
  return texts(holding).every((t) => before.has(t)) ? "unchanged" : "modified";
}
