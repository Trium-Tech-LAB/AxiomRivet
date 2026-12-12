// R43 screen: ask a question, ask the preset question on a register entry, read one's own
// exchanges back. Every read and write goes through the caller's client, under row-level security.
import type { SupabaseClient } from "@supabase/supabase-js";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { Database } from "../database.types";
import { CallCapError, NoProviderError } from "../llm";
import { resolveModel } from "../model-settings/settings.server";
import type { Variants } from "../search/reformulation";
import { requireUser } from "../supabase.server";
import { all, allIn } from "../tags/tags.server";
import { featureIndicative, validatedFeatures } from "../validation/features";
import { askPreset, askQuestion } from "./assistant.server";
import {
  ASSISTANT_PHASES,
  type ExchangeStatus,
  MAX_QUESTION_CHARS,
  type StoredContradiction,
  type StoredRemoval,
  type StoredSentence,
} from "./values";

/** The piece kinds a question may be limited to (a drawing has no text to answer from). */
export const ASSISTANT_PIECE_KINDS = [
  "cctp",
  "ccap",
  "dpgf",
  "schedule",
  "equipment_schedule",
  "technical_note",
  "meeting_minutes",
  "change_order",
  "document_list",
  "other",
] as const;

/** How many of one's own exchanges the screen shows, latest first. */
export const SHOWN_EXCHANGES = 20;

export type PresetLine = {
  requirement_id: string;
  version_id: string;
  common: boolean;
  text: string;
  fragment_id: string;
  passage: string;
};
export type PresetGroup = {
  document_id: string;
  phase: string;
  number: string | null;
  revision: string | null;
  date: string | null;
  change_order: boolean;
  lines: PresetLine[];
};
export type Preset = {
  entry_kind: string;
  groups: PresetGroup[];
  withheld: number;
  excluded: { no_kind: number; clause_only: number; out_of_baseline: number };
};
export type Searched = {
  filters: { phase: string[]; piece_kind: string[]; work_package_id: string | null };
  pieces: string[];
  undated_minutes: number;
  /** R117: the variants searched beside the question, when the reformulation was on. */
  variants?: Variants;
};

export type Exchange = {
  id: string;
  kind: "question" | "preset";
  question: string | null;
  entryId: string | null;
  asOf: string;
  askedAt: string;
  status: ExchangeStatus;
  fixed: string[];
  modelCalled: boolean;
  indicative: boolean;
  sentences: StoredSentence[];
  removed: StoredRemoval[];
  contradictions: StoredContradiction[];
  searched: Searched | null;
  preset: Preset | null;
};

export const askSchema = z.object({
  projectId: z.uuid(),
  question: z.string().trim().min(1).max(MAX_QUESTION_CHARS),
  asOf: z.iso.date(),
  phase: z.enum(ASSISTANT_PHASES).nullable(),
  pieceKind: z.enum(ASSISTANT_PIECE_KINDS).nullable(),
  workPackageId: z.uuid().nullable(),
});

/** The screen's data: the caller's access, the register entries it reads, its own exchanges. */
export const assistantScreen = createServerFn({ method: "GET" })
  .validator(z.object({ projectId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase, user } = await requireUser();
    const level = await supabase.rpc("access_level", { p_project_id: data.projectId });
    if (level.error) throw new Error(level.error.message);
    const [workPackages, entries, read, calls] = await Promise.all([
      supabase
        .from("work_package")
        .select("id, code")
        .eq("project_id", data.projectId)
        .order("code"),
      all((from, to) =>
        supabase
          .from("register_entry")
          .select("id, code, title, kind, work_package_id")
          .eq("project_id", data.projectId)
          .order("code")
          .range(from, to),
      ),
      readExchanges(supabase, data.projectId, user.id),
      supabase
        .from("assistant_exchange")
        .select("id", { count: "exact", head: true })
        .eq("project_id", data.projectId)
        .eq("asked_by", user.id)
        .eq("model_called", true),
    ]);
    for (const r of [workPackages, calls]) if (r.error) throw new Error(r.error.message);
    return {
      level: level.data as "full" | "limited" | "external" | null,
      workPackages: workPackages.data ?? [],
      entries,
      exchanges: read.exchanges,
      modelCalls: calls.count ?? 0,
      fileOfFragment: read.fileOfFragment,
      fileOfDocument: read.fileOfDocument,
    };
  });

export type AskError = "noProvider" | "callCap" | "forbidden";

export const askFn = createServerFn({ method: "POST" })
  .validator(askSchema)
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    try {
      const id = await askQuestion(supabase, () => resolveModel("assistant"), {
        reformulate: () => resolveModel("reformulation"),
        projectId: data.projectId,
        question: data.question,
        asOf: data.asOf,
        filters: {
          ...(data.phase ? { phase: [data.phase] } : {}),
          ...(data.pieceKind ? { pieceKind: [data.pieceKind] } : {}),
          ...(data.workPackageId ? { workPackageId: data.workPackageId } : {}),
        },
      });
      return { ok: true as const, id };
    } catch (error) {
      if (error instanceof NoProviderError)
        return { ok: false as const, error: "noProvider" as AskError };
      if (error instanceof CallCapError)
        return { ok: false as const, error: "callCap" as AskError, usage: error.usage };
      if ((error as { code?: string }).code === "42501")
        return { ok: false as const, error: "forbidden" as AskError };
      throw error;
    }
  });

export const presetFn = createServerFn({ method: "POST" })
  .validator(z.object({ entryId: z.uuid(), asOf: z.iso.date() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    try {
      return { ok: true as const, id: await askPreset(supabase, data.entryId, data.asOf) };
    } catch (error) {
      if ((error as { code?: string }).code === "42501")
        return { ok: false as const, error: "forbidden" as AskError };
      throw error;
    }
  });

/**
 * A person's own exchanges in a project, newest first, as the assistant screen shows them (R43),
 * or the one named by `id`: a passage whose fragment the person no longer reads is withheld.
 * Shared by the screen and the API (R121).
 */
export async function readExchanges(
  supabase: SupabaseClient<Database>,
  projectId: string,
  userId: string,
  id?: string,
) {
  let query = supabase
    .from("assistant_exchange")
    .select(
      "id, kind, question, register_entry_id, as_of, asked_at, status, fixed, model_called, prompt_version, sentences, removed, contradictions, searched, preset",
    )
    .eq("project_id", projectId)
    .eq("asked_by", userId);
  if (id) query = query.eq("id", id);
  const [rows, validated] = await Promise.all([
    query.order("seq", { ascending: false }).limit(SHOWN_EXCHANGES),
    validatedFeatures(supabase),
  ]);
  if (rows.error) throw new Error(rows.error.message);
  const exchanges: Exchange[] = (rows.data ?? []).map((r) => ({
    id: r.id,
    kind: r.kind as Exchange["kind"],
    question: r.question,
    entryId: r.register_entry_id,
    asOf: r.as_of,
    askedAt: r.asked_at,
    status: r.status as ExchangeStatus,
    fixed: r.fixed,
    modelCalled: r.model_called,
    // A model's answer is indicative until its feature version is validated; the preset list is
    // computed, not proposed, but its version is reported all the same.
    indicative: featureIndicative(
      validated,
      r.kind === "preset" ? "assistant_preset" : "assistant",
      r.prompt_version,
    ),
    sentences: r.sentences as StoredSentence[],
    removed: r.removed as StoredRemoval[],
    contradictions: r.contradictions as StoredContradiction[],
    searched: r.searched as Searched | null,
    preset: r.preset as Preset | null,
  }));
  // The file name beside each citation: the documents the caller reads.
  const documentIds = new Set<string>();
  const fragmentIds = new Set<string>();
  for (const e of exchanges) {
    for (const s of e.sentences) for (const c of s.citations) fragmentIds.add(c.fragment_id);
    for (const g of e.preset?.groups ?? []) {
      documentIds.add(g.document_id);
      for (const l of g.lines) fragmentIds.add(l.fragment_id);
    }
  }
  const fragments = await allIn([...fragmentIds], (chunk, from, to) =>
    supabase.from("fragment").select("id, document_id").in("id", chunk).range(from, to),
  );
  for (const f of fragments) documentIds.add(f.document_id);
  const documents = await allIn([...documentIds], (chunk, from, to) =>
    supabase.from("document").select("id, file_name").in("id", chunk).range(from, to),
  );
  const fileOf = new Map(documents.map((d) => [d.id, d.file_name]));
  // A passage stored when the caller read its fragment is not shown once they no longer do
  // (rights withdrawn since): its citation stays, its text is withheld (R43 review, S7).
  const readable = new Set(fragments.map((f) => f.id));
  const mask = <C extends { fragment_id: string; passage: string }>(c: C): C =>
    readable.has(c.fragment_id) ? c : { ...c, passage: "" };
  for (const e of exchanges) {
    e.sentences = e.sentences.map((x) => ({ ...x, text: "", citations: x.citations.map(mask) }));
    if (e.preset)
      e.preset = {
        ...e.preset,
        groups: e.preset.groups.map((g) => ({ ...g, lines: g.lines.map(mask) })),
      };
  }
  return {
    exchanges,
    fileOfFragment: Object.fromEntries(
      fragments.map((f) => [f.id, fileOf.get(f.document_id) ?? null]),
    ),
    fileOfDocument: Object.fromEntries(fileOf),
  };
}
