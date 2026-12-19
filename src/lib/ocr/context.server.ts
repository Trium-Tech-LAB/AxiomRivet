import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../database.types";
import { cleanText } from "../text";
import { calloutFor, calloutLines, ocr, renderZone, usableWords, zoneOf } from "./zone";

type Client = SupabaseClient<Database>;

/**
 * Recorded with each reading, so that a later engine or setting can be told apart, and the key
 * of the stored readings: a new value reads every remark again. r2 (2026-12-19): a zone whose image
 * pdf.js did not draw is refused instead of read blank, so readings stored blank are redone.
 */
export const OCR_ENGINE = "tesseract fra+eng psm11 300dpi r2";
/** Longest drawing text kept per remark. */
export const MAX_DRAWING_TEXT_CHARS = 2000;

export type DrawingContext = {
  words: string;
  wordCount: number;
  zone: number[];
  origin: "callout" | "rectangle";
};

/**
 * The drawing text around a remark pinned on an annotated PDF: read once by the local OCR, then
 * stored (insert-only) and reused. Null for other remarks, and when the drawing cannot be read:
 * the assessment goes on without it and the next one tries again.
 */
export async function drawingContext(
  supabase: Client,
  comment: { id: string; project_id: string; anchor: unknown; document_id: string },
  options: { storedOnly?: boolean } = {},
): Promise<DrawingContext | null> {
  const anchor = (comment.anchor ?? {}) as { kind?: unknown; page?: unknown; rect?: unknown };
  if (anchor.kind !== "pdf" || typeof anchor.page !== "number" || !Array.isArray(anchor.rect))
    return null;
  const stored = await supabase
    .from("comment_ocr")
    .select("words, word_count, zone, origin")
    .eq("comment_id", comment.id)
    .eq("engine", OCR_ENGINE)
    .maybeSingle();
  if (stored.error) throw new Error(stored.error.message);
  if (stored.data)
    return {
      words: stored.data.words,
      wordCount: stored.data.word_count,
      zone: stored.data.zone as number[],
      origin: stored.data.origin,
    };
  // The API (R121) reads no file and stores no reading: a remark never read on a screen is
  // assessed without its drawing's words.
  if (options.storedOnly) return null;

  const document = await supabase
    .from("document")
    .select("type, storage_path")
    .eq("id", comment.document_id)
    .single();
  if (document.error) throw new Error(document.error.message);
  if (document.data.type !== "annotated_pdf" || !document.data.storage_path) return null;
  const file = await supabase.storage.from("documents").download(document.data.storage_path);
  if (file.error || !file.data) return null;

  const rect = anchor.rect as number[];
  const page = anchor.page;
  let read: {
    words: string;
    wordCount: number;
    confidence: number | null;
    zone: NonNullable<ReturnType<typeof zoneOf>>;
  };
  try {
    const bytes = new Uint8Array(await file.data.arrayBuffer());
    const zone = zoneOf(rect, calloutFor(await calloutLines(bytes), page, rect));
    if (!zone) return null;
    const kept = usableWords(await ocr(await renderZone(bytes, page, zone)));
    const words = cleanText(kept.map((w) => w.text).join(" "))
      // Control characters Postgres refuses and cleanText keeps (U+0085): never stored.
      .replace(/\p{Cc}/gu, " ")
      .slice(0, MAX_DRAWING_TEXT_CHARS)
      .replace(/[\uD800-\uDBFF]$/, "");
    read = {
      words,
      wordCount: kept.length,
      confidence:
        kept.length === 0 ? null : kept.reduce((sum, w) => sum + w.confidence, 0) / kept.length,
      zone,
    };
  } catch {
    // A drawing pdf.js or Tesseract cannot read, or one over a time or size cap: no context now.
    return null;
  }
  // A refused insert (a concurrent assessment stored the same reading first) only loses the
  // cache: the context is optional and never stops an assessment.
  await supabase.from("comment_ocr").insert({
    comment_id: comment.id,
    project_id: comment.project_id,
    zone: read.zone.box,
    origin: read.zone.origin,
    words: read.words,
    word_count: read.wordCount,
    confidence: read.confidence,
    engine: OCR_ENGINE,
  });
  return {
    words: read.words,
    wordCount: read.wordCount,
    zone: read.zone.box,
    origin: read.zone.origin,
  };
}
