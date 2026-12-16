// R143: the server reads a design office's deposit on arrival, as our "Read" button did (R15),
// and checks its form against the register (R102). The bytes are the ones stored at the
// deposit's digest, read by the server itself; the design office never supplies the text read
// from its own file. Only the database function the service role alone executes records the
// outcome (read_deposit_on_arrival).
import { readFormCheck } from "../deposit-check/deposit-check.server";
import { fragmentRows, readExecution } from "../execution/import.server";
import { serviceClient } from "../service.server";
import { sha256 } from "../specification/import.server";
import { detectLanguage } from "../specification/language";
import { ImportError } from "../specification/split";
import { advanceArrivals, advanceArrivalsSoon } from "./arrival-queue.server";

type Outcome = "read" | "not_read" | "failed";

/**
 * Reads the latest deposit of an index, once it is recorded. Never throws: the deposit stands
 * whatever the reading gives, and a reading that fails is recorded as such for our "Read" button.
 * Logs carry an error code only, never a file name or a passage.
 */
export async function readDepositOnArrival(entryId: string, index: string): Promise<void> {
  const db = serviceClient();
  let fileId: string | null = null;
  try {
    const latest = await db
      .from("index_file")
      .select("id, entry_id, index_label, sha256, storage_path, register_index_event!inner(seq)")
      .eq("entry_id", entryId)
      .eq("index_label", index)
      .order("seq", { referencedTable: "register_index_event", ascending: false });
    if (latest.error) throw new Error(latest.error.code);
    const file = [...(latest.data ?? [])].sort(
      (a, b) => b.register_index_event.seq - a.register_index_event.seq,
    )[0];
    if (!file) return;
    fileId = file.id;
    const entry = await db.from("register_entry").select("kind").eq("id", entryId).single();
    if (entry.error) throw new Error(entry.error.code);
    const record = (
      outcome: Outcome,
      extra: Partial<{
        reason: string;
        fragments: ReturnType<typeof fragmentRows>;
        sourceEntryCount: number | null;
        skipped: unknown[];
        language: "french" | "english";
      }> = {},
      formCheck: unknown = null,
    ) =>
      db.rpc("read_deposit_on_arrival", {
        p_file_id: file.id,
        p_outcome: outcome,
        p_reason: extra.reason,
        p_fragments: (extra.fragments ?? []) as never,
        p_source_entry_count: extra.sourceEntryCount ?? undefined,
        p_skipped_entries: (extra.skipped ?? []) as never,
        p_language: extra.language,
        p_form_check: formCheck as never,
      });
    const stored = await db.storage.from("documents").download(file.storage_path);
    const bytes = stored.data ? new Uint8Array(await stored.data.arrayBuffer()) : null;
    // Bytes that are not the deposited ones are never read in their place.
    if (!bytes || sha256(bytes) !== file.sha256) {
      await done(await record("failed"));
      return;
    }
    // The form check reads the file's name and title block; it never refuses the deposit.
    const formCheck = await readFormCheck(db, entryId, index).catch(() => null);
    let reading: Awaited<ReturnType<typeof readExecution>>;
    try {
      reading = await readExecution(bytes, entry.data.kind);
    } catch (error) {
      if (error instanceof ImportError) {
        await done(await record("not_read", { reason: error.code }, formCheck));
        return;
      }
      throw error;
    }
    await done(
      await record(
        "read",
        {
          fragments: fragmentRows(reading.fragments),
          sourceEntryCount: reading.sourceEntries,
          skipped: reading.notRead,
          language: detectLanguage(reading.fragments.map((f) => f.text)),
        },
        formCheck,
      ),
    );
    // The analyses without a model run now, within the deposit's request; those with a model
    // are left to the queue, advanced in the background and by the operator's timer.
    const read = await db
      .from("deposit_reading")
      .select("document_id")
      .eq("file_id", file.id)
      .eq("outcome", "read")
      .maybeSingle();
    if (read.data?.document_id)
      await advanceArrivals(5, { documentId: read.data.document_id }).catch(() => 0);
    advanceArrivalsSoon();
  } catch (error) {
    // A database code is logged as it is; any other message could hold a file's words.
    const code = error instanceof Error && /^[A-Z0-9]{5}$/.test(error.message) ? error.message : "";
    console.warn(`deposit reading: ${error instanceof Error ? error.name : "error"} ${code}`);
    // Both sides see that the reading failed; our "Read" button stays for it.
    if (fileId)
      await db.rpc("read_deposit_on_arrival", { p_file_id: fileId, p_outcome: "failed" }).then(
        () => undefined,
        () => undefined,
      );
  }
}

/**
 * After one of ours read a design office's deposit with the "Read" button (R15), the server records
 * that reading for the office and queues its analyses, as on arrival, when the reading on arrival
 * failed or never ended (the process stopped before recording it). The server reads the stored
 * bytes again itself and finds this index's document, now imported. A deposit with no reading on
 * arrival to make (one of ours), or one whose reading ended otherwise, is left as it is.
 */
export async function recordOurDepositReading(fileId: string): Promise<void> {
  const db = serviceClient();
  const readings = await db.from("deposit_reading").select("outcome").eq("file_id", fileId);
  if (readings.error) return;
  if (readings.data.length > 0) {
    if (readings.data.some((r) => r.outcome !== "failed")) return;
    const file = await db
      .from("index_file")
      .select("entry_id, index_label")
      .eq("id", fileId)
      .maybeSingle();
    if (file.data) await readDepositOnArrival(file.data.entry_id, file.data.index_label);
    return;
  }
  const due = await db.rpc("arrival_readings_due", { p_file_id: fileId });
  for (const d of due.data ?? []) await readDepositOnArrival(d.entry_id, d.index_label);
}

/**
 * The operator's timer: reads the deposits of design offices whose reading on arrival never
 * ended, a bounded number per run. Returns how many it read.
 */
export async function readDueDeposits(limit = 20): Promise<number> {
  const due = await serviceClient().rpc("arrival_readings_due", { p_limit: limit });
  if (due.error) throw new Error(due.error.code);
  for (const d of due.data ?? []) await readDepositOnArrival(d.entry_id, d.index_label);
  return due.data?.length ?? 0;
}

/** A deposit already read, or no longer the latest, is left as it is (AR005). */
async function done(result: { error: { code: string } | null }) {
  if (result.error && result.error.code !== "AR005") throw new Error(result.error.code);
}
