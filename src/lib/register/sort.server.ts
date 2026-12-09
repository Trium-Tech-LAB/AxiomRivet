import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../database.types";
import { LlmError, NoProviderError, type SortModel } from "../llm";
import { resolveModel } from "../model-settings/settings.server";
import { serviceClient } from "../service.server";
import { all } from "../tags/tags.server";
import { buildSortPrompt, SORT_PROMPT_VERSION } from "./sort-prompt";

type Client = SupabaseClient<Database>;

/** Remarks per call, and per return, so that one return never runs unbounded calls. */
export const SORT_BATCH = 40;
export const MAX_SORTED_REMARKS = 400;

/**
 * Remarks of a return still waiting for the model's proposal, by document. The proposals run in
 * this server process after the import answered: a restart drops the run and its count together,
 * and the remarks stay to sort by a person, as they would without a model.
 */
const waiting = new Map<string, number>();

/** How many remarks of this return the model is still sorting (0 when no run is going on). */
export function pendingSorts(documentId: string): number {
  return waiting.get(documentId) ?? 0;
}

export type SortRun = { proposed: number; unsure: number; failed: number };

/**
 * The remarks of one return the model should sort: none a person sorted, none this prompt
 * version already proposed, in their order, at most MAX_SORTED_REMARKS.
 */
async function remarksToSort(db: Client, projectId: string, documentId: string, returnId?: string) {
  // A file may be the return of several documents: one return's remarks are those it holds,
  // wherever they sit in a long sheet. The cap applies to them, not to the file's first rows.
  let routed: Set<string> | null = null;
  if (returnId) {
    const rows = await all((from, to) =>
      db
        .from("return_remark")
        .select("comment_id")
        .eq("return_id", returnId)
        .order("comment_id")
        .range(from, to),
    );
    routed = new Set(rows.map((r) => r.comment_id ?? ""));
  }
  const listed = routed
    ? await all((from, to) =>
        db
          .from("comment")
          .select("id, ordinal, original_text")
          .eq("project_id", projectId)
          .eq("document_id", documentId)
          .order("ordinal")
          .order("id")
          .range(from, to),
      )
    : null;
  const first = listed
    ? null
    : await db
        .from("comment")
        .select("id, ordinal, original_text")
        .eq("project_id", projectId)
        .eq("document_id", documentId)
        .order("ordinal")
        .limit(MAX_SORTED_REMARKS);
  if (first?.error) throw new Error(first.error.message);
  const comments = {
    data: listed
      ? listed.filter((c) => routed?.has(c.id)).slice(0, MAX_SORTED_REMARKS)
      : (first?.data ?? []),
  };
  if (comments.data.length === 0) return [];
  // Read by document, not by a list of ids: a long return stays one short request.
  const sorts = await db
    .from("remark_sort_state")
    .select("comment_id, action, proposal_prompt_version")
    .eq("project_id", projectId)
    .eq("document_id", documentId);
  if (sorts.error) throw new Error(sorts.error.message);
  const done = new Set(
    sorts.data
      .filter((s) => s.action !== "to_sort" || s.proposal_prompt_version === SORT_PROMPT_VERSION)
      .map((s) => s.comment_id),
  );
  return comments.data.filter((c) => !done.has(c.id) && c.original_text.trim());
}

/**
 * Proposes a sort for the remarks of one return, one bounded call per batch, and records each
 * proposal as a model row: a proposal only, never the remark's action (invariant 3). `unsure`, an
 * index outside the batch or a second answer for one remark records nothing. A refused answer
 * skips its batch; a cap, a provider or a network failure stops the run. `db` is the service
 * client: the model's rows have no author.
 */
export async function proposeSorts(
  db: Client,
  model: SortModel,
  projectId: string,
  documentId: string,
  document: { code: string; title: string },
  returnId?: string,
): Promise<SortRun> {
  const remarks = await claim(db, projectId, documentId, returnId);
  return runSorts(db, model, projectId, documentId, document, remarks);
}

/** The remarks to sort, counted as waiting from now on. */
async function claim(db: Client, projectId: string, documentId: string, returnId?: string) {
  const remarks = await remarksToSort(db, projectId, documentId, returnId);
  if (remarks.length > 0) waiting.set(documentId, (waiting.get(documentId) ?? 0) + remarks.length);
  return remarks;
}

async function runSorts(
  db: Client,
  model: SortModel,
  projectId: string,
  documentId: string,
  document: { code: string; title: string },
  remarks: Awaited<ReturnType<typeof remarksToSort>>,
): Promise<SortRun> {
  const run: SortRun = { proposed: 0, unsure: 0, failed: 0 };
  if (remarks.length === 0) return run;
  let left = remarks.length;
  try {
    for (let start = 0; start < remarks.length; start += SORT_BATCH) {
      const batch = remarks.slice(start, start + SORT_BATCH);
      // A batch stays counted as pending until its proposals are stored (or it failed): a reader
      // that sees the count drop also sees what the batch proposed.
      try {
        const listed = batch.map((r, index) => ({ index, text: r.original_text }));
        let answer: Awaited<ReturnType<SortModel["proposeRemarkSorts"]>>;
        try {
          answer = await model.proposeRemarkSorts(buildSortPrompt(document, listed), listed);
        } catch (error) {
          if (!(error instanceof LlmError)) {
            run.failed += remarks.length - start;
            console.warn(`remark sort: model stopped: ${(error as Error).message}`);
            return run;
          }
          run.failed += batch.length;
          continue;
        }
        const seen = new Set<number>();
        const rows = answer.sorts.flatMap((s) => {
          const remark = batch[s.index];
          if (!remark || seen.has(s.index) || s.action === "unsure") return [];
          seen.add(s.index);
          return [
            {
              project_id: projectId,
              comment_id: remark.id,
              action: s.action,
              origin: "model" as const,
              model: model.model.slice(0, 200),
              prompt_version: SORT_PROMPT_VERSION,
            },
          ];
        });
        run.unsure += batch.length - rows.length;
        if (rows.length > 0) {
          const { error } = await db.from("remark_sort").insert(rows);
          if (error) throw new Error(error.message);
          run.proposed += rows.length;
        }
      } finally {
        left -= batch.length;
        waiting.set(documentId, Math.max(0, (waiting.get(documentId) ?? 0) - batch.length));
      }
    }
    return run;
  } finally {
    const rest = (waiting.get(documentId) ?? 0) - left;
    if (rest > 0) waiting.set(documentId, rest);
    else waiting.delete(documentId);
  }
}

/**
 * Starts the model's sort of a return just imported, without waiting for it: the import answers
 * at once and the register shows how many remarks are still being sorted. No provider: nothing
 * runs and the remarks stay to sort by a person.
 */
export async function startSortProposals(
  projectId: string,
  documentId: string,
  document: { code: string; title: string },
  returnId?: string,
): Promise<void> {
  let model: SortModel;
  try {
    model = await resolveModel("remark_sort");
  } catch (error) {
    if (error instanceof NoProviderError) return;
    throw error;
  }
  // Counted before the import answers, so that the register shows the run at once.
  const db = serviceClient();
  const remarks = await claim(db, projectId, documentId, returnId);
  void runSorts(db, model, projectId, documentId, document, remarks).catch((error: Error) =>
    console.warn(`remark sort: not proposed: ${error.message}`),
  );
}

/**
 * After a return is imported (from the register or a chain): for each register entry the caller
 * reads whose current index this file returns, starts the model's sort of the remarks that
 * return holds, with that entry as their document. Never fails the import: a failure here leaves
 * the remarks to sort by a person.
 */
export async function sortReturnInBackground(
  supabase: Client,
  projectId: string,
  documentId: string,
): Promise<void> {
  try {
    // The file may be the return of several documents, and one of several files of an index:
    // each of its returns that is of an entry's current index.
    const returns = await supabase
      .from("review_return")
      .select("id, submission(document_code, revision)")
      .eq("project_id", projectId)
      .eq("document_id", documentId);
    if (returns.error) throw new Error(returns.error.message);
    const codes = [...new Set(returns.data.flatMap((r) => r.submission?.document_code ?? []))];
    if (codes.length === 0) return;
    const entries = await supabase
      .from("register_entry_state")
      .select("code, title, index_label")
      .eq("project_id", projectId)
      .in("code", codes)
      .order("code");
    if (entries.error) throw new Error(entries.error.message);
    for (const entry of entries.data) {
      const ret = returns.data.find(
        (r) =>
          r.submission?.document_code === entry.code && r.submission.revision === entry.index_label,
      );
      if (entry.code && ret)
        await startSortProposals(
          projectId,
          documentId,
          { code: entry.code, title: entry.title ?? "" },
          ret.id,
        );
    }
  } catch (error) {
    console.warn(`remark sort: not started: ${(error as Error).message}`);
  }
}
