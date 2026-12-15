import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { COMPARATORS, QUANTITY_KINDS, THRESHOLD_PATTERN } from "../requirements/values";
import { readUpload } from "../specification/import.server";
import { requireUser } from "../supabase.server";
import { all, allIn } from "../tags/tags.server";
import { classesBeforeWithdrawal } from "./classes.server";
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
            "document_id, number, created_at, document(file_name, document_work_package(work_package_id), fragment:live_fragment(id, ordinal, part, article, page, text))",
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
        // Every validated requirement, with or without a value (audit J15), page by page; and
        // the ones a change order withdrew, which a later change order may bring back.
        all((from, to) =>
          supabase
            .from("current_requirement")
            .select(
              "id, requirement_id, status, text, quantity_kind, comparator, threshold, tolerance, unit, cause",
            )
            .eq("project_id", data.projectId)
            .in("status", ["validated", "withdrawn"])
            .order("requirement_id")
            .range(from, to),
        ).then((rows) => ({ data: rows, error: null })),
      ]);
    for (const r of [roles, access, workPackages, orders, statuses, remarks, links])
      if (r.error) throw new Error(r.error.message);
    // A change order amends a requirement of the contract, never one of a reference text; a
    // requirement with a required class is amended on its scales.
    const versions = requirements.data.filter((v) => v.id && v.requirement_id);
    const [origins, classes] = await Promise.all([
      allIn(
        versions.map((v) => v.requirement_id as string),
        (chunk, from, to) =>
          supabase
            .from("requirement")
            .select("id, fragment(phase)")
            .in("id", chunk)
            .order("id")
            .range(from, to),
      ),
      allIn(
        versions.map((v) => v.id as string),
        (chunk, from, to) =>
          supabase
            .from("requirement_class")
            .select("requirement_version_id, required, scales")
            .in("requirement_version_id", chunk)
            .order("requirement_version_id")
            .range(from, to),
      ),
    ]);
    const ofContract = new Set(
      origins
        .filter((r) => r.fragment?.phase === "contract" || r.fragment?.phase === "change_order")
        .map((r) => r.id),
    );
    const classOf = new Map(classes.map((c) => [c.requirement_version_id, c]));
    // A withdrawn class requirement has no class row of its own: it is brought back on the
    // classes it had before (the latest version that had them).
    const withdrawnIds = versions
      .filter((v) => v.status === "withdrawn" && !classOf.has(v.id as string))
      .map((v) => v.requirement_id as string);
    const classBefore = await classesBeforeWithdrawal(supabase, withdrawnIds);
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
        const retroactive = latest
          ? await supabase.rpc("change_order_retroactive", { p_document_id: o.document_id })
          : { data: [], error: null };
        if (retroactive.error) throw new Error(retroactive.error.message);
        return {
          documentId: o.document_id,
          number: o.number,
          fileName: o.document.file_name,
          workPackageIds: o.document.document_work_package.map((l) => l.work_package_id),
          fragments: [...o.document.fragment].sort(
            (a, b) => a.ordinal - b.ordinal || a.part - b.part,
          ),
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
      requirements: versions
        .filter((v) => ofContract.has(v.requirement_id as string))
        .map((v) => {
          const required =
            classOf.get(v.id as string) ??
            (v.status === "withdrawn" ? classBefore.get(v.requirement_id as string) : undefined);
          return {
            versionId: v.id as string,
            requirementId: v.requirement_id as string,
            text: v.text as string,
            /** Withdrawn by a change order: amending it brings it back, it is not withdrawn twice. */
            withdrawn: v.status === "withdrawn",
            quantityKind: v.quantity_kind,
            comparator: v.comparator,
            threshold: v.threshold,
            tolerance: v.tolerance,
            unit: v.unit,
            /** The required class on each scale, for a class requirement (R20). */
            classes: required
              ? required.required.map((label, i) => ({
                  required: label,
                  scale: ((required.scales as string[][])[i] ?? []) as string[],
                }))
              : null,
          };
        }),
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

const citation = {
  versionId: z.uuid(),
  fragmentId: z.uuid(),
  passage: z.string().min(1).max(4000),
  text: z.string().trim().min(1).max(2000),
};

/**
 * A validated requirement amended by an accepted change order: a new validated version citing
 * a passage of one of its fragments. A requirement with a value takes the quantity, direction,
 * value, unit and tolerance the person enters; one with a required class takes the class the
 * person picks on each of its scales; one with neither takes its new text only. The database
 * derives the cause and refuses a passage outside the fragment or a change order not accepted.
 */
export const amendRequirementFn = createServerFn({ method: "POST" })
  .validator(
    z.object({
      ...citation,
      quantity: z
        .object({
          kind: z.enum(QUANTITY_KINDS),
          comparator: z.enum(COMPARATORS),
          threshold: z.string().trim().regex(THRESHOLD_PATTERN),
          unit: z.string().trim().min(1).max(20),
          tolerance: z.string().trim().regex(THRESHOLD_PATTERN),
        })
        .nullable(),
      /** The required label on each scale of a class requirement, in the scales' order. */
      required: z.array(z.string().trim().min(1).max(40)).min(1).max(6).nullable(),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    if (data.required) {
      // The scales are those of the version amended: a change order changes the class required,
      // not the scale it is read on.
      const current = await supabase
        .from("requirement_class")
        .select("scales")
        .eq("requirement_version_id", data.versionId)
        .maybeSingle();
      if (current.error) return outcome(current.error);
      let scales = current.data?.scales;
      if (!scales) {
        // A withdrawn class requirement is brought back on the scales it had before.
        const version = await supabase
          .from("requirement_version")
          .select("requirement_id, status")
          .eq("id", data.versionId)
          .single();
        if (version.error) return outcome(version.error);
        if (version.data.status === "withdrawn")
          scales = (await classesBeforeWithdrawal(supabase, [version.data.requirement_id])).get(
            version.data.requirement_id,
          )?.scales;
      }
      if (!scales) return { ok: false as const, error: "invalid" as const };
      const { error } = await supabase.rpc("decide_class_requirement", {
        p_revises_id: data.versionId,
        p_text: data.text,
        p_passage: data.passage.normalize("NFC"),
        p_required: data.required,
        p_scales: scales,
        p_fragment_id: data.fragmentId,
      });
      if (error?.code === "AR003") return { ok: false as const, error: "superseded" as const };
      return outcome(error);
    }
    const { error } = await supabase.rpc("decide_requirement", {
      p_revises_id: data.versionId,
      p_status: "validated",
      p_text: data.text,
      p_passage: data.passage.normalize("NFC"),
      p_fragment_id: data.fragmentId,
      ...(data.quantity && {
        p_quantity_kind: data.quantity.kind,
        p_comparator: data.quantity.comparator,
        p_threshold: data.quantity.threshold,
        p_unit: data.quantity.unit,
        p_tolerance: data.quantity.tolerance,
      }),
    });
    if (error?.code === "AR003") return { ok: false as const, error: "superseded" as const };
    return outcome(error);
  });

/**
 * A validated requirement an accepted change order withdraws (audit J15): a version of status
 * `withdrawn` citing the passage that says so. From the change order's effective date the
 * requirement no longer applies: no check runs on it and its results are to revalidate. Its
 * earlier versions stay readable, and a later change order may bring it back.
 */
export const withdrawRequirementFn = createServerFn({ method: "POST" })
  .validator(z.object(citation))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const current = await supabase
      .from("requirement_version")
      .select("quantity_kind, comparator, threshold, unit, tolerance")
      .eq("id", data.versionId)
      .single();
    if (current.error) return outcome(current.error);
    // The value as it stood is kept on the row, so that the history shows what was withdrawn.
    const { quantity_kind, comparator, threshold, unit, tolerance } = current.data;
    const { error } = await supabase.rpc("decide_requirement", {
      p_revises_id: data.versionId,
      p_status: "withdrawn",
      p_text: data.text,
      p_passage: data.passage.normalize("NFC"),
      p_fragment_id: data.fragmentId,
      ...(quantity_kind &&
        comparator &&
        threshold &&
        unit && {
          p_quantity_kind: quantity_kind,
          p_comparator: comparator,
          p_threshold: threshold,
          p_unit: unit,
          p_tolerance: tolerance ?? undefined,
        }),
    });
    if (error?.code === "AR003") return { ok: false as const, error: "superseded" as const };
    return outcome(error);
  });
