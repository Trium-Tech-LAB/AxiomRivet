import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../database.types";
import { importerOf } from "../imports/importer.server";
import type { ClassificationModel } from "../llm";
import { sha256 } from "../specification/import.server";
import {
  classifyForStaging,
  examplesOf,
  INTAKE_TTL_HOURS,
  MAX_MODEL_FILES,
  patternsOf,
  type StageItem,
  workPackagesOf,
} from "./stage.server";

type Client = SupabaseClient<Database>;

/** Files proposed again per request: as many as a drop sends to the model. */
export const PROPOSE_AGAIN_FILES = MAX_MODEL_FILES;
/**
 * Files whose bytes one request tries to read, at most: past unreadable files it goes on to the
 * next ones until PROPOSE_AGAIN_FILES are read, so files whose bytes are gone do not hold back
 * the rest of the project, within a bounded request.
 */
export const PROPOSE_AGAIN_READS = 10 * PROPOSE_AGAIN_FILES;

/**
 * What to propose again (R134): the unclassified files of a batch on the import screen, or the
 * contract pieces of the project confirmed as `other`.
 */
export type ProposeAgainTarget = { kind: "staged"; batchId: string } | { kind: "other" };

type Candidate = { id: string; path: string; storagePath: string; sha256: string | null };

async function paged<T>(
  read: (
    from: number,
    to: number,
  ) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
) {
  const all: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await read(from, from + 999);
    if (error) throw new Error(error.message);
    all.push(...(data ?? []));
    if ((data ?? []).length < 1000) return all;
  }
}

/** Staged files of the batch still open to confirmation that nothing classified. */
async function stagedCandidates(supabase: Client, projectId: string, batchId: string) {
  const since = new Date(Date.now() - INTAKE_TTL_HOURS * 3600_000).toISOString();
  const rows = await paged((from, to) =>
    supabase
      .from("intake_file")
      .select("id, path, sha256")
      .eq("project_id", projectId)
      .eq("batch_id", batchId)
      .is("kind", null)
      .is("read_error", null)
      .gte("created_at", since)
      .order("ordinal")
      .range(from, to),
  );
  // A file already in the project, or confirmed since, is not proposed again.
  const imported = new Set<string>();
  const shas = [...new Set(rows.map((r) => r.sha256))];
  for (let i = 0; i < shas.length; i += 200) {
    const documents = await supabase
      .from("document")
      .select("sha256")
      .eq("project_id", projectId)
      .in("sha256", shas.slice(i, i + 200));
    if (documents.error) throw new Error(documents.error.message);
    for (const d of documents.data ?? []) imported.add(d.sha256);
  }
  return rows
    .filter((r) => !imported.has(r.sha256))
    .map(
      (r): Candidate => ({
        id: r.id,
        path: r.path,
        storagePath: `${projectId}/${r.sha256}`,
        sha256: r.sha256,
      }),
    );
}

/** Contract pieces of the project confirmed as `other`, that the caller reads. */
async function otherCandidates(supabase: Client, projectId: string) {
  const rows = await paged((from, to) =>
    supabase
      .from("document")
      .select("id, file_name, storage_path")
      .eq("project_id", projectId)
      .eq("phase", "contract")
      .eq("piece_kind", "other")
      .order("imported_at")
      .range(from, to),
  );
  // A piece without stored bytes has nothing to read again.
  return rows.flatMap((r): Candidate[] =>
    r.storage_path
      ? [{ id: r.id, path: r.file_name, storagePath: r.storage_path, sha256: null }]
      : [],
  );
}

/** When each candidate was last proposed again, if ever. */
async function lastProposed(supabase: Client, target: ProposeAgainTarget, ids: string[]) {
  const column = target.kind === "staged" ? "intake_file_id" : "document_id";
  const last = new Map<string, string>();
  for (let i = 0; i < ids.length; i += 200) {
    // A group of files may hold more than the 1000 rows PostgREST answers at once: read in pages.
    const rows = await paged((from, to) =>
      supabase
        .from("classification_reproposal")
        .select("intake_file_id, document_id, created_at")
        .in(column, ids.slice(i, i + 200))
        .order("seq")
        .range(from, to),
    );
    for (const r of rows) {
      const id = (r.intake_file_id ?? r.document_id) as string;
      if ((last.get(id) ?? "") < r.created_at) last.set(id, r.created_at);
    }
  }
  return last;
}

/**
 * Proposes again, with the patterns and confirmed examples known now, up to PROPOSE_AGAIN_FILES
 * files of the target: those never proposed again first, then the longest ago. Each proposal is an
 * inserted row beside its file; the file keeps its classification until a person confirms another
 * (R134, invariant 6). `model` is null when no provider is configured: the patterns still apply.
 */
export async function proposeAgain(
  supabase: Client,
  model: ClassificationModel | null,
  projectId: string,
  target: ProposeAgainTarget,
): Promise<ProposeAgainResult> {
  // Who may not import a contract piece is refused before a byte is read or a model is called.
  if (!(await importerOf(supabase, projectId, "contract_piece")))
    return { ok: false, error: "forbidden" };
  const candidates =
    target.kind === "staged"
      ? await stagedCandidates(supabase, projectId, target.batchId)
      : await otherCandidates(supabase, projectId);
  const last = await lastProposed(
    supabase,
    target,
    candidates.map((c) => c.id),
  );
  const ordered = [...candidates].sort((a, b) =>
    (last.get(a.id) ?? "").localeCompare(last.get(b.id) ?? ""),
  );
  const none = { ok: true as const, proposed: 0, classified: 0, unread: 0, left: 0 };
  if (ordered.length === 0) return none;

  const items: (StageItem & { id: string })[] = [];
  const chosen: Candidate[] = [];
  let unread = 0;
  for (const c of ordered) {
    if (items.length >= PROPOSE_AGAIN_FILES || chosen.length >= PROPOSE_AGAIN_READS) break;
    chosen.push(c);
    const stored = await supabase.storage.from("documents").download(c.storagePath);
    const bytes = stored.error ? null : new Uint8Array(await stored.data.arrayBuffer());
    // Bytes gone (a staged file past its window) or not the staged ones: nothing to propose.
    if (!bytes || (c.sha256 && sha256(bytes) !== c.sha256)) {
      unread += 1;
      continue;
    }
    items.push({ id: c.id, path: c.path, bytes, error: null });
  }
  const taken = new Set(chosen.map((c) => c.id));
  // Files of the target never proposed again yet: the next request takes them first.
  const left = candidates.filter((c) => !last.has(c.id) && !taken.has(c.id)).length;
  if (items.length === 0) return { ...none, unread, left };

  const { rows } = await classifyForStaging(
    model,
    await workPackagesOf(supabase, projectId),
    items,
    examplesOf(supabase),
    await patternsOf(supabase),
  );
  const records = rows.map((r, i) => ({
    intake_file_id: target.kind === "staged" ? items[i]?.id : null,
    document_id: target.kind === "other" ? items[i]?.id : null,
    kind: r.kind,
    kind_label: r.kind_label,
    origin: r.origin,
    pattern_id: r.pattern_id,
    model: r.model,
    prompt_version: r.prompt_version,
  }));
  const { error } = await supabase.rpc("record_reproposals", {
    p_project_id: projectId,
    p_rows: records,
  });
  if (error?.code === "42501") return { ok: false, error: "forbidden" };
  if (error) throw new Error(error.message);
  return {
    ok: true,
    proposed: records.length,
    classified: records.filter((r) => r.kind !== null).length,
    unread,
    left,
  };
}

export type ProposeAgainResult =
  | { ok: true; proposed: number; classified: number; unread: number; left: number }
  | { ok: false; error: "forbidden" };
