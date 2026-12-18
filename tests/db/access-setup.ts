import { type Db, digest, newUser, serviceClient } from "./helpers";
import { importReturn, must, newEntry } from "./register-setup";

// R11: one fabricated project with three work packages and every kind of account of the design's
// test list: the owner, a full checker, an internal account limited to A, design office DO1
// scoped to A, design office DO2 scoped to B, and a revoked account.

/** Awaits a call that returns nothing, and throws its error. */
export async function ok(query: PromiseLike<{ error: { message: string } | null }>) {
  const { error } = await query;
  if (error) throw new Error(error.message);
}

/** The word every searchable piece holds, so one query reaches each of them. */
export const TERM = "registre";

export type Account = Awaited<ReturnType<typeof newUser>>;

/** A piece of the contract: imported by the owner, its bytes stored at `<project>/<sha256>`. */
export async function piece(
  owner: Db,
  projectId: string,
  kind: "cctp" | "ccap" | "dpgf" | "drawing" | "technical_note" | "schedule" | "equipment_schedule",
  packages: string[],
  text: string,
) {
  const sha = digest();
  const path = `${projectId}/${sha}`;
  const upload = await serviceClient()
    .storage.from("documents")
    .upload(path, new Blob([`fabricated ${kind}`]), { contentType: "application/pdf" });
  if (upload.error) throw upload.error;
  return must(
    owner.rpc("import_specification", {
      p_project_id: projectId,
      p_file_name: `${kind}-${sha.slice(0, 6)}.pdf`,
      p_sha256: sha,
      p_storage_path: path,
      p_piece_kind: kind,
      p_work_package_ids: packages,
      // A drawing is listed, never read: it has no fragment.
      p_fragments:
        kind === "drawing"
          ? []
          : [{ ordinal: 0, section_path: ["1 Objet"], article: "1", page: 1, text }],
    }),
  );
}

/** What an external account of `party` with `packages` will read, as the screen confirms it. */
export async function readList(admin: Db, partyId: string, packages: string[]) {
  const rows = await must(
    admin.rpc("party_read_list", { p_party_id: partyId, p_work_package_ids: packages }),
  );
  return rows.map((r) => r.id);
}

export async function addExternal(admin: Db, partyId: string, email: string, packages: string[]) {
  return must(
    admin.rpc("add_party_member", {
      p_party_id: partyId,
      p_email: email,
      p_work_package_ids: packages,
      p_confirmed_ids: await readList(admin, partyId, packages),
    }),
  );
}

export async function accessProject() {
  const [owner, checker, limited, do1, do2, revoked] = await Promise.all([
    newUser(),
    newUser(),
    newUser(),
    newUser(),
    newUser(),
    newUser(),
  ]);
  const { id: projectId } = await must(
    owner.db.from("project").insert({ name: "Access model" }).select("id").single(),
  );
  const wp = async (code: string) =>
    must(
      owner.db.rpc("create_work_package", {
        p_project_id: projectId,
        p_code: code,
        p_name: `Lot ${code}`,
        p_trade: "hvac",
      }),
    );
  const A = await wp("A");
  const B = await wp("B");
  const C = await wp("C");

  const docs = {
    cctpA: await piece(owner.db, projectId, "cctp", [A], `Le ${TERM} du lot A fixe les gaines.`),
    drawingA: await piece(owner.db, projectId, "drawing", [A], `Plan, ${TERM} des reseaux A.`),
    ccapA: await piece(owner.db, projectId, "ccap", [A], `Penalites du ${TERM} contractuel.`),
    dpgfA: await piece(owner.db, projectId, "dpgf", [A], `Prix unitaires du ${TERM} A.`),
    cctpB: await piece(owner.db, projectId, "cctp", [B], `Le ${TERM} du lot B fixe les pompes.`),
    cctpC: await piece(owner.db, projectId, "cctp", [C], `Le ${TERM} du lot C fixe les tuyaux.`),
    cctpCommon: await piece(owner.db, projectId, "cctp", [], `Le ${TERM} commun a tous.`),
  };

  // A client's return on package A of a document of ours, with one remark and its assessment.
  const ownReturn = await importReturn(owner.db, projectId, "NDC-R", "A", null, [
    `Preciser le ${TERM} des gaines.`,
  ]);
  const comment = await must(
    owner.db.from("comment").select("id, document_id").eq("document_id", ownReturn).single(),
  );
  await ok(
    owner.db.rpc("set_work_package", {
      p_table: "comment",
      p_row_id: comment.id,
      p_work_package_id: A,
    }),
  );
  const fragmentA = await must(
    owner.db.from("fragment").select("id, text").eq("document_id", docs.cctpA).single(),
  );
  const assessmentId = await must(
    owner.db.rpc("record_assessment", {
      p_comment_id: comment.id,
      p_technical_merit: "justified",
      p_contract_status: "in_scope",
      p_proposed_reply: "Voir article 1.",
      p_origin: "human",
      p_status: "proposed",
      p_citations: [{ fragment_id: fragmentA.id, passage: fragmentA.text }],
    }),
  );

  const entryA = await newEntry(owner.db, projectId, "NDC-A", { work_package_id: A });
  const entryB = await newEntry(owner.db, projectId, "NDC-B", { work_package_id: B });
  const entryA2 = await newEntry(owner.db, projectId, "NDC-A2", { work_package_id: A });
  const entryCommon = await newEntry(owner.db, projectId, "NDC-0");
  await must(
    owner.db.rpc("record_index_event", { p_entry_id: entryA, p_kind: "drafted", p_index: "A" }),
  );
  const deliverable = async (title: string, wpId: string) => {
    const id = await must(
      owner.db.rpc("create_deliverable", { p_project_id: projectId, p_title: title }),
    );
    await ok(
      owner.db.rpc("set_work_package", {
        p_table: "deliverable",
        p_row_id: id,
        p_work_package_id: wpId,
      }),
    );
    return id;
  };
  const deliverableA = await deliverable("Note A", A);
  const deliverableB = await deliverable("Note B", B);

  const party = async (name: string) =>
    must(owner.db.rpc("create_party", { p_project_id: projectId, p_name: name }));
  const X = await party("BE Exemple A");
  const Y = await party("BE Exemple B");
  const internal = (
    await must(
      owner.db
        .from("party")
        .select("id")
        .eq("project_id", projectId)
        .eq("kind", "internal")
        .single(),
    )
  ).id;
  for (const [entry, partyId] of [
    [entryA, X],
    [entryA2, X],
    [entryB, Y],
  ] as const)
    await must(owner.db.rpc("assign_register_entry", { p_entry_id: entry, p_party_id: partyId }));
  // The client's returns of entries the design offices produce: A2 is DO1's, B is DO2's.
  const returnA2 = await importReturn(owner.db, projectId, "NDC-A2", "A", "VAO", [
    "Reprendre le calcul des debits.",
    "Ajouter la note d'hypotheses.",
  ]);
  const returnB = await importReturn(owner.db, projectId, "NDC-B", "A", "VAO", [
    "Reprendre le schema.",
  ]);

  await must(
    owner.db.rpc("grant_role", {
      p_project_id: projectId,
      p_email: checker.email,
      p_role: "checker",
    }),
  );
  await must(
    owner.db.rpc("add_party_member", {
      p_party_id: internal,
      p_email: limited.email,
      p_work_package_ids: [A],
    }),
  );
  // A contributor limited to package A (producer and checker): a limited account is never a lead.
  await must(
    owner.db.rpc("grant_role", {
      p_project_id: projectId,
      p_email: limited.email,
      p_role: "producer",
    }),
  );
  await addExternal(owner.db, X, do1.email, [A]);
  await addExternal(owner.db, Y, do2.email, [B]);
  await must(owner.db.rpc("add_party_member", { p_party_id: internal, p_email: revoked.email }));
  await ok(
    owner.db.rpc("revoke_party_member", { p_project_id: projectId, p_user_id: revoked.userId }),
  );

  return {
    owner,
    checker,
    limited,
    do1,
    do2,
    revoked,
    projectId,
    wp: { A, B, C },
    docs,
    comment,
    assessmentId,
    returns: { own: ownReturn, a2: returnA2, b: returnB },
    entries: { entryA, entryB, entryA2, entryCommon },
    deliverables: { deliverableA, deliverableB },
    parties: { internal, X, Y },
  };
}

export type AccessProject = Awaited<ReturnType<typeof accessProject>>;

/**
 * Leaves the project's `checker` an approver and nothing else: a checker is a contributor and
 * writes what a producer writes (the tender file, imports), so a test that needs a full member
 * who reads and writes nothing takes the contributor bundle from it.
 */
export async function leaveApproverOnly(t: Pick<AccessProject, "owner" | "checker" | "projectId">) {
  await must(
    t.owner.db.rpc("grant_role", {
      p_project_id: t.projectId,
      p_email: t.checker.email,
      p_role: "approver",
    }),
  );
  await ok(
    t.owner.db.rpc("revoke_role", {
      p_project_id: t.projectId,
      p_user_id: t.checker.userId,
      p_role: "checker",
    }),
  );
}
