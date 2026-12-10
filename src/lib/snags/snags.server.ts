// R104: the snags a caller reads, with the caller's own session: snag_rows returns only the
// snags the database lets the caller read, each with what is in force.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../database.types";
import { all } from "../tags/tags.server";
import type { SnagState } from "./state";

type Client = SupabaseClient<Database>;

export type SnagRow = {
  id: string;
  reference: string;
  description: string;
  location: string | null;
  /** The work package as the sheet wrote it, and the due date as written. */
  importedWorkPackage: string | null;
  importedDue: string | null;
  listId: string;
  row: number;
  inLatestList: boolean;
  workPackageId: string | null;
  assigneeId: string | null;
  dueOn: string | null;
  state: SnagState;
  statedOn: string | null;
};

export async function readSnags(supabase: Client, projectId: string): Promise<SnagRow[]> {
  const rows = await all((from, to) =>
    supabase.rpc("snag_rows", { p_project_id: projectId }).order("reference").range(from, to),
  );
  return rows.map((r) => ({
    id: r.snag_id,
    reference: r.reference,
    description: r.description,
    location: r.location,
    importedWorkPackage: r.work_package_text,
    importedDue: r.imported_due_text,
    listId: r.list_id,
    row: r.row_number,
    inLatestList: r.in_latest_list,
    workPackageId: r.work_package_id,
    assigneeId: r.assignee_id,
    dueOn: r.due_on,
    state: r.state as SnagState,
    statedOn: r.stated_on,
  }));
}
