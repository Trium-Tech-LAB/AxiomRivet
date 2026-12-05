import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { readUpload } from "../specification/import.server";
import { requireUser } from "../supabase.server";
import { browserUrl } from "../supabase-config";
import {
  importReplySheet,
  type ReplyImportResult,
  remarksOf,
  replyMappingSchema,
} from "./replies.server";
import { linkEvidence, linkScore } from "./threads";
import { readChainView } from "./view.server";

export type { ChainView, ReplyView, ThreadLinkView, ViewRemark, ViewReturn } from "./view.server";

const chainParams = z.object({ projectId: z.uuid(), documentCode: z.string().min(1).max(200) });

export const getChainView = createServerFn({ method: "GET" })
  .validator(chainParams)
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const view = await readChainView(supabase, data.projectId, data.documentCode);
    if (!view) throw new Error("Chain not found");
    // Short-lived signed URLs: the browser renders the returned drawings without a public bucket.
    const documents = await supabase
      .from("document")
      .select("id, storage_path")
      .in(
        "id",
        view.returns.map((r) => r.documentId),
      );
    if (documents.error) throw new Error(documents.error.message);
    const urls: Record<string, string | null> = {};
    for (const d of documents.data)
      urls[d.id] = d.storage_path
        ? browserUrl(
            (await supabase.storage.from("documents").createSignedUrl(d.storage_path, 60 * 60)).data
              ?.signedUrl,
          )
        : null;
    return { ...view, urls };
  });

/**
 * Records the user's decision on a thread link as a new row. The evidence and score stored are
 * recomputed here from the two remarks, never taken from the browser.
 */
export const decideThreadLink = createServerFn({ method: "POST" })
  .validator(
    z.object({
      projectId: z.uuid(),
      fromId: z.uuid(),
      toId: z.uuid(),
      decision: z.enum(["confirmed", "rejected"]),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const comments = await supabase
      .from("comment")
      .select("id, document_id")
      .eq("project_id", data.projectId)
      .in("id", [data.fromId, data.toId]);
    if (comments.error) throw new Error(comments.error.message);
    const from = comments.data.find((c) => c.id === data.fromId);
    const to = comments.data.find((c) => c.id === data.toId);
    if (!from || !to) throw new Error("Remark not found");
    const a = (await remarksOf(supabase, from.document_id)).find((r) => r.id === from.id);
    const b = (await remarksOf(supabase, to.document_id)).find((r) => r.id === to.id);
    if (!a || !b) throw new Error("Remark not found");
    const evidence = linkEvidence(a, b);
    const inserted = await supabase.from("thread_link").insert({
      project_id: data.projectId,
      from_comment_id: a.id,
      to_comment_id: b.id,
      decision: data.decision,
      score: linkScore(evidence),
      evidence,
    });
    if (inserted.error) throw new Error(inserted.error.message);
    return { ok: true as const };
  });

/** Confirms or rejects a reply proposed for a remark, or rejects a reference attachment. */
export const decideReplyLink = createServerFn({ method: "POST" })
  .validator(
    z.object({
      projectId: z.uuid(),
      replyId: z.uuid(),
      commentId: z.uuid(),
      method: z.enum(["reference", "similarity"]),
      decision: z.enum(["confirmed", "rejected"]),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    // A reference attachment can only be rejected; confirming it would change nothing.
    if (data.method === "reference" && data.decision === "confirmed") return { ok: true as const };
    const inserted = await supabase.from("reply_link").insert({
      project_id: data.projectId,
      reply_id: data.replyId,
      comment_id: data.commentId,
      method: data.method,
      decision: data.decision,
    });
    if (inserted.error) throw new Error(inserted.error.message);
    return { ok: true as const };
  });

const formData = (data: unknown) => {
  if (!(data instanceof FormData)) throw new Error("Expected form data");
  return data;
};

export const importReplies = createServerFn({ method: "POST" })
  .validator(formData)
  .handler(async ({ data }): Promise<ReplyImportResult> => {
    const { supabase } = await requireUser();
    const source = replyMappingSchema.parse(JSON.parse(String(data.get("source") ?? "{}")));
    const upload = await readUpload(data);
    if (upload.error !== null) return { ok: false, error: upload.error };
    return importReplySheet(
      supabase,
      upload.projectId,
      { name: upload.file.name, type: upload.file.type, bytes: upload.bytes },
      source,
    );
  });
