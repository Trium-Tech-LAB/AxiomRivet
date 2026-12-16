// R141: the model proposes site decisions from the fragments of dated minutes not yet examined,
// at most a bounded run per click. Each item is guarded here and again by the database: the
// passage is an exact substring of its fragment, the work package one the passage itself names,
// the text free of verdict words. The model never validates (invariant 3).
import type { SupabaseClient } from "@supabase/supabase-js";
import { findBannedWords } from "@/i18n/banned-words";
import { locatePassage } from "../assessment/verify";
import type { Database } from "../database.types";
import { mentionedPackages } from "../interfaces/mention";
import { packagesOf } from "../interfaces/propose.server";
import {
  type InterfacePackage,
  LlmError,
  type SiteDecisionModel,
  type SiteDecisionsAnswer,
  type TokenUsage,
} from "../llm";
import { all } from "../tags/tags.server";
import {
  buildSiteDecisionPrompt,
  MAX_FRAGMENT_CHARS,
  SITE_DECISION_PROMPT_VERSION,
} from "./prompt";

type Client = SupabaseClient<Database>;

/** Fragments sent to the model per request, so that one click never runs unbounded calls. */
export const MAX_FRAGMENTS_PER_RUN = 20;

const WRITER_ROLES: string[] = ["change_manager", "approver"];

export type SiteDecisionRefusal = "citation" | "wording" | "scope" | "model_error";

export type SiteDecisionRun = {
  proposed: number;
  examined: number;
  refused: { fragmentId: string; reason: SiteDecisionRefusal }[];
  remaining: number;
  /** Fragments longer than the model is sent: marked, counted, never read. */
  tooLong: number;
  /** Fragments naming a package outside a limited writer's scope, left to a full-access writer. */
  outOfScope: number;
  calls: number;
  usage: TokenUsage;
};

export type Guarded = {
  kind: "decision" | "action";
  text: string;
  passage: string;
  workPackageId: string | null;
};

/**
 * What one item of a model answer may become. The passage must be an exact substring of the
 * fragment; the text, the tool's own words on the screen, must hold no verdict word; a work
 * package is kept only when the passage itself names it, otherwise dropped (never a refusal).
 */
export function guardSiteDecision(
  fragmentText: string,
  packages: (InterfacePackage & { id: string })[],
  item: SiteDecisionsAnswer["items"][number],
): { ok: true; value: Guarded } | { ok: false; reason: "citation" | "wording" } {
  const passage = locatePassage(fragmentText, item.passage);
  if (!passage?.trim() || passage.trim().length < 10) return { ok: false, reason: "citation" };
  const text = item.text.replace(/\s+/g, " ").trim();
  if (!text || text.length > 1000 || findBannedWords(text).length > 0)
    return { ok: false, reason: "wording" };
  const named = new Set(mentionedPackages(passage, packages));
  const pkg =
    item.work_package_index === null
      ? undefined
      : packages.find((p) => p.index === item.work_package_index && named.has(p.index));
  return { ok: true, value: { kind: item.kind, text, passage, workPackageId: pkg?.id ?? null } };
}

/** The fragments of dated minutes of the project, with their meeting, in document order. */
async function minutesFragments(supabase: Client, projectId: string) {
  const rows = await all((from, to) =>
    supabase
      .from("live_fragment")
      .select("id, text, document_id, document!inner(type, meeting_on, meeting_number)")
      .eq("project_id", projectId)
      .eq("phase", "site_meeting")
      .eq("document.type", "site_minutes")
      .not("document.meeting_on", "is", null)
      .order("document_id")
      .order("ordinal")
      .order("part")
      .range(from, to),
  );
  return rows.flatMap((f) =>
    f.id && f.text && f.document_id && f.document?.meeting_on
      ? [
          {
            id: f.id,
            text: f.text,
            documentId: f.document_id,
            meetingOn: f.document.meeting_on,
            meetingNumber: f.document.meeting_number,
          },
        ]
      : [],
  );
}

/** Fragments of dated minutes examined for the current prompt version, with their outcome. */
async function scans(supabase: Client, projectId: string) {
  return all((from, to) =>
    supabase
      .from("site_decision_scan")
      .select("fragment_id, outcome")
      .eq("project_id", projectId)
      .eq("prompt_version", SITE_DECISION_PROMPT_VERSION)
      .order("id")
      .range(from, to),
  );
}

async function examined(supabase: Client, projectId: string) {
  return new Set((await scans(supabase, projectId)).map((r) => r.fragment_id));
}

/**
 * How many fragments of dated minutes are left to examine, how many were marked but never read
 * (too long to send, or the model's answer failed), and how many minutes are undated.
 */
export async function proposalBacklog(supabase: Client, projectId: string) {
  const [fragments, scanned, undated] = await Promise.all([
    minutesFragments(supabase, projectId),
    scans(supabase, projectId),
    supabase
      .from("document")
      .select("id", { count: "exact", head: true })
      .eq("project_id", projectId)
      .eq("type", "site_minutes")
      .is("meeting_on", null),
  ]);
  if (undated.error) throw new Error(undated.error.message);
  const done = new Set(scanned.map((r) => r.fragment_id));
  return {
    remaining: fragments.filter((f) => !done.has(f.id)).length,
    tooLong: scanned.filter((r) => r.outcome === "too_long").length,
    modelErrors: scanned.filter((r) => r.outcome === "model_error").length,
    undatedMinutes: undated.count ?? 0,
  };
}

const mark = async (
  supabase: Client,
  fragmentId: string,
  model: string,
  outcome: "no_item" | "proposed" | "refused" | "model_error" | "too_long",
) => {
  const { error } = await supabase.rpc("mark_site_decision_examined", {
    p_fragment_id: fragmentId,
    p_model: model,
    p_prompt_version: SITE_DECISION_PROMPT_VERSION,
    p_outcome: outcome,
  });
  if (error) throw new Error(error.message);
};

/** Proposes site decisions from the fragments of dated minutes not yet examined. */
export async function proposeSiteDecisions(
  supabase: Client,
  model: SiteDecisionModel,
  projectId: string,
): Promise<SiteDecisionRun> {
  const roles = await supabase.rpc("my_roles", { p_project_id: projectId });
  if (roles.error) throw new Error(roles.error.message);
  if (!roles.data.some((r) => WRITER_ROLES.includes(r)))
    throw new Error("only a change manager or an approver proposes site decisions");
  const [packages, fragments, done] = await Promise.all([
    packagesOf(supabase, projectId),
    minutesFragments(supabase, projectId),
    examined(supabase, projectId),
  ]);
  // A writer limited to some packages leaves to a full-access writer the passages that name a
  // package outside its scope: the database would refuse their items, the run would never advance.
  const level = await supabase.rpc("access_level", { p_project_id: projectId });
  if (level.error) throw new Error(level.error.message);
  let outOfScope = 0;
  let readable = fragments;
  if (level.data !== "full") {
    const mine = await supabase.rpc("my_work_packages", { p_project_id: projectId });
    if (mine.error) throw new Error(mine.error.message);
    const scope = new Set(mine.data ?? []);
    readable = fragments.filter((f) => {
      const outside = mentionedPackages(f.text, packages).some(
        (index) => !scope.has(packages[index]?.id ?? ""),
      );
      if (outside && !done.has(f.id)) outOfScope++;
      return !outside;
    });
  }
  const todo = readable.filter((f) => !done.has(f.id));
  const batch = todo.slice(0, MAX_FRAGMENTS_PER_RUN);
  const run: SiteDecisionRun = {
    proposed: 0,
    examined: 0,
    refused: [],
    remaining: todo.length - batch.length,
    outOfScope,
    tooLong: 0,
    calls: 0,
    usage: { inputTokens: 0, outputTokens: 0 },
  };
  const listed: InterfacePackage[] = packages.map(({ index, code, name, trade }) => ({
    index,
    code,
    name,
    trade,
  }));
  for (const fragment of batch) {
    if (fragment.text.length > MAX_FRAGMENT_CHARS) {
      run.tooLong++;
      await mark(supabase, fragment.id, model.model, "too_long");
      continue;
    }
    let answer: SiteDecisionsAnswer;
    try {
      run.calls++;
      answer = await model.proposeSiteDecisions(
        buildSiteDecisionPrompt(fragment, listed),
        {
          id: fragment.id,
          text: fragment.text,
          article: null,
          sectionPath: [],
          page: null,
          pieceKind: "meeting_minutes",
        },
        listed,
      );
    } catch (error) {
      if (!(error instanceof LlmError)) throw error;
      run.refused.push({ fragmentId: fragment.id, reason: "model_error" });
      // Marked, so that an answer that always fails does not hold the head of every run.
      await mark(supabase, fragment.id, model.model, "model_error");
      continue;
    }
    run.usage.inputTokens += answer.usage?.inputTokens ?? 0;
    run.usage.outputTokens += answer.usage?.outputTokens ?? 0;
    run.examined++;
    let proposed = 0;
    let refusal: SiteDecisionRefusal | null = null;
    for (const item of answer.items) {
      const guarded = guardSiteDecision(fragment.text, packages, item);
      if (!guarded.ok) {
        refusal ??= guarded.reason;
        continue;
      }
      const g = guarded.value;
      const { error } = await supabase.rpc("propose_site_decision", {
        p_fragment_id: fragment.id,
        p_kind: g.kind,
        p_text: g.text,
        p_passage: g.passage,
        p_model: model.model,
        p_prompt_version: SITE_DECISION_PROMPT_VERSION,
        ...(g.workPackageId ? { p_work_package_id: g.workPackageId } : {}),
      });
      if (!error) {
        proposed++;
        continue;
      }
      // A citation or a package the database refuses is a refused proposal; anything else stops.
      if (error.code === "23514") refusal ??= "citation";
      else if (error.code === "42501") refusal ??= "scope";
      else throw new Error(error.message);
    }
    if (refusal) run.refused.push({ fragmentId: fragment.id, reason: refusal });
    run.proposed += proposed;
    if (refusal === "scope" && proposed === 0) continue;
    await mark(
      supabase,
      fragment.id,
      model.model,
      proposed > 0 ? "proposed" : refusal ? "refused" : "no_item",
    );
  }
  return run;
}
