import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../database.types";
import type { SearchArm } from "./arms";

/**
 * The arms switched on for the deployment, read under the caller's session. The searches never
 * read the switches themselves: the server passes the arms, so that a search with none runs as it
 * did before 1.11 and a measurement runs arms side by side without switching the deployment.
 * A person's session only: the function checks the second factor and is not granted to the
 * server's own key, so a caller holding that key passes the arms itself.
 */
export async function searchArmsInForce(db: SupabaseClient<Database>): Promise<SearchArm[]> {
  const { data, error } = await db.rpc("search_arms");
  if (error) throw new Error(error.message);
  return data ?? [];
}
