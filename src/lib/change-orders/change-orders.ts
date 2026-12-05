import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { THRESHOLD_PATTERN } from "../requirements/values";
import { readUpload } from "../specification/import.server";
import { requireUser } from "../supabase.server";
import {
  type ChangeOrderImportResult,
  changeOrderSchema,
  importChangeOrderFile,
} from "./import.server";

export const CHANGE_ORDER_STATUSES = [
  "draft",
  "submitted",
  "accepted",
  "refused",
  "withdrawn",
] as const;
export type ChangeOrderStatus = (typeof CHANGE_ORDER_STATUSES)[number];

/** The statuses a person may record next, as the database enforces them. */
export function nextStatuses(current: ChangeOrderStatus | null): ChangeOrderStatus[] {
  switch (current) {
    case null:
      return ["draft", "submitted"];
    case "draft":
      return ["submitted", "withdrawn"];
    case "submitted":
      return ["accepted", "refused", "withdrawn"];
    case "accepted":
      return ["accepted", "withdrawn"];
    default:
      return [];
  }
}

/** The kinds of decision a retroactive change order lists. */
export const RETROACTIVE_KINDS = [
  "check_result",
  "requirement_version",
  "assessment",
  "revision_transition",
] as const;
export type RetroactiveKind = (typeof RETROACTIVE_KINDS)[number];

const outcome = (error: { code?: string } | null) =>
  !error
    ? { ok: true as const }
    : {
        ok: false as const,
        error:
          error.code === "42501"
            ? ("forbidden" as const)
            : error.code === "AR045"
              ? ("refused" as const)
              : error.code === "23514"
                ? ("passageNotInFragment" as const)
                : ("invalid" as const),
      };

/**
 * The change orders of a project (R35): each with its number, work packages, fragments, status
 * history, and for an accepted one the decisions recorded between its effective date and its
 * acceptance. Also the remarks a person validated as possibly outside the contract, with the
 * change orders they are linked to, and the validated requirements a change order may amend.
 */
export const getChangeOrders = createServerFn({ method: "GET" })
  .validator(z.object({ projectId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const [roles, access, workPackages, orders, statuses, remarks, links, requirements] =
      await Promise.all([
        supabase.rpc("my_roles", { p_project_id: data.projectId }),
        supabase.rpc("access_level", { p_project_id: data.projectId }),
        supabase
          .from("work_package")
          .select("id, code")
          .eq("project_id", data.projectId)
          .order("code"),
        supabase
          .from("change_order")
          .select(
            "document_id, number, created_at, document(file_name, document_work_package(work_package_id), fragment(id, ordinal, article, page, text))",
          )
          .eq("project_id", data.projectId)
          .order("created_at"),
        supabase
          .from("change_order_status_entry")
          .select("id, seq, document_id, status, effective_on, reason, recorded_at")
          .eq("project_id", data.projectId)
          .order("seq"),
        supabase
          .from("current_assessment")
          .select("comment_id, comment(ordinal, original_text, document(file_name))")
          .eq("project_id", data.projectId)
          .eq("contract_status", "potentially_out_of_scope")
          .eq("origin", "human")
          .eq("status", "validated"),
        supabase
          .from("change_order_remark")
          .select("comment_id, document_id, linked, seq")
          .eq("project_id", data.projectId)
          .order("seq"),
        supabase
          .from("current_requirement")
          .select(
            "id, requirement_id, text, quantity_kind, comparator, threshold, tolerance, unit, cause",
          )
          .eq("project_id", data.projectId)
          .eq("status", "validated")
          .not("quantity_kind", "is", null),
      ]);
    for (const r of [roles, access, workPackages, orders, statuses, remarks, links, requirements])
      if (r.error) throw new Error(r.error.message);
    const history = new Map<string, NonNullable<typeof statuses.data>>();
    for (const s of statuses.data ?? [])
      history.set(s.document_id, [...(history.get(s.document_id) ?? []), s]);
    // The latest row of each (remark, change order) pair is the current link.
    const linked = new Map<string, boolean>();
    for (const l of links.data ?? []) linked.set(`${l.comment_id}:${l.document_id}`, l.linked);
    const changeOrders = await Promise.all(
      (orders.data ?? []).map(async (o) => {
        const entries = history.get(o.document_id) ?? [];
        const latest = entries.at(-1) ?? null;
        const retroactive =
          latest?.status === "accepted"
            ? await supabase.rpc("change_order_retroactive", { p_document_id: o.document_id })
            : { data: [], error: null };
        if (retroactive.error) throw new Error(retroactive.error.message);
        return {
          documentId: o.document_id,
          number: o.number,
          fileName: o.document.file_name,
          workPackageIds: o.document.document_work_package.map((l) => l.work_package_id),
          fragments: [...o.document.fragment].sort((a, b) => a.ordinal - b.ordinal),
          status: (latest?.status ?? null) as ChangeOrderStatus | null,
          effectiveOn: latest?.status === "accepted" ? latest.effective_on : null,
          history: entries.map((s) => ({
            id: s.id,
            status: s.status as ChangeOrderStatus,
            effectiveOn: s.effective_on,
            reason: s.reason,
            recordedAt: s.recorded_at,
          })),
          retroactive: (retroactive.data ?? []).map((r) => ({
            id: r.id,
            kind: r.kind as RetroactiveKind,
            recordedAt: r.recorded_at,
          })),
        };
      }),
    );
    return {
      canEdit:
        access.data === "full" &&
        (roles.data ?? []).some((r) => r === "administrator" || r === "change_manager"),
      workPackages: workPackages.data ?? [],
      changeOrders,
      remarks: (remarks.data ?? [])
        .filter((r) => r.comment)
        .map((r) => ({
          commentId: r.comment_id,
          ordinal: r.comment?.ordinal ?? 0,
          text: r.comment?.original_text ?? "",
          fileName: r.comment?.document?.file_name ?? "",
          linkedTo: changeOrders
            .filter((o) => linked.get(`${r.comment_id}:${o.documentId}`))
            .map((o) => o.documentId),
        })),
      requirements: (requirements.data ?? []).map((v) => ({
        versionId: v.id as string,
        requirementId: v.requirement_id as string,
        text: v.text as string,
        quantityKind: v.quantity_kind,
        comparator: v.comparator,
        threshold: v.threshold,
        tolerance: v.tolerance,
        unit: v.unit,
      })),
    };
  });

export const importChangeOrder = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    if (!(data instanceof FormData)) throw new Error("Expected form data");
    return data;
  })
  .handler(async ({ data }): Promise<ChangeOrderImportResult> => {
    const { supabase } = await requireUser();
    const order = changeOrderSchema.parse(JSON.parse(String(data.get("changeOrder") ?? "{}")));
    const upload = await readUpload(data);
    if (upload.error !== null) return { ok: false, error: upload.error };
    return importChangeOrderFile(
      supabase,
      upload.projectId,
      { name: upload.file.name, type: upload.file.type, bytes: upload.bytes },
      order,
    );
  });

/** A status recorded by a person, with its reason; an accepted one carries its effective date. */
export const recordChangeOrderStatusFn = createServerFn({ method: "POST" })
  .validator(
    z
      .object({
        documentId: z.uuid(),
        status: z.enum(CHANGE_ORDER_STATUSES),
        reason: z.string().trim().min(1).max(2000),
        effectiveOn: z.iso.date().nullable(),
      })
      .refine((s) => (s.status === "accepted") === (s.effectiveOn !== null)),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("record_change_order_status", {
      p_document_id: data.documentId,
      p_status: data.status,
      p_reason: data.reason,
      ...(data.effectiveOn && { p_effective_on: data.effectiveOn }),
    });
    return outcome(error);
  });

/** Links, or unlinks, a remark flagged possibly outside the contract to a change order. */
export const linkChangeOrderRemarkFn = createServerFn({ method: "POST" })
  .validator(z.object({ commentId: z.uuid(), documentId: z.uuid(), linked: z.boolean() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("link_change_order_remark", {
      p_comment_id: data.commentId,
      p_document_id: data.documentId,
      p_linked: data.linked,
    });
    return outcome(error);
  });

/**
 * A validated requirement amended by an accepted change order: a new validated version citing
 * a passage of one of its fragments, with the threshold and tolerance the person enters. The
 * database derives the cause and refuses a passage outside the fragment or a change order not
 * accepted.
 */
export const amendRequirementFn = createServerFn({ method: "POST" })
  .validator(
    z.object({
      versionId: z.uuid(),
      fragmentId: z.uuid(),
      passage: z.string().min(1).max(4000),
      text: z.string().trim().min(1).max(2000),
      threshold: z.string().trim().regex(THRESHOLD_PATTERN),
      tolerance: z.string().trim().regex(THRESHOLD_PATTERN),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const current = await supabase
      .from("requirement_version")
      .select("quantity_kind, comparator, unit")
      .eq("id", data.versionId)
      .single();
    if (current.error) return outcome(current.error);
    const { quantity_kind, comparator, unit } = current.data;
    if (!quantity_kind || !comparator || !unit) return { ok: false as const, error: "invalid" };
    const { error } = await supabase.rpc("decide_requirement", {
      p_revises_id: data.versionId,
      p_status: "validated",
      p_text: data.text,
      p_passage: data.passage.normalize("NFC"),
      p_fragment_id: data.fragmentId,
      p_quantity_kind: quantity_kind,
      p_comparator: comparator,
      p_threshold: data.threshold,
      p_unit: unit,
      p_tolerance: data.tolerance,
    });
    if (error?.code === "AR003") return { ok: false as const, error: "superseded" as const };
    return outcome(error);
  });
