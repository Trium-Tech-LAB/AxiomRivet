import { type Db, digest, newUser } from "./helpers";

/** Today in Paris: the latest date a deposit may state, and never before its approval. */
export const TODAY = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(
  new Date(),
);

export async function must<T>(
  query: PromiseLike<{ data: T; error: { message: string } | null }>,
): Promise<NonNullable<T>> {
  const { data, error } = await query;
  if (error || data === null || data === undefined) throw new Error(error?.message ?? "no data");
  return data as NonNullable<T>;
}

/** A project of `owner` (administrator, change manager, producer), with a checker and an approver. */
export async function registerTeam() {
  const [owner, checker, approver, outsider] = await Promise.all([
    newUser(),
    newUser(),
    newUser(),
    newUser(),
  ]);
  const project = await must(
    owner.db.from("project").insert({ name: "Register" }).select("id").single(),
  );
  for (const [who, role] of [
    [checker, "checker"],
    [approver, "approver"],
  ] as const)
    await must(
      owner.db.rpc("grant_role", { p_project_id: project.id, p_email: who.email, p_role: role }),
    );
  return { owner, checker, approver, outsider, projectId: project.id };
}

export async function newEntry(
  db: Db,
  projectId: string,
  code: string,
  extra: {
    planned_on?: string;
    work_package_id?: string;
    kind?: "drawing" | "calculation_note" | "datasheet" | "method_statement" | "other";
  } = {},
) {
  const row = await must(
    db
      .from("register_entry")
      .insert({
        project_id: projectId,
        code,
        title: `Note ${code}`,
        kind: "calculation_note",
        planned_source: extra.planned_on ? "entered" : null,
        ...extra,
      })
      .select("id")
      .single(),
  );
  return row.id;
}

/** The project manager's return of one index, as the import writes it: one remark per text. */
export async function importReturn(
  db: Db,
  projectId: string,
  code: string,
  index: string,
  reviewCode: string | null,
  remarks: string[],
) {
  return must(
    db.rpc("import_review_return", {
      p_project_id: projectId,
      p_file_name: `${code}-${index}.xlsx`,
      p_sha256: digest(),
      p_storage_path: `${projectId}/${digest()}`,
      p_source_entry_count: remarks.length,
      p_skipped_entries: [],
      p_comments: remarks.map((text, i) => ({
        ordinal: i + 1,
        anchor: { kind: "cell", sheet: "Visa", cell: `C${i + 3}` },
        original_text: text,
      })),
      p_document_code: code,
      p_revision: index,
      p_review_code: reviewCode ?? undefined,
      p_returned_on: "2025-11-20",
      p_type: "review_sheet",
    }),
  );
}

export const event = (
  db: Db,
  entryId: string,
  kind:
    | "drafted"
    | "verified"
    | "verification_returned"
    | "approved"
    | "approval_returned"
    | "deposited",
  extra: { index?: string; on?: string; reason?: string } = {},
) =>
  db.rpc("record_index_event", {
    p_entry_id: entryId,
    p_kind: kind,
    p_index: extra.index,
    p_occurred_on: extra.on,
    p_reason: extra.reason,
  });

export async function stateOf(db: Db, entryId: string) {
  return must(db.from("register_entry_state").select("*").eq("entry_id", entryId).single());
}

/**
 * Takes an entry through drafting, verification, approval and deposit of one index. `read` runs
 * between drafting and verification: a calculation note's index is verified only once its file
 * is read and its inventory settled (note_verification_guard).
 */
export async function deposit(
  t: Awaited<ReturnType<typeof registerTeam>>,
  entryId: string,
  index: string,
  on = TODAY,
  read?: () => Promise<unknown>,
) {
  for (const [db, kind, extra] of [
    [t.owner.db, "drafted", { index }],
    [t.checker.db, "verified", {}],
    [t.approver.db, "approved", {}],
    [t.owner.db, "deposited", { on }],
  ] as const) {
    if (kind === "verified" && read) await read();
    const { error } = await event(db, entryId, kind, extra);
    if (error) throw new Error(`${kind}: ${error.message}`);
  }
}
