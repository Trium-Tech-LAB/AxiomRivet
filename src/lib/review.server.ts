import type { SupabaseClient } from "@supabase/supabase-js";
import type { Anchor } from "./comments/types";
import { latestPrecedence } from "./contract/precedence";
import type { Database } from "./database.types";
import { OCR_ENGINE } from "./ocr/context.server";
import { readFileReviewers, readReviewers } from "./reviewers/reviewers.server";
import { all } from "./tags/tags.server";
import { featureIndicative, validatedFeatures } from "./validation/features";

/**
 * The review screen's read (getReview), with the caller's own client: the screen and the API (R120)
 * read the same rows through the same rights. `sign` gives a file's address for the browser; the
 * API gives none.
 */
export async function readReview(
  supabase: SupabaseClient<Database>,
  projectId: string,
  sign: (path: string | null) => Promise<string | null>,
) {
  const [comments, fragments, specifications, validated, precedence, reviewers, files] =
    await Promise.all([
      // Paged: PostgREST returns at most max_rows per request (a screen and the API's total alike).
      all((from, to) =>
        supabase
          .from("comment")
          .select(
            "id, ordinal, anchor, original_text, author, item_mark, reviewed_document, bcf_status, bcf_type, snapshot_path, model_file, element_ids, document(id, file_name, type, storage_path), comment_ocr(words, zone, origin, engine, word_count), current_assessment(id, technical_merit, contract_status, proposed_reply, missing_information, undetermined_reason, origin, model, prompt_version, status, created_at, citation(ordinal, fragment_id, passage))",
          )
          .eq("project_id", projectId)
          .order("document_id")
          .order("ordinal")
          .order("id")
          .range(from, to),
      ),
      all((from, to) =>
        supabase
          .from("fragment")
          .select("id, document_id, section_path, article, page, sheet, row_number, text")
          .eq("project_id", projectId)
          .order("id")
          .range(from, to),
      ),
      all((from, to) =>
        supabase
          .from("document")
          .select("id, file_name, storage_path, piece_kind, piece_kind_label")
          .eq("project_id", projectId)
          .eq("type", "specification")
          .order("id")
          .range(from, to),
      ),
      validatedFeatures(supabase),
      latestPrecedence(supabase, projectId),
      // R99: the project's reviewers and the reviewer of each returned file (our members only).
      readReviewers(supabase, projectId),
      readFileReviewers(supabase, projectId),
    ]);
  const rows = await Promise.all(
    comments.map(async (comment) => {
      const assessment = comment.current_assessment[0] ?? null;
      // The current engine's reading, the one the assessment uses; an earlier engine's only if it
      // read words (a blank one may be a page whose image was not drawn, read again since).
      const reading =
        comment.comment_ocr.find((r) => r.engine === OCR_ENGINE) ??
        comment.comment_ocr.find((r) => r.word_count > 0);
      return {
        id: comment.id,
        anchor: comment.anchor as Anchor,
        text: comment.original_text,
        author: comment.author,
        itemMark: comment.item_mark,
        reviewedDocument: comment.reviewed_document,
        source: comment.document && {
          id: comment.document.id,
          file_name: comment.document.file_name,
          type: comment.document.type,
        },
        // The zone the local OCR read, rendered next to the remark (step 15): evidence only.
        drawing:
          reading && comment.document?.type === "annotated_pdf"
            ? {
                words: reading.words,
                zone: reading.zone as number[],
                url: await sign(comment.document.storage_path),
              }
            : null,
        bcf:
          comment.bcf_status || comment.bcf_type || comment.model_file
            ? {
                status: comment.bcf_status,
                type: comment.bcf_type,
                modelFile: comment.model_file,
                elementIds: comment.element_ids ?? [],
                snapshotUrl: comment.snapshot_path ? await sign(comment.snapshot_path) : null,
              }
            : null,
        assessment: assessment && {
          ...assessment,
          // A model proposal of a feature version not validated (the human rows are decisions).
          indicative:
            assessment.origin === "llm" &&
            featureIndicative(validated, "assessment", assessment.prompt_version),
          citation: [...assessment.citation].sort((a, b) => a.ordinal - b.ordinal),
        },
      };
    }),
  );
  // Every citation shows its piece: kind and file.
  const pieces = Object.fromEntries(
    specifications.map((d) => [
      d.id,
      { fileName: d.file_name, kind: d.piece_kind, kindLabel: d.piece_kind_label },
    ]),
  );
  return {
    comments: rows,
    reviewers,
    /** The reviewer key of each returned file; a file that is no return is absent. */
    fileReviewers: Object.fromEntries(files.ofFile),
    fragments: fragments,
    pieces,
    precedence,
  };
}
