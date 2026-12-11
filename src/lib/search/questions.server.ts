// R116: the runner that writes questions per passage. The server's own key claims each call from
// the database (which decides which passages a call may send, and refuses everything while the
// deployment's switch is off), sends the passages to the deployment's model, and records the
// answer, which the database checks again. Nothing here is awaited by an import: a run goes on
// in the background, one at a time per server process.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../database.types";
import {
  CallCapError,
  LlmError,
  LlmRejectedError,
  NoProviderError,
  type QuestionModel,
} from "../llm";
import { resolveModel } from "../model-settings/settings.server";
import { serviceClient } from "../service.server";
import { searchArmsInForce } from "./arms.server";
import {
  buildQuestionsPrompt,
  QUESTIONS_PROMPT_VERSION,
  type QuestionLanguage,
} from "./questions-prompt";

type Db = SupabaseClient<Database>;

/** Passages per call: one document's, at most ten (the database's own bound). */
export const CALL_BATCH = 8;

export type QuestionStop = "off" | "noProvider" | "callCap" | "providerError" | "repeatedFailures";

/** Calls in a row whose answer could not be used before the run stops: a broken model setting
 * would otherwise spend the failures of every passage in one run. */
const MAX_FAILED_IN_A_ROW = 3;
const failedInARow = new WeakMap<QuestionRun, number>();

export type QuestionRun = {
  calls: number;
  written: number;
  dropped: number;
  /** Calls that ended without questions: the model's answer could not be used, or it expired. */
  failed: number;
  /** Why the run stopped before the end, or null when nothing is left to write. */
  stopped: QuestionStop | null;
};

type Resolver = () => Promise<QuestionModel>;

export type RunOptions = {
  /** The model; the deployment's for the task `reverse_question` when not given. */
  resolve?: Resolver;
  /** Bound on the calls of this run; the next run goes on where it stopped. */
  maxCalls?: number;
  version?: number;
  /** Only these documents; every document with passages to write when not given. */
  documentIds?: readonly string[];
};

const empty = (): QuestionRun => ({ calls: 0, written: 0, dropped: 0, failed: 0, stopped: null });

const fail = (what: string, error: { message: string } | null) => {
  if (error) throw new Error(`reverse questions: ${what}: ${error.message}`);
};

async function record(
  db: Db,
  callId: string,
  items: { fragment_id: string; questions: string[] }[],
  outcome: "written" | "failed" | "refused",
): Promise<{ written: number; dropped: number } | null> {
  const { data, error } = await db.rpc("record_reverse_questions", {
    p_call_id: callId,
    // A NUL character makes the whole argument unreadable to the database: it goes first.
    p_items: items.map((item) => ({
      ...item,
      questions: item.questions.map((q) => q.replaceAll("\u0000", "")),
    })),
    p_outcome: outcome,
  });
  // The call expired, or a later call holds one of its passages: what it wrote is not kept.
  if (error?.code === "AR244" || error?.code === "AR243") return null;
  // An answer the database could not read (a data exception or a check, SQLSTATE classes 22 and
  // 23) ends the call as failed for its passages; any other error (connection, server) stops the
  // run, charged to no passage.
  if (error && outcome === "written" && /^2[23]/.test(error.code ?? "")) {
    console.warn(`reverse questions: answer not recorded: ${error.message}`);
    return record(db, callId, [], "failed").then(() => null);
  }
  fail("record", error);
  return data?.[0] ?? { written: 0, dropped: 0 };
}

/** Writes the questions of one document, call after call, until none is left or the run stops. */
export async function writeDocumentQuestions(
  db: Db,
  documentId: string,
  model: QuestionModel,
  run: QuestionRun,
  options: { maxCalls: number; version: number },
): Promise<void> {
  // Counted over the run, across its documents.
  const failed = () => {
    run.failed += 1;
    const inARow = (failedInARow.get(run) ?? 0) + 1;
    failedInARow.set(run, inARow);
    if (inARow >= MAX_FAILED_IN_A_ROW) run.stopped = "repeatedFailures";
    return run.stopped !== null;
  };
  while (run.calls < options.maxCalls) {
    const claimed = await db.rpc("claim_reverse_question_call", {
      p_document_id: documentId,
      p_prompt_version: options.version,
      p_model: model.model,
      p_max: CALL_BATCH,
    });
    if (claimed.error?.code === "AR242") {
      run.stopped = "off";
      return;
    }
    fail("claim", claimed.error);
    const rows = claimed.data ?? [];
    const callId = rows[0]?.call_id;
    if (!callId) return;
    run.calls += 1;
    const call = await db
      .from("reverse_question_call")
      .select("language")
      .eq("id", callId)
      .single();
    fail("call", call.error);
    const language: QuestionLanguage = call.data?.language === "english" ? "english" : "french";
    const passages = rows.map((r, i) => ({ index: i + 1, text: r.text }));
    let answer: Awaited<ReturnType<QuestionModel["writeQuestions"]>>;
    try {
      answer = await model.writeQuestions(buildQuestionsPrompt(passages, language), passages);
    } catch (error) {
      if (error instanceof CallCapError) {
        await record(db, callId, [], "refused");
        run.stopped = "callCap";
        return;
      }
      // An answer that cannot be used counts against these passages. Any other failure is the
      // provider's (key, rate limit, outage, a request it rejects whatever the passages, such as
      // a setting the model does not take): refused, it counts against no passage, and the run
      // stops.
      if (error instanceof LlmError && !(error instanceof LlmRejectedError)) {
        await record(db, callId, [], "failed");
        if (failed()) return;
        continue;
      }
      await record(db, callId, [], "refused");
      run.stopped = "providerError";
      console.warn(`reverse questions: provider error: ${(error as Error).message}`);
      return;
    }
    // A passage is named by its index in the call; an index the call does not hold is dropped.
    const items = answer.items.flatMap((item) => {
      const row = rows[item.index - 1];
      return row ? [{ fragment_id: row.fragment_id, questions: item.questions }] : [];
    });
    const result = await record(db, callId, items, "written");
    if (!result) {
      if (failed()) return;
      continue;
    }
    // An answer that completed no passage (no item, or every question dropped, and no empty list)
    // is unusable too: it counts toward the stop, or a model answering nothing would spend the
    // whole bound.
    const emptyLists = items.filter((item) => item.questions.length === 0).length;
    if (result.written === 0 && emptyLists === 0) {
      run.dropped += result.dropped;
      if (failed()) return;
      continue;
    }
    failedInARow.set(run, 0);
    run.written += result.written;
    run.dropped += result.dropped;
  }
}

/**
 * Writes the questions still missing, document after document, with the server's own key. Stops
 * when nothing is left, at the call bound, or when the switch is off, no model is configured, the
 * monthly cap is reached or the provider fails.
 */
export async function writeMissingQuestions(
  options: RunOptions & { db?: Db } = {},
): Promise<QuestionRun> {
  const db = options.db ?? serviceClient();
  const version = options.version ?? QUESTIONS_PROMPT_VERSION;
  const maxCalls = options.maxCalls ?? 10_000;
  const run = empty();
  let todo: readonly string[];
  if (options.documentIds) todo = options.documentIds;
  else {
    // Paged, and filtered before the page: the server answers at most 1000 rows at a time, and
    // documents with no work left must not fill a page.
    const ids: string[] = [];
    for (let from = 0; ; from += 1000) {
      const docs = await db
        .rpc("reverse_question_documents", { p_prompt_version: version })
        .gt("to_write", 0)
        .order("document_id")
        .range(from, from + 999);
      fail("documents", docs.error);
      ids.push(...(docs.data ?? []).map((d) => d.document_id));
      if ((docs.data ?? []).length < 1000) break;
    }
    todo = ids;
  }
  if (todo.length === 0) return run;
  let model: QuestionModel;
  try {
    model = await (options.resolve ?? (() => resolveModel("reverse_question", db)))();
  } catch (error) {
    if (!(error instanceof NoProviderError)) throw error;
    return { ...run, stopped: "noProvider" };
  }
  for (const documentId of todo) {
    await writeDocumentQuestions(db, documentId, model, run, { maxCalls, version });
    if (run.stopped || run.calls >= maxCalls) break;
  }
  return run;
}

let running: Promise<QuestionRun> | null = null;
/** What to run next: some documents, or every one ("all"); null when nothing waits. */
let waiting: Set<string> | "all" | null = null;

/**
 * Starts a background run for these documents (every document when none is given) unless one is
 * going; a request during a run is queued and runs after it, so passages imported meanwhile are not
 * left out. Never throws: a failure is logged. Options other than the documents serve tests.
 */
export function writeQuestionsSoon(
  documentIds?: readonly string[],
  options: Omit<RunOptions, "documentIds"> = {},
): void {
  if (!documentIds) waiting = "all";
  else if (waiting !== "all") {
    waiting ??= new Set();
    for (const id of documentIds) waiting.add(id);
  }
  if (running) return;
  const next = waiting;
  waiting = null;
  running = writeMissingQuestions({
    ...options,
    documentIds: next === "all" || next === null ? undefined : [...next],
  })
    .catch((error: Error) => {
      console.warn(`reverse questions: run failed: ${error.message}`);
      return empty();
    })
    .finally(() => {
      running = null;
      if (waiting === "all") writeQuestionsSoon(undefined, options);
      else if (waiting) writeQuestionsSoon([...waiting], options);
    });
}

/** The run going on in this process, if any (tests, the settings screen). */
export const questionRunInProgress = () => running;

/**
 * After an import: the new document's questions, in the background, when the deployment switched
 * them on (read under the importer's session). Never fails the import.
 */
export async function questionsAfterImport(db: Db, documentId: string): Promise<void> {
  try {
    if ((await searchArmsInForce(db)).includes("reverse_questions"))
      writeQuestionsSoon([documentId]);
  } catch (error) {
    console.warn(`reverse questions: not started after import: ${(error as Error).message}`);
  }
}
