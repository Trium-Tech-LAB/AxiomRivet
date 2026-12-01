import { getDocumentProxy } from "unpdf";
import { ImportError, startsWith } from "../import-error";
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

/** One text, note or highlight annotation is a source entry; a comment when it carries text. */
export async function parseAnnotatedPdf(bytes: Uint8Array): Promise<Reconciliation> {
  if (!startsWith(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d]))
    throw new ImportError("unsupportedFormat");
  const pdf = await getDocumentProxy(new Uint8Array(bytes));
  const comments: CommentDraft[] = [];
  const skipped: SkippedEntry[] = [];
  for (let page = 1; page <= pdf.numPages; page++) {
    const pdfPage = await pdf.getPage(page);
    const annotations = (await pdfPage.getAnnotations()) as Annotation[];
    let items: TextItem[] | null = null;
    for (const annotation of annotations) {
      if (!annotation.subtype || !MARKUP.has(annotation.subtype)) continue;
      const rect = (annotation.rect ?? []).map((n) => Math.round(n * 100) / 100);
      const anchor = { kind: "pdf" as const, page, rect };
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
        author: annotation.titleObj?.str?.trim() || null,
      });
    }
  }
  return reconcile(comments, skipped);
}
