import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireUser } from "../supabase.server";
import { must, readOrders } from "./orders.server";

// R13: orders to a design office, their frozen input packages, the office's acknowledgement and
// its answer to the declared-hours clause, and the alert "inputs changed since the order". Read
// with the caller's own session: the policies decide what each side reads. No amount (D3).

export const ORDER_FORMATS = ["pdf_text_layer", "xlsx", "docx", "dwg"] as const;
export type OrderFormat = (typeof ORDER_FORMATS)[number];

/** A database refusal, as a code the screen translates. */
export function orderRefusal(code: string | undefined) {
  switch (code) {
    case "42501":
      return "forbidden" as const;
    case "AR030":
      return "partyRule" as const;
    case "AR031":
      return "notRead" as const;
    case "AR050":
      return "orderRule" as const;
    default:
      return "invalid" as const;
  }
}
export type OrderRefusal = ReturnType<typeof orderRefusal>;
const outcome = (error: { code?: string } | null) =>
  error ? { ok: false as const, error: orderRefusal(error.code) } : { ok: true as const };

/** Our side: the orders, and what a new order may cover for each design office. */
export const getOrders = createServerFn({ method: "GET" })
  .validator(z.object({ projectId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const [orders, roles, parties, documents, revisions] = await Promise.all([
      readOrders(supabase, data.projectId),
      supabase.rpc("my_roles", { p_project_id: data.projectId }),
      supabase
        .from("party")
        .select("id, name")
        .eq("project_id", data.projectId)
        .neq("kind", "internal")
        .order("created_at"),
      supabase
        .from("document")
        .select("id, file_name, piece_kind")
        .eq("project_id", data.projectId)
        .eq("type", "specification")
        .order("file_name"),
      // The pieces a later index replaces today: a replacement undone is not among them.
      supabase.rpc("revised_pieces", { p_project_id: data.projectId }),
    ]);
    const revised = new Set(must(revisions));
    // The database decides; this only hides the forms from those it would refuse.
    const canSend = must(roles).some((r) => r === "administrator" || r === "change_manager");
    // The offices whose people have joined: an order names only what their accounts read.
    const members = canSend
      ? await supabase.rpc("party_members", { p_project_id: data.projectId })
      : null;
    const joined = new Set(
      (members?.data ?? []).filter((m) => m.revoked_at === null).map((m) => m.party_id),
    );
    const choices = canSend
      ? await Promise.all(
          must(parties).map(async (p) => {
            // What the party's accounts read together: the entries it produces and its pieces.
            const list = await supabase.rpc("party_read_list", { p_party_id: p.id });
            const items = list.error ? [] : (list.data ?? []);
            return {
              partyId: p.id,
              name: p.name ?? "",
              joined: joined.has(p.id),
              entries: items
                .filter((i) => i.item === "register_entry")
                .map((i) => ({ id: i.id, label: i.label })),
              pieces: items
                .filter((i) => i.item === "document" && !revised.has(i.id))
                .map((i) => ({ id: i.id, label: i.label, kind: i.kind })),
            };
          }),
        )
      : [];
    return {
      orders,
      canSend,
      choices,
      // Candidates for a new revision of a packaged piece: the latest pieces of each kind.
      latestPieces: must(documents)
        .filter((d) => !revised.has(d.id))
        .map((d) => ({ id: d.id, fileName: d.file_name, kind: d.piece_kind })),
    };
  });

export const sendOrderFn = createServerFn({ method: "POST" })
  .validator(
    z.object({
      partyId: z.uuid(),
      entries: z
        .array(z.object({ entryId: z.uuid(), dueOn: z.iso.date() }))
        .min(1)
        .max(200),
      instructions: z.string().trim().min(1).max(8000),
      formats: z.array(z.enum(ORDER_FORMATS)).min(1).max(4),
      documentIds: z.array(z.uuid()).min(1).max(200),
      hoursClause: z.boolean(),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("send_order", {
      p_party_id: data.partyId,
      p_entries: data.entries.map((e) => ({ entry_id: e.entryId, due_on: e.dueOn })),
      p_instructions: data.instructions,
      p_formats: data.formats,
      p_document_ids: data.documentIds,
      p_hours_clause: data.hoursClause,
    });
    return outcome(error);
  });

export const recordRevisionFn = createServerFn({ method: "POST" })
  .validator(z.object({ documentId: z.uuid(), revisedById: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("record_piece_revision", {
      p_document_id: data.documentId,
      p_revised_by_document_id: data.revisedById,
    });
    return outcome(error);
  });

export const acknowledgeOrderFn = createServerFn({ method: "POST" })
  .validator(z.object({ orderId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("acknowledge_order", { p_order_id: data.orderId });
    return outcome(error);
  });

export const decideClauseFn = createServerFn({ method: "POST" })
  .validator(z.object({ orderId: z.uuid(), decision: z.enum(["accepted", "refused"]) }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("decide_hours_clause", {
      p_order_id: data.orderId,
      p_decision: data.decision,
    });
    return outcome(error);
  });
