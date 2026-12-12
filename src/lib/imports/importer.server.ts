// Who imports what (audit of 1.7, P1-1): the database decides, by role and scope, in
// `may_import`; the import functions check it again. The storage policy lets only the project's
// owner write an object, so the server writes the bytes itself, and only through an `Importer`,
// which exists only once `may_import` answered yes for the caller's own session.

import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../database.types";
import { serviceClient } from "../service.server";

type Client = SupabaseClient<Database>;

export type ImportSource =
  | "contract_piece"
  | "change_order"
  | "reference"
  | "site_minutes"
  | "client_return"
  | "reply_sheet"
  | "execution_document";

export type Importer = {
  /**
   * Stores bytes under `<project>/<name>`. The name is one the server computed from the bytes
   * (their digest, or the digest and a snapshot rank), never one taken from the request.
   */
  store(name: string, bytes: Uint8Array, contentType: string): Promise<void>;
};

const NAME = /^[0-9a-f]{64}(-snapshot-\d{1,9}\.(png|jpg))?$/;

/**
 * The right of the signed-in account to import this source into the project, or null. An
 * execution document is imported for one register entry: the right depends on it.
 */
export async function importerOf(
  supabase: Client,
  projectId: string,
  source: ImportSource,
  entryId?: string,
): Promise<Importer | null> {
  // The object's folder is the project id as the database writes it: any other spelling of the
  // same id would store bytes where nothing reads or purges them.
  if (projectId !== projectId.toLowerCase()) return null;
  const allowed = await supabase.rpc("may_import", {
    p_project_id: projectId,
    p_source: source,
    p_entry_id: entryId,
  });
  if (allowed.error) throw new Error(allowed.error.message);
  if (allowed.data !== true) return null;
  return {
    async store(name, bytes, contentType) {
      if (!NAME.test(name)) throw new Error("an imported object is named by its digest");
      // A bare digest names exactly these bytes: no caller stores other bytes under it.
      if (/^[0-9a-f]{64}$/.test(name) && createHash("sha256").update(bytes).digest("hex") !== name)
        throw new Error("an imported object's bytes are not its digest");
      const stored = await serviceClient()
        .storage.from("documents")
        .upload(`${projectId}/${name}`, bytes, { contentType });
      // An object already there has the same digest, hence the same content.
      if (stored.error && !/exists/i.test(stored.error.message))
        throw new Error(stored.error.message);
    },
  };
}
