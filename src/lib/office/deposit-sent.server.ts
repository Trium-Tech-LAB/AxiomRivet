// R138: a design office deposits, from its own session, a file it sent through the API for one of
// its entries. The API only staged the bytes; this is the person's own action on the office screen.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../database.types";
import { serviceClient } from "../service.server";
import { receivedBytes } from "../upload/batch.server";
import { outcome } from "../workflow/workflow";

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
export async function depositSent(
  supabase: SupabaseClient<Database>,
  projectId: string,
  batchId: string,
  ordinal: number,
) {
  const waiting = await supabase
    .rpc("deposits_waiting", { p_project_id: projectId })
    .eq("batch_id", batchId)
    .eq("ordinal", ordinal)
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
  return outcome(error);
}
