import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { MAX_CLASS_COMPONENTS } from "@/lib/checks/rules";
import type { Trade } from "../contract/contract";
import { REQUIREMENT_PHASES } from "../contract/kinds";
import { CallCapError, type ModelClient, NoProviderError } from "../llm";
import { resolveModel } from "../model-settings/settings.server";
import { heldPassage, readFragments } from "../reference/held";
import { KINDS as REGISTER_KINDS, type Kind as RegisterKind } from "../register/calibration";
import { requireUser } from "../supabase.server";
import { all, allIn } from "../tags/tags.server";
import { featureIndicative, validatedFeatures } from "../validation/features";
import { proposeRequirements } from "./propose.server";
import { COMPARATORS, QUANTITY_KINDS, THRESHOLD_PATTERN } from "./values";

export type RequirementRow = {
  requirementId: string;
  /** The register kinds of document it concerns, as last recorded (R43), or null if never. */
  concerns: RegisterKind[] | null;
  /** Null for a requirement typed from a clause of a standard held as references only (R17). */
  fragmentId: string | null;
  /** The clause it cites instead of a passage, with its text's reference. */
  clause: { reference: string; clause: string } | null;
  versionId: string;
  status: "proposed" | "validated" | "rejected" | "withdrawn";
  version: number | null;
  text: string;
  passage: string | null;
  quantityKind: (typeof QUANTITY_KINDS)[number] | null;
  comparator: (typeof COMPARATORS)[number] | null;
  threshold: string | null;
  /** In the threshold's unit; null on a quantified version validated before step 31 (zero). */
  tolerance: string | null;
  unit: string | null;
  origin: "llm" | "human";
  /** A model proposal of a feature version not validated. */
  indicative: boolean;
  /** A class requirement: the required label and the scale of each component (R20). */
  requiredClass: { required: string[]; scales: string[][] } | null;
  /**
   * The trades whose dictionary templates are offered (R23): the requirement's work package's, or
   * every package's of the project for a requirement common to it.
   */
  trades: Trade[];
  /** A version amended by a change order (R35): its number, and whether it is in force then. */
  changeOrder: { number: string; inForce: boolean } | null;
  /**
   * The decision that applies today when it is not the one listed: a change order in force
   * amends or withdraws the requirement, and its reading was decided again since.
   */
  applies: { number: string | null; withdrawn: boolean; value: string | null } | null;
  createdAt: string;
};

export const listRequirements = createServerFn({ method: "GET" })
  .validator(z.object({ projectId: z.uuid(), asOf: z.iso.datetime({ offset: true }).optional() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const [fragments, current, refusedScans, validated, clauses, packages, orders, statuses] =
      await Promise.all([
        supabase
          .from("fragment")
          .select(
            "id, text, article, page, sheet, row_number, section_path, document_id, ordinal, document(file_name, piece_kind, piece_kind_label)",
          )
          .eq("project_id", data.projectId)
          .in("phase", REQUIREMENT_PHASES)
          .order("document_id")
          .order("ordinal"),
        // Read as of a date: the latest row of each requirement inserted by then.
        data.asOf
          ? supabase.rpc("requirements_as_of", { p_project_id: data.projectId, p_as_of: data.asOf })
          : supabase.from("current_requirement").select("*").eq("project_id", data.projectId),
        supabase
          .from("requirement_scan")
          .select("fragment_id")
          .eq("project_id", data.projectId)
          .eq("outcome", "citation"),
        validatedFeatures(supabase),
        supabase
          .from("reference_clause")
          .select("id, clause, document(reference_code)")
          .eq("project_id", data.projectId),
        supabase.from("work_package").select("id, trade").eq("project_id", data.projectId),
        supabase
          .from("change_order")
          .select("document_id, number")
          .eq("project_id", data.projectId),
        supabase
          .from("change_order_status_entry")
          .select("document_id, status, effective_on")
          .eq("project_id", data.projectId)
          // Statuses as recorded at the reading time, like the versions.
          .lte("recorded_at", data.asOf ?? new Date().toISOString())
          .order("seq"),
      ]);
    if (packages.error) throw new Error(packages.error.message);
    if (orders.error) throw new Error(orders.error.message);
    if (statuses.error) throw new Error(statuses.error.message);
    // The latest status of each change order; in force when accepted from the reading day (UTC).
    const latest = new Map(statuses.data.map((e) => [e.document_id, e]));
    const today = (data.asOf ?? new Date().toISOString()).slice(0, 10);
    const changeOrderOf = new Map(
      orders.data.map((o) => {
        const e = latest.get(o.document_id);
        const inForce = e?.status === "accepted" && (e.effective_on ?? "") <= today;
        return [o.document_id, { number: o.number, inForce }];
      }),
    );
    const tradeOf = new Map(packages.data.map((w) => [w.id, w.trade]));
    if (clauses.error) throw new Error(clauses.error.message);
    const clauseOf = new Map(
      clauses.data.map((c) => [
        c.id,
        { reference: c.document.reference_code ?? "", clause: c.clause },
      ]),
    );
    if (refusedScans.error) throw new Error(refusedScans.error.message);
    if (fragments.error) throw new Error(fragments.error.message);
    if (current.error) throw new Error(current.error.message);
    const requirementIds = (current.data ?? []).map((v) => v.requirement_id as string);
    const owners = await supabase
      .from("requirement")
      .select("id, fragment_id, work_package_id")
      .in(
        "id",
        requirementIds.length > 0 ? requirementIds : ["00000000-0000-0000-0000-000000000000"],
      );
    if (owners.error) throw new Error(owners.error.message);
    const classes = await supabase
      .from("requirement_class")
      .select("requirement_version_id, required, scales")
      .eq("project_id", data.projectId);
    if (classes.error) throw new Error(classes.error.message);
    const classOf = new Map(
      classes.data.map((k) => [
        k.requirement_version_id,
        { required: k.required, scales: k.scales as string[][] },
      ]),
    );
    const fragmentOf = new Map(owners.data.map((r) => [r.id, r.fragment_id]));
    const concernRows = await all((from, to) =>
      supabase
        .from("requirement_concern")
        .select("requirement_id, kinds")
        .eq("project_id", data.projectId)
        .order("seq", { ascending: false })
        .range(from, to),
    );
    const concernsOf = new Map<string, RegisterKind[]>();
    for (const c of concernRows)
      if (!concernsOf.has(c.requirement_id)) concernsOf.set(c.requirement_id, c.kinds);
    const tradesOf = new Map(
      owners.data.map((r) => {
        const own = r.work_package_id ? tradeOf.get(r.work_package_id) : undefined;
        return [r.id, own ? [own] : [...new Set(tradeOf.values())]];
      }),
    );
    // A passage whose fragment the caller does not read is not shown (a standard's outside
    // licensed_text, R17).
    const cited = await readFragments(
      supabase,
      (current.data ?? []).map((v) => v.fragment_id as string | null),
    );
    // Read today only: at a date, the versions listed are already those recorded by then.
    const appliesOf = new Map<string, RequirementRow["applies"]>();
    if (!data.asOf) {
      const other = await all((from, to) =>
        supabase
          .rpc("requirements_applying_another", { p_project_id: data.projectId })
          .order("requirement_id")
          .range(from, to),
      );
      const versions = await allIn(
        other.map((o) => o.version_id),
        (chunk, from, to) =>
          supabase
            .from("requirement_version")
            .select("id, requirement_id, status, comparator, threshold, unit, change_order_id")
            .in("id", chunk)
            .order("id")
            .range(from, to),
      );
      // A change order that applies while another decision is listed. (A change order listed
      // while not in force is already said beside it.)
      for (const v of versions) {
        if (!v.change_order_id) continue;
        appliesOf.set(v.requirement_id, {
          number: changeOrderOf.get(v.change_order_id)?.number ?? null,
          withdrawn: v.status === "withdrawn",
          value: v.threshold ? [v.threshold, v.unit].filter(Boolean).join(" ") : null,
        });
      }
    }
    const requirements: RequirementRow[] = (current.data ?? []).map((v) => ({
      applies: appliesOf.get(v.requirement_id as string) ?? null,
      requirementId: v.requirement_id as string,
      concerns: concernsOf.get(v.requirement_id as string) ?? null,
      fragmentId:
        (v.fragment_id as string | null) ?? fragmentOf.get(v.requirement_id as string) ?? null,
      clause: v.clause_id ? (clauseOf.get(v.clause_id) ?? null) : null,
      versionId: v.id as string,
      status: v.status as RequirementRow["status"],
      version: v.version,
      text: v.text as string,
      passage: heldPassage(cited, v.fragment_id as string | null, v.passage),
      quantityKind: v.quantity_kind,
      comparator: v.comparator,
      threshold: v.threshold,
      tolerance: v.tolerance,
      unit: v.unit,
      requiredClass: classOf.get(v.id as string) ?? null,
      trades: tradesOf.get(v.requirement_id as string) ?? [],
      changeOrder: v.change_order_id ? (changeOrderOf.get(v.change_order_id) ?? null) : null,
      origin: v.origin as RequirementRow["origin"],
      indicative:
        v.origin === "llm" &&
        featureIndicative(validated, "requirement_proposal", v.prompt_version as string | null),
      createdAt: v.created_at as string,
    }));
    const order = new Map(fragments.data.map((f, i) => [f.id, i]));
    requirements.sort(
      (a, b) =>
        (order.get(a.fragmentId ?? "") ?? order.size) -
          (order.get(b.fragmentId ?? "") ?? order.size) || a.createdAt.localeCompare(b.createdAt),
    );
    const count = (s: RequirementRow["status"]) =>
      requirements.filter((r) => r.status === s).length;
    return {
      fragments: fragments.data.map((f) => ({
        id: f.id,
        text: f.text,
        article: f.article,
        page: f.page,
        sheet: f.sheet,
        row_number: f.row_number,
        sectionPath: f.section_path,
        piece: f.document,
      })),
      requirements,
      refusedFragmentIds: refusedScans.data.map((r) => r.fragment_id),
      counts: {
        proposed: count("proposed"),
        validated: count("validated"),
        rejected: count("rejected"),
        withdrawn: count("withdrawn"),
      },
    };
  });

/** The register kinds of document a requirement concerns (R43's preset question): a new row. */
export const setRequirementConcern = createServerFn({ method: "POST" })
  .validator(
    z.object({
      requirementId: z.uuid(),
      kinds: z.array(z.enum(REGISTER_KINDS)).max(REGISTER_KINDS.length),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("set_requirement_concern", {
      p_requirement_id: data.requirementId,
      p_kinds: [...new Set(data.kinds)],
    });
    if (error?.code === "42501") return { ok: false as const };
    if (error) throw new Error(error.message);
    return { ok: true as const };
  });

export const runRequirementProposal = createServerFn({ method: "POST" })
  .validator(z.object({ projectId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    let model: ModelClient;
    try {
      model = await resolveModel("requirement_extraction");
    } catch (error) {
      if (error instanceof NoProviderError)
        return { ok: false as const, error: "noProvider" as const };
      throw error;
    }
    try {
      return { ok: true as const, ...(await proposeRequirements(supabase, model, data.projectId)) };
    } catch (error) {
      if (error instanceof CallCapError) return { ok: false as const, error: "callCap" as const };
      throw error;
    }
  });

const quantitySchema = z.object({
  kind: z.enum(QUANTITY_KINDS),
  comparator: z.enum(COMPARATORS),
  threshold: z.string().regex(THRESHOLD_PATTERN),
  /** Entered by the person who validates, in the threshold's unit; never from the model. */
  tolerance: z.string().trim().regex(THRESHOLD_PATTERN),
  unit: z.string().trim().min(1).max(20),
});

/**
 * A requirement the model missed, entered by a person on one fragment of a contract piece: the
 * cited passage must be an exact extract of that fragment (invariant 2, checked by the database).
 * It enters as proposed, with origin `human`, and is validated like any other.
 */
export const addRequirement = createServerFn({ method: "POST" })
  .validator(
    z.object({
      fragmentId: z.uuid(),
      text: z.string().trim().min(1).max(2000),
      passage: z.string().trim().min(1).max(4000),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("propose_requirement", {
      p_fragment_id: data.fragmentId,
      p_text: data.text,
      p_passage: data.passage.normalize("NFC"),
      p_origin: "human",
    });
    if (error?.code === "23514")
      return { ok: false as const, error: "passageNotInFragment" as const };
    if (error?.code === "42501") return { ok: false as const, error: "forbidden" as const };
    if (error) throw new Error(error.message);
    return { ok: true as const };
  });

export const decideRequirement = createServerFn({ method: "POST" })
  .validator(
    z.object({
      versionId: z.uuid(),
      status: z.enum(["validated", "rejected"]),
      text: z.string().trim().min(1).max(2000),
      // Null for a requirement that cites a clause instead of a passage (R17).
      passage: z.string().min(1).max(4000).nullable(),
      quantity: quantitySchema.nullable(),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("decide_requirement", {
      p_revises_id: data.versionId,
      p_status: data.status,
      p_text: data.text,
      // A clause requirement passes no passage: the database keeps the clause (R17).
      p_passage: data.passage?.normalize("NFC") as string,
      ...(data.quantity && {
        p_quantity_kind: data.quantity.kind,
        p_comparator: data.quantity.comparator,
        p_threshold: data.quantity.threshold,
        p_unit: data.quantity.unit,
        p_tolerance: data.quantity.tolerance,
      }),
    });
    if (error?.code === "23514")
      return { ok: false as const, error: "passageNotInFragment" as const };
    if (error?.code === "42501") return { ok: false as const, error: "forbidden" as const };
    if (error?.code === "AR003") return { ok: false as const, error: "superseded" as const };
    if (error) throw new Error(error.message);
    return { ok: true as const };
  });

/**
 * Validates a requirement as a required class (R20, classification_match): the required label of
 * each component and its scale, from lowest to highest, as the person orders it. One step makes a
 * new validated version with its class; the database refuses a label missing from its scale or a
 * scale that repeats one.
 */
export const decideClassRequirement = createServerFn({ method: "POST" })
  .validator(
    z.object({
      versionId: z.uuid(),
      text: z.string().trim().min(1).max(2000),
      passage: z.string().min(1).max(4000),
      components: z
        .array(
          z.object({
            required: z.string().trim().min(1).max(40),
            scale: z.array(z.string().trim().min(1).max(40)).min(2).max(30),
          }),
        )
        .min(1)
        .max(MAX_CLASS_COMPONENTS),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("decide_class_requirement", {
      p_revises_id: data.versionId,
      p_text: data.text,
      p_passage: data.passage.normalize("NFC"),
      p_required: data.components.map((c) => c.required),
      p_scales: data.components.map((c) => c.scale),
    });
    if (error?.code === "23514") return { ok: false as const, error: "invalidClass" as const };
    if (error?.code === "42501") return { ok: false as const, error: "forbidden" as const };
    if (error?.code === "AR003") return { ok: false as const, error: "superseded" as const };
    if (error) throw new Error(error.message);
    return { ok: true as const };
  });
