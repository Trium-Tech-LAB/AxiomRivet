import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { verdictWordsOf } from "./assessment/verdict-words";
import type { Anchor } from "./comments/types";
import { latestPrecedence } from "./contract/precedence";
import { copiedCitations } from "./library/copy.server";
import { readFileReviewers, readReviewers } from "./reviewers/reviewers.server";
import { requireUser } from "./supabase.server";
import { browserUrl } from "./supabase-config";
import { featureIndicative, validatedFeatures } from "./validation/features";

const STATUS_FILTERS = ["all", "toReview", "validated", "rejected", "undetermined"] as const;
export type StatusFilter = (typeof STATUS_FILTERS)[number];

/**
 * How many remarks of the project still wait for a person's decision (the review screen's
 * "to review", "undetermined" and not yet proposed ones): every remark whose current assessment is
 * neither validated nor rejected by a person. A model proposal alone leaves a remark to sort.
 */
export const countRemarksToDecide = createServerFn({ method: "GET" })
  .validator(z.object({ projectId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    // An external party reads the remarks of the returns shared with it but no assessment: it
    // sorts nothing here, as on the register (sortReader).
    const level = await supabase.rpc("access_level", { p_project_id: data.projectId });
    if (level.error) throw new Error(level.error.message);
    if (level.data !== "full" && level.data !== "limited") return 0;
    const [remarks, decided] = await Promise.all([
      supabase
        .from("comment")
        .select("id", { count: "exact", head: true })
        .eq("project_id", data.projectId),
      supabase
        .from("current_assessment")
        .select("id", { count: "exact", head: true })
        .eq("project_id", data.projectId)
        .in("status", ["validated", "rejected"]),
    ]);
    if (remarks.error || decided.error) throw new Error("remarks to decide");
    return Math.max(0, (remarks.count ?? 0) - (decided.count ?? 0));
  });

/** Everything the review screen shows for one project, current assessment per comment. */
export const getReview = createServerFn({ method: "GET" })
  .validator(z.object({ projectId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const [comments, fragments, specifications, validated, precedence, reviewers, files] =
      await Promise.all([
        supabase
          .from("comment")
          .select(
            "id, ordinal, anchor, original_text, author, item_mark, reviewed_document, bcf_status, bcf_type, snapshot_path, model_file, element_ids, document(id, file_name, type, storage_path), comment_ocr(words, zone, origin), current_assessment(id, technical_merit, contract_status, proposed_reply, missing_information, undetermined_reason, origin, model, prompt_version, status, created_at, citation(ordinal, fragment_id, passage))",
          )
          .eq("project_id", data.projectId)
          .order("document_id")
          .order("ordinal"),
        supabase
          .from("fragment")
          .select("id, document_id, section_path, article, page, sheet, row_number, text")
          .eq("project_id", data.projectId),
        supabase
          .from("document")
          .select("id, file_name, storage_path, piece_kind, piece_kind_label")
          .eq("project_id", data.projectId)
          .eq("type", "specification"),
        validatedFeatures(supabase),
        latestPrecedence(supabase, data.projectId),
        // R99: the project's reviewers and the reviewer of each returned file (our members only).
        readReviewers(supabase, data.projectId),
        readFileReviewers(supabase, data.projectId),
      ]);
    for (const result of [comments, fragments, specifications])
      if (result.error) throw new Error(result.error.message);

    // Short-lived signed URLs: the browser reads the files without a public bucket.
    const sign = async (path: string | null) =>
      path
        ? browserUrl(
            (await supabase.storage.from("documents").createSignedUrl(path, 60 * 60)).data
              ?.signedUrl,
          )
        : null;
    const rows = await Promise.all(
      (comments.data ?? []).map(async (comment) => {
        const assessment = comment.current_assessment[0] ?? null;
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
            comment.comment_ocr[0] && comment.document?.type === "annotated_pdf"
              ? {
                  words: comment.comment_ocr[0].words,
                  zone: comment.comment_ocr[0].zone as number[],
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
      (specifications.data ?? []).map((d) => [
        d.id,
        { fileName: d.file_name, kind: d.piece_kind, kindLabel: d.piece_kind_label },
      ]),
    );
    return {
      comments: rows,
      reviewers,
      /** The reviewer key of each returned file; a file that is no return is absent. */
      fileReviewers: Object.fromEntries(files.ofFile),
      fragments: fragments.data ?? [],
      pieces,
      precedence,
    };
  });

export type Review = Awaited<ReturnType<typeof getReview>>;
export type ReviewComment = Review["comments"][number];

export function reviewStatus(comment: ReviewComment): Exclude<StatusFilter, "all"> | "notAssessed" {
  const a = comment.assessment;
  if (!a) return "notAssessed";
  if (a.status === "validated") return "validated";
  if (a.status === "rejected") return "rejected";
  if (a.technical_merit === "undetermined" && a.contract_status === "undetermined")
    return "undetermined";
  return "toReview";
}

export const STATUS_FILTER_VALUES = STATUS_FILTERS;

const decisionSchema = z.object({
  commentId: z.uuid(),
  revisesId: z.uuid(),
  action: z.enum(["validate", "correct", "reject"]),
  technicalMerit: z.enum(["justified", "partially_justified", "unjustified", "undetermined"]),
  contractStatus: z.enum(["in_scope", "potentially_out_of_scope", "disputed", "undetermined"]),
  proposedReply: z.string().max(8000),
  /** R47: the validated reply copied from the library; its citations of this project are added. */
  copiedFrom: z.uuid().optional(),
});

/**
 * The human decision (invariant 3): a new assessment row of origin `human`, linked to the row it
 * revises, carrying over its verified citations. Nothing is updated. A reply that states a
 * verdict (invariant 1) is refused with the words found, for the person to reword it: it was
 * validated, then left out of the project manager's sheet without a word (maintainer,
 * 2026-12-08). A rejection keeps its text as it is: it is never written anywhere.
 */
export const decide = createServerFn({ method: "POST" })
  .validator(decisionSchema)
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const revised = await supabase
      .from("assessment")
      .select(
        "id, comment_id, project_id, missing_information, citation(ordinal, fragment_id, passage)",
      )
      .eq("id", data.revisesId)
      .single();
    if (revised.error) throw new Error(revised.error.message);
    if (revised.data.comment_id !== data.commentId)
      throw new Error("Assessment of another comment");
    const citations = [...revised.data.citation]
      .sort((a, b) => a.ordinal - b.ordinal)
      .map(({ fragment_id, passage }) => ({ fragment_id, passage }));
    citations.push(
      ...(await copiedCitations(
        supabase,
        revised.data.project_id,
        data.action === "reject" ? undefined : data.copiedFrom,
        citations,
      )),
    );
    if (data.action !== "reject") {
      const words = verdictWordsOf(
        data.proposedReply,
        citations.map((c) => c.passage),
      );
      if (words.length > 0) return { ok: false as const, error: "verdictWord" as const, words };
    }
    const recorded = await supabase.rpc("record_assessment", {
      p_comment_id: data.commentId,
      p_revises_id: data.revisesId,
      p_technical_merit: data.technicalMerit,
      p_contract_status: data.contractStatus,
      p_proposed_reply: data.proposedReply,
      p_origin: "human",
      p_status: data.action === "reject" ? "rejected" : "validated",
      p_citations: citations,
      p_missing_information: revised.data.missing_information ?? undefined,
    });
    if (recorded.error) throw new Error(recorded.error.message);
    return { ok: true as const, id: recorded.data };
  });
