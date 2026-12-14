import { ImportError, startsWith } from "../import-error";
import { withPdf } from "../pdf-document";
import { cleanText } from "../text";
import { type CommentDraft, type Reconciliation, reconcile, type SkippedEntry } from "./types";

/** Review entries per docs/PRD.md (text, note, highlight); shapes carry tool-made text. */
const MARKUP = new Set(["Text", "FreeText", "Highlight"]);

/** Longest page text kept as the quote a remark is pinned on. */
export const MAX_ANCHOR_QUOTE_CHARS = 600;
/** A note in the margin covers the lines beside it, up to this distance above or below (pt). */
const BAND_MARGIN = 24;

type TextItem = { str?: string; transform?: number[] };

/**
 * The page text a remark is pinned on: under a highlight, the highlighted lines; beside a note,
 * the lines of the same band. Read from the text layer, never from the annotation itself.
 */
export function anchorQuote(items: TextItem[], rect: number[], highlight: boolean): string {
  const [ax = 0, ay = 0, bx = 0, by = 0] = rect;
  const [x1, x2, y1, y2] = [Math.min(ax, bx), Math.max(ax, bx), Math.min(ay, by), Math.max(ay, by)];
  const inside = (x: number, y: number) =>
    highlight
      ? x >= x1 - 2 && x <= x2 + 2 && y >= y1 - 2 && y <= y2 + 2
      : y >= y1 - BAND_MARGIN && y <= y2 + BAND_MARGIN;
  const kept = items
    .map((item) => ({
      text: item.str ?? "",
      x: item.transform?.[4] ?? 0,
      y: item.transform?.[5] ?? 0,
    }))
    .filter((item) => item.text.trim() && inside(item.x, item.y))
    .sort((a, b) => b.y - a.y || a.x - b.x);
  const quote = cleanText(kept.map((item) => item.text).join(" "))
    .replace(/\s+/g, " ")
    .trim();
  return quote.slice(0, MAX_ANCHOR_QUOTE_CHARS).replace(/[\uD800-\uDBFF]$/, "");
}

type Annotation = {
  subtype?: string;
  rect?: number[];
  contentsObj?: { str?: string };
  titleObj?: { str?: string };
};

/** Annotations that are not review entries of their own: never counted as source entries. */
const NOT_ENTRIES = new Set(["Popup", "Link"]);

/**
 * Every annotation but Popup and Link is a source entry. Text, note and highlight become
 * comments when they carry text; any other subtype is listed as skipped, text or not.
 */
export async function parseAnnotatedPdf(bytes: Uint8Array): Promise<Reconciliation> {
  if (!startsWith(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d]))
    throw new ImportError("unsupportedFormat");
  return withPdf(bytes, async (pdf) => {
    const comments: CommentDraft[] = [];
    const skipped: SkippedEntry[] = [];
    let sourceEntries = 0;
    for (let page = 1; page <= pdf.numPages; page++) {
      const pdfPage = await pdf.getPage(page);
      const entries = ((await pdfPage.getAnnotations()) as Annotation[]).filter(
        (annotation) => !NOT_ENTRIES.has(annotation.subtype ?? ""),
      );
      sourceEntries += entries.length;
      let items: TextItem[] | null = null;
      for (const annotation of entries) {
        const rect = (annotation.rect ?? []).map((n) => Math.round(n * 100) / 100);
        const anchor = { kind: "pdf" as const, page, rect };
        if (!annotation.subtype || !MARKUP.has(annotation.subtype)) {
          skipped.push({ anchor, reason: "unsupportedAnnotation" });
          continue;
        }
        const text = cleanText(annotation.contentsObj?.str ?? "").trim();
        if (!text) {
          skipped.push({ anchor, reason: "annotationWithoutText" });
          continue;
        }
        items ??= (await pdfPage.getTextContent()).items as TextItem[];
        const quote = anchorQuote(items, rect, annotation.subtype === "Highlight");
        comments.push({
          ordinal: comments.length,
          anchor: quote ? { ...anchor, quote } : anchor,
          originalText: text,
          author: cleanText(annotation.titleObj?.str ?? "").trim() || null,
        });
      }
    }
    return reconcile(sourceEntries, comments, skipped);
  });
}
