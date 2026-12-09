import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { RULES } from "../checks/rules";
import { CallCapError, type ModelClient, NoProviderError } from "../llm";
import { resolveModel } from "../model-settings/settings.server";
import { requireUser } from "../supabase.server";
import { all } from "../tags/tags.server";
import { proposeNoteInventory } from "./propose.server";

/** Maps a database refusal to a code the screen translates. */
function refusal(code: string | undefined) {
  if (code === "AR070") return "pending" as const;
  if (code === "AR071") return "citation" as const;
  if (code === "AR005") return "state" as const;
  if (code === "AR003") return "stale" as const;
  if (code === "AR001") return "notValidated" as const;
  if (code === "AR112") return "ambiguous" as const;
  if (code === "42501") return "forbidden" as const;
  return "invalid" as const;
}

const outcome = (error: { code?: string } | null) =>
  error ? { ok: false as const, error: refusal(error.code) } : { ok: true as const };

/** States of an item that leave it pending: the note does not leave internal checking. */
export const PENDING_STATES = [
  "proposed",
  "validated",
  "not_checked",
  "awaiting_run",
  "to_revalidate",
  "not_computed",
] as const;

/** The calculation notes the caller reads, each with its items and counts. */
export const getNotes = createServerFn({ method: "GET" })
  .validator(z.object({ projectId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const access = await supabase.rpc("my_access", { p_project_id: data.projectId });
    if (access.error) throw new Error(access.error.message);
    const external = (access.data ?? []).some((a) => a.party_kind !== "internal");
    const [notes, roles, decisions, members, coverage] = await Promise.all([
      supabase.rpc("note_list", { p_project_id: data.projectId }),
      supabase.rpc("my_roles", { p_project_id: data.projectId }),
      // A design office reads no requirement: it checks nothing here.
      external
        ? { data: [], error: null }
        : supabase
            .from("requirement_decision")
            .select("requirement_id, status, text, quantity_kind, comparator, threshold, unit")
            .eq("project_id", data.projectId)
            .eq("status", "validated"),
      supabase.rpc("project_members", { p_project_id: data.projectId }),
      // The passages of each note that hold a number, and those a run examined (audit lot 4).
      supabase.rpc("note_coverage", { p_project_id: data.projectId }),
    ]);
    for (const r of [notes, roles, decisions, members, coverage])
      if (r.error) throw new Error(r.error.message);
    const emailOf = new Map((members.data ?? []).map((m) => [m.user_id, m.email]));
    // The model's own proposal of each item, the result a person reports on (a design office
    // reads no note_item row and sends no feedback).
    const proposals = external
      ? []
      : await all((from, to) =>
          supabase
            .from("note_item")
            .select("id, item_id")
            .eq("project_id", data.projectId)
            .eq("origin", "llm")
            .is("revises_id", null)
            .order("seq")
            .range(from, to),
        );
    const proposalOf = new Map(proposals.map((p) => [p.item_id, p.id]));
    const withItems = await Promise.all(
      (notes.data ?? []).map(async (note) => {
        const items = await supabase.rpc("note_items", { p_document_id: note.document_id });
        if (items.error) throw new Error(items.error.message);
        const passages = (coverage.data ?? []).find((c) => c.document_id === note.document_id);
        return {
          ...note,
          passages: {
            withNumber: passages?.with_number ?? 0,
            examined: passages?.examined ?? 0,
            withoutItem: passages?.without_item ?? 0,
          },
          items: (items.data ?? []).map((i) => ({
            ...i,
            proposalId: i.item_id ? (proposalOf.get(i.item_id) ?? null) : null,
            decidedBy: i.decided_by ? (emailOf.get(i.decided_by) ?? null) : null,
            anchor: i.anchor as {
              sheet?: string;
              cell?: string;
              formula?: string | null;
              hidden?: boolean;
              page?: number;
              /** How the number was read: two possible meanings, or rounded to 12 decimals. */
              ambiguous?: boolean;
              rounded?: boolean;
            } | null,
          })),
        };
      }),
    );
    return {
      notes: withItems,
      external,
      canDecide: !external && (roles.data ?? []).some((r) => r === "producer" || r === "checker"),
      canCheck: !external && (roles.data ?? []).includes("producer"),
      requirements: (decisions.data ?? [])
        .filter((d) => d.quantity_kind)
        .map((d) => ({
          id: d.requirement_id as string,
          text: d.text as string,
          comparator: d.comparator,
          threshold: d.threshold,
          unit: d.unit,
        })),
    };
  });

export const proposeInventory = createServerFn({ method: "POST" })
  .validator(z.object({ documentId: z.uuid(), from: z.number().int().min(0).default(0) }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    let model: ModelClient;
    try {
      model = await resolveModel("note_inventory");
    } catch (error) {
      if (error instanceof NoProviderError)
        return { ok: false as const, error: "noProvider" as const };
      throw error;
    }
    try {
      return {
        ok: true as const,
        ...(await proposeNoteInventory(supabase, model, data.documentId, data.from)),
      };
    } catch (error) {
      if (error instanceof CallCapError) return { ok: false as const, error: "callCap" as const };
      throw error;
    }
  });

export const decideNoteItem = createServerFn({ method: "POST" })
  .validator(
    z.object({
      rowId: z.uuid(),
      status: z.enum(["validated", "rejected"]),
      quantity: z.string().trim().min(1).max(200).optional(),
      /** A correction, written with a point or a comma as decimal mark. */
      value: z
        .string()
        .trim()
        .regex(/^-?[0-9]{1,12}([.,][0-9]{1,12})?$/)
        .optional(),
      unit: z.string().trim().max(20).optional(),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("decide_note_item", {
      p_revises_id: data.rowId,
      p_status: data.status,
      ...(data.quantity && { p_quantity: data.quantity }),
      ...(data.value && { p_value: data.value.replace(",", ".") }),
      ...(data.unit !== undefined && { p_unit: data.unit }),
    });
    return outcome(error);
  });

export const recordNoteOutcome = createServerFn({ method: "POST" })
  .validator(
    z.object({
      itemId: z.uuid(),
      kind: z.enum(["not_checked", "reviewed", "not_applicable"]),
      reason: z.string().trim().max(2000).optional(),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("record_note_item_outcome", {
      p_item_id: data.itemId,
      p_kind: data.kind,
      ...(data.reason && { p_reason: data.reason }),
    });
    return outcome(error);
  });

export const createNoteCheck = createServerFn({ method: "POST" })
  .validator(
    z.object({
      itemId: z.uuid(),
      requirementId: z.uuid(),
      rule: z.enum(RULES),
      objectLabel: z.string().trim().min(1).max(200),
      inputName: z.string().min(1).max(40).optional(),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("create_note_check", {
      p_item_id: data.itemId,
      p_requirement_id: data.requirementId,
      p_rule: data.rule,
      p_object_label: data.objectLabel,
      ...(data.inputName && { p_input_name: data.inputName }),
    });
    return outcome(error);
  });

/**
 * R19a: a validated item fills one input of a check another item of the same note opened; the
 * database checks the note, the input name and that the input is not entered yet.
 */
export const bindNoteItemInput = createServerFn({ method: "POST" })
  .validator(
    z.object({
      itemId: z.uuid(),
      checkId: z.uuid(),
      inputName: z.string().trim().min(1).max(40),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("bind_note_item_input", {
      p_item_id: data.itemId,
      p_check_id: data.checkId,
      p_input_name: data.inputName,
    });
    return outcome(error);
  });

/** Escapes the wildcards of a LIKE pattern, so that the passage is matched as written. */
const likeEscaped = (text: string) => text.replace(/[\\%_]/g, (c) => `\\${c}`);

/**
 * A calculation the model missed, added by a person: the passage is found among the note's own
 * fragments (an exact substring, invariant 2, checked again by the database) and the item is
 * proposed with origin `manual`, to be validated like any other.
 */
export const addNoteItem = createServerFn({ method: "POST" })
  .validator(
    z.object({
      documentId: z.uuid(),
      quantity: z.string().trim().min(1).max(200),
      /** Written with a point or a comma as decimal mark, digits grouped by spaces or not. */
      value: z
        .string()
        .transform((v) => v.replace(/[\s  ]/g, "").replace(",", "."))
        .pipe(z.string().regex(/^-?[0-9]{1,12}([.][0-9]{1,12})?$/)),
      unit: z.string().trim().max(20),
      passage: z.string().min(1).max(2000),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const passage = data.passage.trim();
    if (passage === "") return { ok: false as const, error: "passage" as const };
    const { data: fragments, error } = await supabase
      .from("fragment")
      .select("id, text")
      .eq("document_id", data.documentId)
      .like("text", `%${likeEscaped(passage)}%`)
      .order("ordinal")
      .limit(50);
    if (error) throw new Error(error.message);
    // `like` folds nothing but may still match where `includes` does not (escaping aside): keep
    // the first fragment that holds the passage exactly.
    const fragment = (fragments ?? []).find((f) => f.text.includes(passage));
    if (!fragment) return { ok: false as const, error: "passage" as const };
    const { error: refused } = await supabase.rpc("propose_note_item", {
      p_document_id: data.documentId,
      p_quantity: data.quantity,
      p_value: data.value,
      p_unit: data.unit,
      p_inputs: [],
      p_fragment_id: fragment.id,
      p_passage: passage,
      p_origin: "manual",
    });
    if (refused?.code === "AR071") return { ok: false as const, error: "passage" as const };
    return outcome(refused);
  });
