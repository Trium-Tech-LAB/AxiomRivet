import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../database.types";
import { all } from "../tags/tags.server";

type Client = SupabaseClient<Database>;

/** The return that holds a remark, and whether the remark is about that return's document. */
export type RemarkRoute = { returnId: string | null; about: boolean };

/**
 * The remarks of a returned file the caller reads, each with the one return of the file that
 * holds it (audit lot 4b): the return of the document it names, else the file's first return,
 * where a remark naming a document the file does not return is only held (`about` false). Read
 * page by page: a long sheet has more remarks than one answer of the API carries.
 */
export async function remarkRoutes(
  supabase: Client,
  documentId: string,
): Promise<Map<string, RemarkRoute>> {
  const rows = await all((from, to) =>
    supabase
      .rpc("document_remark_routes", { p_document_id: documentId })
      .order("comment_id")
      .range(from, to),
  );
  return new Map(
    rows.map((r) => [r.comment_id, { returnId: r.return_id, about: r.about ?? false }]),
  );
}
