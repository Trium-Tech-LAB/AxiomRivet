import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { MAX_CLASS_COMPONENTS } from "@/lib/checks/rules";
import type { Trade } from "../contract/contract";
import { CallCapError, type ModelClient, NoProviderError } from "../llm";
import { resolveModel } from "../model-settings/settings.server";
import { KINDS as REGISTER_KINDS, type Kind as RegisterKind } from "../register/calibration";
import { requireUser } from "../supabase.server";
import { readRequirements } from "./list.server";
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
    return readRequirements(supabase, data.projectId, data.asOf);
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
