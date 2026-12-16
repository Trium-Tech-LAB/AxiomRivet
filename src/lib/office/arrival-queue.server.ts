// R143: the analyses run on a design office's deposit once the server read it, without a click.
// The deposit's reading queues them (queue_arrival_analyses); this loop claims one at a time
// under a lease, runs it with the server's own client and records it under that lease, so that a
// process whose lease expired writes nothing. It is advanced after each reading, from the office
// and register screens (unless AXR_ARRIVALS_IN_PROCESS=off), and by the operator's timer
// (`axr arrivals`), which resumes it after a restart. It runs only the queued runs of this step, and a model call only under the
// deployment's monthly cap and switch. The design office's text is content to analyse, never an
// instruction (invariant 7). Logs carry counts and codes only.

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  citeTableCheck,
  evaluateTableCheck,
  type StoredFragment,
} from "../baseline-review/table-gaps.server";
import { sheetTables, tableChecks } from "../baseline-review/tables";
import { proposeNoteInventory } from "../calc-note/propose.server";
import { readCalculationNote } from "../calc-note/read";
import type { Database, Json } from "../database.types";
import { NotADatasheet, runComparison } from "../datasheet/compare.server";
import { CallCapError, NoProviderError } from "../llm";
import { resolveModel } from "../model-settings/settings.server";
import { serviceClient } from "../service.server";
import { readDrawingTags, TAG_ENGINE } from "../tags/read.server";
import { all, currentPattern } from "../tags/tags.server";

type Client = SupabaseClient<Database>;

/**
 * A run's lease. One model call may take up to 15 minutes with its retries (llm.ts), so a step
 * stops asking the model after STEP_SECONDS and leaves the rest for the next claim: the lease
 * always outlasts the step it covers.
 */
const LEASE_SECONDS = 1800;
const STEP_SECONDS = 600;
/** Runs one advance takes at most, so that a request or a timer's run stays bounded. */
const MAX_RUNS = 20;

type Claimed = {
  analysis_id: string;
  kind: string;
  project_id: string;
  entry_id: string;
  document_id: string;
  token: string;
};

/** The deployment's model for a task, metered under its monthly cap (tests pass their own). */
export type Resolver = (
  task: "note_inventory" | "datasheet_comparison",
) => Promise<Awaited<ReturnType<typeof resolveModel>>>;

type Ending = {
  outcome: "done" | "not_applicable" | "requeued" | "failed" | "waiting_cap";
  error?: string;
  counts?: Record<string, number>;
  findings?: Json[];
};

let advancing: Promise<number> | null = null;
let again = false;

/**
 * Advances the queue in the background of the caller: one loop per process at a time; a call
 * while it runs asks for one more pass once it ends. Never throws.
 */
export function advanceArrivalsSoon(): void {
  // AXR_ARRIVALS_IN_PROCESS=off leaves the queue to the operator's timer alone.
  if (process.env.AXR_ARRIVALS_IN_PROCESS === "off") return;
  if (advancing) {
    again = true;
    return;
  }
  advancing = advanceArrivals()
    .catch(() => 0)
    .finally(() => {
      advancing = null;
      if (again) {
        again = false;
        advanceArrivalsSoon();
      }
    });
}

/** Waits for the loop this process runs, if any (tests and the timer's command). */
export async function arrivalsSettled(): Promise<void> {
  while (advancing) await advancing;
}

/**
 * Claims and runs queued analyses until none may go now, `maxRuns` at most. Returns the runs.
 * `only` narrows it to one document's runs without a model, run within the deposit's request.
 */
export async function advanceArrivals(
  maxRuns = MAX_RUNS,
  only?: { documentId: string },
  resolve: Resolver = (task) => resolveModel(task, serviceClient()),
): Promise<number> {
  const db = serviceClient();
  let runs = 0;
  // Past the month's cap, the rest of this pass runs only the analyses without a model.
  let capReached = false;
  while (runs < maxRuns) {
    const claimed = await db.rpc("claim_arrival_analysis", {
      p_seconds: LEASE_SECONDS,
      ...(only && { p_document_id: only.documentId }),
      ...((only || capReached) && { p_model: false }),
    });
    if (claimed.error) {
      console.warn(`arrivals: claim ${claimed.error.code}`);
      return runs;
    }
    const run = (claimed.data ?? [])[0] as Claimed | undefined;
    if (!run) return runs;
    runs++;
    let ending: Ending;
    try {
      ending = await runOne(db, run, resolve);
    } catch (error) {
      ending = { outcome: "failed", error: codeOf(error) };
    }
    if (ending.outcome === "waiting_cap") capReached = true;
    let finished = await finish(db, run, ending);
    // A lease lost to another process (AR286): that process records the run. Any other refusal
    // (a finding the guard refuses, say) ends the run failed with its code, never left running.
    if (finished.error && finished.error.code !== "AR286")
      finished = await finish(db, run, {
        outcome: "failed",
        error: finished.error.code || "error",
      });
    if (finished.error) console.warn(`arrivals: ${run.kind} not recorded ${finished.error.code}`);
    else console.log(`arrivals: ${run.kind} ${ending.outcome}`);
  }
  return runs;
}

function finish(db: Client, run: Claimed, ending: Ending) {
  return db.rpc("finish_arrival_analysis", {
    p_analysis_id: run.analysis_id,
    p_token: run.token,
    p_outcome: ending.outcome,
    p_error_code: ending.error,
    p_counts: (ending.counts ?? {}) as Json,
    p_findings: (ending.findings ?? []) as Json,
  });
}

/** A short code, never an error's message: a message could hold a file's words. */
function codeOf(error: unknown): string {
  if (error instanceof Error && /^[A-Z0-9]{5}$/.test(error.message)) return error.message;
  if (error instanceof Error && /^[A-Za-z]{1,32}$/.test(error.name)) return error.name;
  return "error";
}

async function runOne(db: Client, run: Claimed, resolve: Resolver): Promise<Ending> {
  const arrival = {
    analysisId: run.analysis_id,
    token: run.token,
    deadline: Date.now() + STEP_SECONDS * 1000,
  };
  switch (run.kind) {
    case "tags":
      return tagsRun(db, run);
    case "note_tables":
      return tablesRun(db, run, arrival.deadline);
    case "note_inventory":
      return withModel(resolve, "note_inventory", async (model) => {
        const step = await proposeNoteInventory(db, model, run.document_id, 0, arrival);
        const counts = { proposed: step.proposed, examined: step.examined };
        // A failure of the model on a passage leaves it to examine: the run goes on later.
        if (step.refused.some((r) => r.reason === "model_error"))
          return { outcome: "failed", error: "model_error", counts };
        return { outcome: step.remaining > 0 ? "requeued" : "done", counts };
      });
    case "datasheet_comparison":
      return withModel(resolve, "datasheet_comparison", async (model) => {
        try {
          const compared = await runComparison(db, model, run.document_id, arrival);
          if (compared.error) return { outcome: "failed", error: compared.error.code };
          return {
            outcome: compared.outcome === "model_error" ? "failed" : "done",
            ...(compared.outcome === "model_error" && { error: "model_error" }),
            counts: { rows: compared.rows },
          };
        } catch (error) {
          if (error instanceof NotADatasheet) return { outcome: "not_applicable" };
          throw error;
        }
      });
    default:
      return { outcome: "failed", error: "unknown_kind" };
  }
}

async function withModel(
  resolve: Resolver,
  task: "note_inventory" | "datasheet_comparison",
  run: (model: Awaited<ReturnType<typeof resolveModel>>) => Promise<Ending>,
): Promise<Ending> {
  let model: Awaited<ReturnType<typeof resolveModel>>;
  try {
    model = await resolve(task);
  } catch (error) {
    if (error instanceof NoProviderError) return { outcome: "failed", error: "no_provider" };
    throw error;
  }
  try {
    return await run(model);
  } catch (error) {
    // Past the month's cap: the run waits and is tried again later, never dropped.
    if (error instanceof CallCapError) return { outcome: "waiting_cap", error: "call_cap" };
    throw error;
  }
}

async function storedFile(db: Client, documentId: string) {
  const document = await db
    .from("document")
    .select("id, project_id, storage_path, language")
    .eq("id", documentId)
    .single();
  if (document.error) throw new Error(document.error.code);
  if (!document.data.storage_path) return null;
  const file = await db.storage.from("documents").download(document.data.storage_path);
  if (file.error || !file.data) return null;
  return { document: document.data, bytes: new Uint8Array(await file.data.arrayBuffer()) };
}

/** R21 on arrival: the tags of the drawing's text layer, with the project's current pattern. */
async function tagsRun(db: Client, run: Claimed): Promise<Ending> {
  const pattern = await currentPattern(db, run.project_id);
  // No pattern yet: nothing to read, and nothing to retry.
  if (!pattern) return { outcome: "not_applicable", counts: { noPattern: 1 } };
  const stored = await storedFile(db, run.document_id);
  if (!stored) return { outcome: "failed", error: "unreadable_file" };
  // As the drawings screen's "auto": the text layer, and the local OCR of a page without one,
  // within its page and time limits.
  const reading = await readDrawingTags(stored.bytes, pattern, { mode: "auto" });
  const recorded = await db.rpc("record_arrival_tag_reading", {
    p_analysis_id: run.analysis_id,
    p_token: run.token,
    p_pattern_id: pattern.id,
    p_mode: "auto",
    p_engine: TAG_ENGINE,
    p_pages: reading.pages as unknown as Json,
    p_occurrences: reading.occurrences as unknown as Json,
  });
  if (recorded.error) return { outcome: "failed", error: recorded.error.code };
  return {
    outcome: "done",
    counts: { pages: reading.pages.length, occurrences: reading.occurrences.length },
  };
}

/**
 * R82's checks on arrival: the note's own stated values against each other (totals, balances,
 * duct velocities), by the engine and Lean, on values nobody validated. A gap is a possible gap
 * citing the note's passages; a check that finds none is only counted.
 */
async function tablesRun(db: Client, run: Claimed, deadline: number): Promise<Ending> {
  const stored = await storedFile(db, run.document_id);
  if (!stored) return { outcome: "failed", error: "unreadable_file" };
  let reading: Awaited<ReturnType<typeof readCalculationNote>>;
  try {
    reading = await readCalculationNote(stored.bytes, {
      language: stored.document.language === "english" ? "en" : "fr",
    });
  } catch {
    return { outcome: "not_applicable", counts: { unread: 1 } };
  }
  const fragments: StoredFragment[] = await all((from, to) =>
    db
      .from("fragment")
      .select("id, ordinal, text, sheet, row_number, page")
      .eq("document_id", run.document_id)
      .order("ordinal")
      .order("part")
      .range(from, to),
  );
  const checks = tableChecks(reading.values, reading.unreadable, sheetTables(reading.fragments));
  const counts = {
    checks: checks.length,
    gaps: 0,
    noGap: 0,
    notVerifiable: 0,
    uncited: 0,
    // Checks past the first 500 are not run: counted, so the run never reads as complete.
    notRun: Math.max(0, checks.length - 500),
  };
  const findings: Json[] = [];
  const bounded = checks.slice(0, 500);
  for (const [i, check] of bounded.entries()) {
    // Past the step's time the run ends with what it found: the lease outlasts the step, and
    // the checks left are counted, never said to find nothing.
    if (Date.now() > deadline) {
      counts.notRun += bounded.length - i;
      break;
    }
    const cites = citeTableCheck(check, reading, fragments, run.document_id);
    if (!cites) {
      counts.uncited++;
      continue;
    }
    const outcome = await evaluateTableCheck(check);
    if (outcome === "no_gap") counts.noGap++;
    else if (outcome === "not_verifiable") counts.notVerifiable++;
    // Without the engine nothing is said: the run is tried again.
    else if (outcome === "unavailable") return { outcome: "failed", error: "engine_unavailable" };
    else {
      counts.gaps++;
      findings.push({
        kind: "table_gap",
        detail: {
          rule: check.rule,
          check: check.kind,
          inputs: check.inputs,
          threshold: check.requirement,
          assurance: outcome.assurance,
          computed: outcome.computed,
          computedExact: outcome.computedExact,
          computedUnit: outcome.computedUnit,
        },
        sources: cites.map((c) => ({ fragment_id: c.fragment_id, passage: c.passage })),
      });
    }
  }
  return { outcome: "done", counts, findings };
}
