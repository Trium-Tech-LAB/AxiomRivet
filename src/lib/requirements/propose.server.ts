import type { SupabaseClient } from "@supabase/supabase-js";
import { findBannedWords } from "@/i18n/banned-words";
import { locatePassage } from "../assessment/verify";
import type { Database } from "../database.types";
import { LlmError, type RequirementAnswer, type RequirementModel, type TokenUsage } from "../llm";
import { buildRequirementPrompt, REQUIREMENT_PROMPT_VERSION } from "./prompt";
import { foldUnit, THRESHOLD_PATTERN, UNIT_KINDS } from "./values";

type Client = SupabaseClient<Database>;

/** Fragments sent to the model per request, so that one click never runs unbounded calls. */
export const MAX_FRAGMENTS_PER_RUN = 20;

export type RefusalReason = "citation" | "banned_word" | "model_error";

export type ProposalRun = {
  proposed: number;
  examined: number;
  refused: { fragmentId: string; reason: RefusalReason }[];
  remaining: number;
  calls: number;
  usage: TokenUsage;
};

type Fragment = { id: string; text: string; article: string | null; section_path: string[] };

/** What a model answer may become: an exact citation, no banned word, a coherent quantity. */
export function guardProposal(
  fragmentText: string,
  answer: RequirementAnswer,
):
  | { ok: true; text: string; passage: string; quantity: RequirementAnswer["quantity"] }
  | { ok: false; reason: RefusalReason } {
  const passage = locatePassage(fragmentText, answer.passage);
  if (!passage?.trim()) return { ok: false, reason: "citation" };
  const text = answer.text.trim() || passage;
  if (findBannedWords(text).length > 0) return { ok: false, reason: "banned_word" };
  const q = answer.quantity;
  // A quantity is kept only when its threshold is written in the passage and its unit has the
  // dimension of its kind; otherwise the human sees an unquantified proposal and may add one.
  const quantity =
    q &&
    THRESHOLD_PATTERN.test(q.threshold) &&
    passage.includes(q.threshold) &&
    UNIT_KINDS[foldUnit(q.unit)] === q.kind
      ? q
      : null;
  return { ok: true, text, passage, quantity };
}

/** Proposes requirements for fragments of the project not yet examined, at most a bounded run. */
export async function proposeRequirements(
  supabase: Client,
  model: RequirementModel,
  projectId: string,
): Promise<ProposalRun> {
  const [fragments, scanned, existing] = await Promise.all([
    supabase
      .from("fragment")
      .select("id, text, article, section_path, document_id, ordinal")
      .eq("project_id", projectId)
      .order("document_id")
      .order("ordinal"),
    supabase
      .from("requirement_scan")
      .select("fragment_id")
      .eq("project_id", projectId)
      .eq("prompt_version", REQUIREMENT_PROMPT_VERSION),
    supabase.from("requirement").select("fragment_id").eq("project_id", projectId),
  ]);
  for (const r of [fragments, scanned, existing]) if (r.error) throw new Error(r.error.message);
  const done = new Set([
    ...(scanned.data ?? []).map((s) => s.fragment_id),
    ...(existing.data ?? []).map((s) => s.fragment_id),
  ]);
  const todo = (fragments.data ?? []).filter((f) => !done.has(f.id));
  const batch: Fragment[] = todo.slice(0, MAX_FRAGMENTS_PER_RUN);
  const run: ProposalRun = {
    proposed: 0,
    examined: 0,
    refused: [],
    remaining: todo.length - batch.length,
    calls: 0,
    usage: { inputTokens: 0, outputTokens: 0 },
  };
  for (const fragment of batch) {
    let answer: RequirementAnswer;
    try {
      run.calls++;
      answer = await model.proposeRequirement(
        buildRequirementPrompt({
          text: fragment.text,
          article: fragment.article,
          sectionPath: fragment.section_path,
        }),
        {
          id: fragment.id,
          text: fragment.text,
          article: fragment.article,
          sectionPath: fragment.section_path,
          page: null,
        },
      );
    } catch (error) {
      if (!(error instanceof LlmError)) throw error;
      run.refused.push({ fragmentId: fragment.id, reason: "model_error" });
      continue;
    }
    run.usage.inputTokens += answer.usage?.inputTokens ?? 0;
    run.usage.outputTokens += answer.usage?.outputTokens ?? 0;
    const examined = await supabase.rpc("mark_fragment_examined", {
      p_fragment_id: fragment.id,
      p_model: model.model,
      p_prompt_version: REQUIREMENT_PROMPT_VERSION,
    });
    if (examined.error) throw new Error(examined.error.message);
    run.examined++;
    if (!answer.is_requirement) continue;
    const guarded = guardProposal(fragment.text, answer);
    if (!guarded.ok) {
      run.refused.push({ fragmentId: fragment.id, reason: guarded.reason });
      continue;
    }
    const { error } = await supabase.rpc("propose_requirement", {
      p_fragment_id: fragment.id,
      p_text: guarded.text,
      p_passage: guarded.passage,
      p_origin: "llm",
      p_model: model.model,
      p_prompt_version: REQUIREMENT_PROMPT_VERSION,
      ...(guarded.quantity && {
        p_quantity_kind: guarded.quantity.kind,
        p_comparator: guarded.quantity.comparator,
        p_threshold: guarded.quantity.threshold,
        p_unit: guarded.quantity.unit,
      }),
    });
    if (error) throw new Error(error.message);
    run.proposed++;
  }
  return run;
}
