// R138: a design office deposits, from its own session, a file it sent through the API for one of
// its entries. The API only staged the bytes; this is the person's own action on the office screen.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../database.types";
import { serviceClient } from "../service.server";
import { purgeExpiredUploads, receivedBytes } from "../upload/batch.server";
import { outcome } from "../workflow/workflow";
import { readDepositOnArrival } from "./arrival.server";

/** The type a deposited file is stored with, from its name; the bytes are what they are. */
const TYPES: Record<string, string> = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
};

/**
 * Deposits a file the person sent through the API, as the index its manifest named. The database
 * answers that it waits for this person first; the bytes are read from where the upload left
 * them, checked against their hash, stored at their digest, then deposited by R12's own function
 * from the person's own session, which checks the entry, the index and the hours again.
 */
/**
 * The files the person sent for deposits, read in pages (PostgREST answers 1,000 rows at most).
 * Expired batches are purged first, as an opening does. A failure leaves the list empty and is
 * logged: the office screen still shows the person's entries and their own deposit form.
 */
export async function depositsWaiting(supabase: SupabaseClient<Database>, projectId: string) {
  await purgeExpiredUploads(serviceClient()).catch((error: Error) =>
    console.warn(`upload: expired batches not purged: ${error.message}`),
  );
  type Row = Database["public"]["Functions"]["deposits_waiting"]["Returns"][number];
  const out: Row[] = [];
  for (let from = 0; ; from += 1000) {
    const rows = await supabase
      .rpc("deposits_waiting", { p_project_id: projectId })
      .range(from, from + 999);
    if (rows.error) {
      console.warn(`deposits_waiting: ${rows.error.code}`);
      return out;
    }
    out.push(...(rows.data ?? []));
    if ((rows.data ?? []).length < 1000) return out;
  }
}

export async function depositSent(
  supabase: SupabaseClient<Database>,
  projectId: string,
  batchId: string,
  ordinal: number,
) {
  const waiting = await supabase
    .rpc("deposits_waiting", { p_project_id: projectId, p_batch_id: batchId, p_ordinal: ordinal })
    .maybeSingle();
  if (waiting.error) {
    if (waiting.error.code === "42501") return { ok: false as const, error: "forbidden" as const };
    throw new Error(`deposits_waiting: ${waiting.error.code}`);
  }
  const file = waiting.data;
  if (!file) return { ok: false as const, error: "wrongStage" as const };
  const bytes = await receivedBytes(file.batch_id, file.ordinal, file.sha256);
  if (!bytes) return { ok: false as const, error: "sentFileGone" as const };
  const extension = /\.([^./]{1,5})$/.exec(file.path)?.[1]?.toLowerCase() ?? "";
  // The service role writes the bytes only, at the digest the server checked, as a deposit from
  // the screen does.
  const stored = await serviceClient()
    .storage.from("documents")
    .upload(`${projectId}/${file.sha256}`, bytes, {
      contentType: TYPES[extension] ?? "application/octet-stream",
    });
  if (stored.error && !/exists/i.test(stored.error.message)) throw new Error(stored.error.message);
  const { error } = await supabase.rpc("deposit_uploaded_file", {
    p_batch_id: batchId,
    p_ordinal: ordinal,
  });
  // R143: the server reads the deposit on arrival, as for a file deposited from the screen.
  if (!error) await readDepositOnArrival(file.entry_id, file.index_label);
  return outcome(error);
}
