// R43 screen: ask a question, ask the preset question on a register entry, read one's own
// exchanges back. Every read and write goes through the caller's client, under row-level security.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { CallCapError, type CallCapUsage, NoProviderError } from "../llm";
import { resolveModel } from "../model-settings/settings.server";
import type { Variants } from "../search/reformulation";
import { requireUser } from "../supabase.server";
import { all } from "../tags/tags.server";
import { featureIndicative, validatedFeatures } from "../validation/features";
import { askPreset, askQuestion } from "./assistant.server";
import { readExchanges } from "./exchanges.server";
import { readMemory } from "./memory.server";
import {
  ASSISTANT_PHASES,
  ASSISTANT_VERSION,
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
  /** How many passages the search found and sent, none when nothing held a word of the question. */
  passagesSent: number;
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
    // R140: what people validated, beside the free questions of an internal account.
    const memory =
      level.data === "full" || level.data === "limited"
        ? await readMemory(
            supabase,
            data.projectId,
            read.exchanges.filter((e) => e.kind === "question").map((e) => e.id),
          )
        : {};
    return {
      level: level.data as "full" | "limited" | "external" | null,
      workPackages: workPackages.data ?? [],
      entries,
      exchanges: read.exchanges,
      modelCalls: calls.count ?? 0,
      fileOfFragment: read.fileOfFragment,
      fileOfDocument: read.fileOfDocument,
      memory,
    };
  });

export type AskError = "noProvider" | "callCap" | "forbidden";

type AskData = z.infer<typeof askSchema>;

const questionOf = (data: AskData) => ({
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

/** The refusals a question gets before any answer; anything else is thrown. */
function askRefusal(error: unknown) {
  if (error instanceof NoProviderError)
    return { ok: false as const, error: "noProvider" as AskError };
  if (error instanceof CallCapError)
    return { ok: false as const, error: "callCap" as AskError, usage: error.usage };
  if ((error as { code?: string }).code === "42501")
    return { ok: false as const, error: "forbidden" as AskError };
  return null;
}

export const askFn = createServerFn({ method: "POST" })
  .validator(askSchema)
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    try {
      const id = await askQuestion(supabase, () => resolveModel("assistant"), questionOf(data));
      return { ok: true as const, id };
    } catch (error) {
      const refusal = askRefusal(error);
      if (refusal) return refusal;
      throw error;
    }
  });

/**
 * What the streamed question sends, in order: each sentence once it is whole and checked, then
 * the stored exchange's id, or the refusal. A sentence shown early is provisional: the screen
 * replaces them all with the stored exchange, which alone is kept.
 */
export type AskEvent =
  | { kind: "start"; indicative: boolean }
  | { kind: "sentence"; sentence: StoredSentence }
  | { kind: "done"; id: string }
  | { kind: "refused"; error: AskError; usage?: CallCapUsage | null }
  | { kind: "failed" };

/** The same question as `askFn`, its answer streamed sentence by sentence. */
export const askStreamFn = createServerFn({ method: "POST" })
  .validator(askSchema)
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    // Once the reader leaves, nothing more is sent; the question still runs to its end and its
    // exchange is stored, as with `askFn`.
    let open = true;
    const send = (event: AskEvent, controller: ReadableStreamDefaultController<AskEvent>) => {
      if (!open) return;
      try {
        controller.enqueue(event);
      } catch {
        open = false;
      }
    };
    return new ReadableStream<AskEvent>({
      cancel() {
        open = false;
      },
      async start(controller) {
        try {
          // The label every sentence of a model's answer carries until its version is validated.
          const validated = await validatedFeatures(supabase);
          send(
            {
              kind: "start",
              indicative: featureIndicative(validated, "assistant", ASSISTANT_VERSION),
            },
            controller,
          );
          const id = await askQuestion(
            supabase,
            () => resolveModel("assistant"),
            questionOf(data),
            (sentence) => send({ kind: "sentence", sentence }, controller),
          );
          send({ kind: "done", id }, controller);
        } catch (error) {
          const refusal = askRefusal(error);
          if (refusal)
            send(
              {
                kind: "refused",
                error: refusal.error,
                usage: "usage" in refusal ? refusal.usage : null,
              },
              controller,
            );
          else {
            // Name and code only: a message can quote the model's text.
            const e = error as { name?: unknown; code?: unknown };
            console.error("assistant question failed", String(e?.name), String(e?.code ?? ""));
            send({ kind: "failed" }, controller);
          }
        }
        if (open) {
          open = false;
          try {
            controller.close();
          } catch {}
        }
      },
    });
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
