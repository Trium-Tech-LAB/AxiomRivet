import { serviceClient } from "../service.server";
import { depositContentType } from "./content-type";

/**
 * Stores the bytes of a design office's deposit under the digest the server computed, with the
 * service role, and records that they were stored for this account: the database takes a deposit
 * only for a digest stored so, within the hour (index_file_stored).
 */
export async function storeDeposit(
  projectId: string,
  digest: string,
  bytes: Uint8Array,
  fileName: string,
  accountId: string,
) {
  const service = serviceClient();
  const stored = await service.storage
    .from("documents")
    .upload(`${projectId}/${digest}`, bytes, { contentType: depositContentType(fileName) });
  if (stored.error && !/exists/i.test(stored.error.message)) throw new Error(stored.error.message);
  const noted = await service.rpc("note_stored_file", {
    p_project_id: projectId,
    p_sha256: digest,
    p_stored_for: accountId,
  });
  if (noted.error) throw new Error(`note_stored_file: ${noted.error.code}`);
}
