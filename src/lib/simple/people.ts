import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireUser } from "../supabase.server";
import { all } from "../tags/tags.server";
import type { ProjectRole } from "../workflow/workflow";

/**
 * The members of a project with their roles, as `project_members` lists them to the caller: the
 * simple interface names who did each step of an entry and who else may approve it. A reading
 * only; the database decides every act.
 */
export const getProjectPeople = createServerFn({ method: "GET" })
  .validator(z.object({ projectId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase, user } = await requireUser();
    const members = await supabase.rpc("project_members", { p_project_id: data.projectId });
    if (members.error) throw new Error(members.error.message);
    const people = new Map<string, { userId: string; email: string; roles: ProjectRole[] }>();
    for (const m of members.data ?? []) {
      const person = people.get(m.user_id) ?? { userId: m.user_id, email: m.email, roles: [] };
      person.roles.push(m.role);
      people.set(m.user_id, person);
    }
    return { me: user.id, people: [...people.values()] };
  });

/**
 * What the simple interface's To do needs beyond the register: the indices this person verified
 * (whoever verified an index does not approve it, register_approver_not_checker), the indices this
 * person drafted (whoever drafted an index does not verify it nor give it back at verification), and the
 * calculation notes with values still open (a producer confirms them and sets their checks up).
 * Keys are `entryId/index`.
 */
const keys = (rows: { entry_id: string; index_label: string }[]) => [
  ...new Set(rows.map((r) => `${r.entry_id}/${r.index_label}`)),
];

export const getMyWork = createServerFn({ method: "GET" })
  .validator(z.object({ projectId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase, user } = await requireUser();
    // Paged in a stable order: a page past the server's row limit would hide an index this
    // person verified, and offer it to them for approval.
    const [acts, notes] = await Promise.all([
      all((from, to) =>
        supabase
          .from("register_index_event")
          .select("entry_id, index_label, kind")
          .eq("project_id", data.projectId)
          .in("kind", ["verified", "drafted"])
          .eq("author_id", user.id)
          .order("id")
          .range(from, to),
      ),
      all((from, to) =>
        supabase
          .rpc("note_list", { p_project_id: data.projectId })
          .order("document_id")
          .range(from, to),
      ),
    ]);
    return {
      verified: keys(acts.filter((a) => a.kind === "verified")),
      drafted: keys(acts.filter((a) => a.kind === "drafted")),
      notesOpen: [
        ...new Set(
          notes
            .filter((n) => n.entry_id && n.index_label && n.pending > 0)
            .map((n) => `${n.entry_id}/${n.index_label}`),
        ),
      ],
    };
  });

/**
 * The documents read for an entry, oldest first: the file of an index imported as its execution
 * document (R15), whoever produced it. The simple interface shows the latest one of the current
 * index beside the decision.
 */
export const getEntryDocuments = createServerFn({ method: "GET" })
  .validator(z.object({ entryId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const documents = await supabase
      .from("document")
      .select("id, index_label, sha256, imported_at")
      .eq("register_entry_id", data.entryId)
      .eq("type", "execution_document")
      .order("imported_at");
    if (documents.error) throw new Error(documents.error.message);
    return documents.data ?? [];
  });

/**
 * Whether this person may import each source of "Add documents", as the database's own guard
 * answers it (`may_import`): the simple interface shows a panel only to a person who can use it.
 * The import functions check it again; this is a reading, never a right.
 */
export const getImportRights = createServerFn({ method: "GET" })
  .validator(z.object({ projectId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const may = async (source: "contract_piece" | "client_return") => {
      const { data: allowed, error } = await supabase.rpc("may_import", {
        p_project_id: data.projectId,
        p_source: source,
      });
      if (error) throw new Error(error.message);
      return allowed === true;
    };
    // An execution document is imported on an entry, each in the work packages the person may
    // write: the entries for which the import guard answers yes, asked a batch at a time.
    const entries = await all((from, to) =>
      supabase
        .from("register_entry")
        .select("id")
        .eq("project_id", data.projectId)
        .order("id")
        .range(from, to),
    );
    const executionEntries: string[] = [];
    const ids = entries.map((e) => e.id);
    for (let i = 0; i < ids.length; i += 25) {
      const answers = await Promise.all(
        ids.slice(i, i + 25).map(async (id) => {
          const { data: allowed, error } = await supabase.rpc("may_import", {
            p_project_id: data.projectId,
            p_source: "execution_document",
            p_entry_id: id,
          });
          if (error) throw new Error(error.message);
          return allowed === true ? id : null;
        }),
      );
      for (const id of answers) if (id) executionEntries.push(id);
    }
    const [contract, returns] = await Promise.all([may("contract_piece"), may("client_return")]);
    return { contract, returns, executionEntries };
  });

/**
 * The file to show beside a design office's addition: the latest index file it deposited (shown
 * as soon as it arrives, read or not), else the latest document read for the entry.
 */
export const getAdditionFile = createServerFn({ method: "GET" })
  .validator(z.object({ entryId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const [file, document] = await Promise.all([
      supabase
        .from("index_file")
        .select("id, index_label, file_name")
        .eq("entry_id", data.entryId)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
      supabase
        .from("document")
        .select("id, index_label")
        .eq("register_entry_id", data.entryId)
        .eq("type", "execution_document")
        .order("imported_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
    ]);
    if (file.error) throw new Error(file.error.message);
    if (document.error) throw new Error(document.error.message);
    if (file.data) return { kind: "file" as const, id: file.data.id, label: file.data.file_name };
    if (document.data)
      return { kind: "document" as const, id: document.data.id, label: document.data.index_label };
    return null;
  });
