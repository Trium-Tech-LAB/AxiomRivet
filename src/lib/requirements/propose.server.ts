import type { SupabaseClient } from "@supabase/supabase-js";
import { findBannedWords } from "@/i18n/banned-words";
import { locatePassage } from "../assessment/verify";
import { REQUIREMENT_PHASES } from "../contract/kinds";
import type { Database } from "../database.types";
import { LlmError, type RequirementAnswer, type RequirementModel, type TokenUsage } from "../llm";
import { isStandardKind } from "../reference/kinds";
import { mayReachModel } from "../reference/passages";
import { readReferenceSettings } from "../reference/settings.server";
import { buildRequirementPrompt, REQUIREMENT_PROMPT_VERSION } from "./prompt";
import { foldUnit, THRESHOLD_PATTERN, UNIT_KINDS } from "./values";

type Client = SupabaseClient<Database>;

/** Fragments sent to the model per request, so that one click never runs unbounded calls. */
export const MAX_FRAGMENTS_PER_RUN = 20;

export type RefusalReason = "citation" | "model_error";

export type ProposalRun = {
  proposed: number;
  examined: number;
  refused: { fragmentId: string; reason: RefusalReason }[];
  remaining: number;
  calls: number;
  usage: TokenUsage;
};

type Fragment = {
  id: string;
  text: string;
  article: string | null;
  section_path: string[];
  document: { piece_kind: string | null };
};

/**
 * The threshold and its unit as written, on number boundaries, in the passage. Both sides are
 * NFKC-folded for the match only, so a threshold grouped with a no-break space matches.
 */
export function thresholdWritten(passage: string, threshold: string, unit: string): boolean {
  const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
  const folded = passage.normalize("NFKC").toLowerCase();
  return new RegExp(
    // Not the tail of a grouped number ("1 500"), nor a unit that goes on ("m" of "m/s").
    `(?<![\\d.,]|\\d[\\s\\u00a0\\u202f])${escapeRegExp(threshold.normalize("NFKC"))}\\s*${escapeRegExp(foldUnit(unit))}(?![\\p{L}\\p{N}/])`,
    "u",
  ).test(folded);
}

/** What a model answer may become: an exact citation, no banned word, a coherent quantity. */
export function guardProposal(
  fragmentText: string,
  answer: RequirementAnswer,
):
  | { ok: true; text: string; passage: string; quantity: RequirementAnswer["quantity"] }
  | { ok: false; reason: RefusalReason } {
  const passage = locatePassage(fragmentText, answer.passage);
  if (!passage?.trim()) return { ok: false, reason: "citation" };
  // A restatement with a banned verdict word is replaced by the quoted passage, which is exempt
  // (invariant 1): "conforme" is routine in a specification.
  const restated = answer.text.trim();
  const text = restated && findBannedWords(restated).length === 0 ? restated : passage;
  const q = answer.quantity;
  // A quantity is kept only when its threshold and unit are written together in the passage and
  // the unit has the dimension of its kind; otherwise the human sees an unquantified proposal.
  const quantity =
    q &&
    THRESHOLD_PATTERN.test(q.threshold) &&
    UNIT_KINDS[foldUnit(q.unit)] === q.kind &&
    thresholdWritten(passage, q.threshold, q.unit)
      ? q
      : null;
  return { ok: true, text, passage, quantity };
}

/** Proposes requirements for fragments of the project not yet examined, at most a bounded run. */
const PROPOSER_ROLES: string[] = ["change_manager", "approver", "compliance_officer"];

export async function proposeRequirements(
  supabase: Client,
  model: RequirementModel,
  projectId: string,
): Promise<ProposalRun> {
  // The model is called only for a role that may record a proposal (propose_requirement); the
  // fragments read below are already limited to the caller's work packages.
  const roles = await supabase.rpc("my_roles", { p_project_id: projectId });
  if (roles.error) throw new Error(roles.error.message);
  if (!roles.data.some((r) => PROPOSER_ROLES.includes(r)))
    throw new Error("only a change manager, an approver or a compliance officer proposes");
  const [settings, fragments, scanned, existing] = await Promise.all([
    readReferenceSettings(supabase),
    supabase
      .from("fragment")
      .select("id, text, article, section_path, document_id, ordinal, document(piece_kind)")
      .eq("project_id", projectId)
      .in("phase", REQUIREMENT_PHASES)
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
  // Regulations like contract pieces; a standard only while the model switch is on (R17).
  const todo = (fragments.data ?? []).filter(
    (f) => !done.has(f.id) && mayReachModel(f.document.piece_kind, settings),
  );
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
    // A standard's passage: the switch is read again right before its call (R17).
    const callSettings = isStandardKind(fragment.document.piece_kind)
      ? await readReferenceSettings(supabase)
      : settings;
    if (!mayReachModel(fragment.document.piece_kind, callSettings)) continue;
    let answer: RequirementAnswer;
    try {
      run.calls++;
      answer = await model.proposeRequirement(
        buildRequirementPrompt(
          {
            text: fragment.text,
            article: fragment.article,
            sectionPath: fragment.section_path,
            pieceKind: fragment.document.piece_kind,
          },
          callSettings,
        ),
        {
          id: fragment.id,
          text: fragment.text,
          article: fragment.article,
          sectionPath: fragment.section_path,
          page: null,
          pieceKind: fragment.document.piece_kind,
        },
      );
    } catch (error) {
      if (!(error instanceof LlmError)) throw error;
      run.refused.push({ fragmentId: fragment.id, reason: "model_error" });
      continue;
    }
    run.usage.inputTokens += answer.usage?.inputTokens ?? 0;
    run.usage.outputTokens += answer.usage?.outputTokens ?? 0;
    run.examined++;
    const guarded = answer.is_requirement ? guardProposal(fragment.text, answer) : null;
    let outcome: "no_requirement" | "proposed" | "citation" = "no_requirement";
    if (guarded && !guarded.ok) outcome = "citation";
    if (guarded?.ok) {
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
      // A citation the database refuses (too short, not exact) is a refused proposal.
      if (error && error.code !== "23514") throw new Error(error.message);
      outcome = error ? "citation" : "proposed";
    }
    if (outcome === "citation") run.refused.push({ fragmentId: fragment.id, reason: "citation" });
    if (outcome === "proposed") run.proposed++;
    const examined = await supabase.rpc("mark_fragment_examined", {
      p_fragment_id: fragment.id,
      p_model: model.model,
      p_prompt_version: REQUIREMENT_PROMPT_VERSION,
      p_outcome: outcome,
    });
    if (examined.error) throw new Error(examined.error.message);
  }
  return run;
}
