import { getDocumentProxy } from "unpdf";
import { ImportError, startsWith } from "../import-error";
import { type CommentDraft, type Reconciliation, reconcile, type SkippedEntry } from "./types";

/** PDF markup annotations, i.e. the ones a reviewer writes. Links, popups and widgets are not. */
const MARKUP = new Set([
  "Text",
  "FreeText",
  "Line",
  "Square",
  "Circle",
  "Polygon",
  "PolyLine",
  "Highlight",
  "Underline",
  "Squiggly",
  "StrikeOut",
  "Stamp",
  "Caret",
  "Ink",
  "FileAttachment",
  "Redact",
]);

type Annotation = {
  subtype?: string;
  rect?: number[];
  contentsObj?: { str?: string };
  titleObj?: { str?: string };
};

/** One markup annotation is one source entry; it becomes a comment when it carries text. */
export async function parseAnnotatedPdf(bytes: Uint8Array): Promise<Reconciliation> {
  if (!startsWith(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d]))
    throw new ImportError("unsupportedFormat");
  const pdf = await getDocumentProxy(new Uint8Array(bytes));
  const comments: CommentDraft[] = [];
  const skipped: SkippedEntry[] = [];
  for (let page = 1; page <= pdf.numPages; page++) {
    const annotations = (await (await pdf.getPage(page)).getAnnotations()) as Annotation[];
    for (const annotation of annotations) {
      if (!annotation.subtype || !MARKUP.has(annotation.subtype)) continue;
      const rect = (annotation.rect ?? []).map((n) => Math.round(n * 100) / 100);
      const anchor = { kind: "pdf" as const, page, rect };
      const text = (annotation.contentsObj?.str ?? "").trim();
      if (!text) {
        skipped.push({ anchor, reason: "annotationWithoutText" });
        continue;
      }
      comments.push({
        ordinal: comments.length,
        anchor,
        originalText: text.normalize("NFC"),
        author: annotation.titleObj?.str?.trim() || null,
      });
    }
  }
  return reconcile(comments, skipped);
}
