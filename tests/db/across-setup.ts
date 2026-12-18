import { createHash, randomUUID } from "node:crypto";
import { addExternal } from "./access-setup";
import { settleByHand } from "./deposit-setup";
import { newUser, noteStored, serviceClient, storedAt } from "./helpers";
import { deposit, event, must, newEntry, registerTeam, TODAY } from "./register-setup";

// R37a: fabricated indices A and B of an invented calculation note, with planted remarks, shared
// by the database test and the end-to-end test.

type Team = Awaited<ReturnType<typeof registerTeam>>;
export type AcrossProject = Team & {
  office: Awaited<ReturnType<typeof newUser>>;
  X: string;
  entry: string;
  a: Record<"a1" | "a2" | "a3", string>;
  b: Record<"b1" | "b2" | "b3" | "b4" | "b5", string>;
  drawingRemark: string;
};

export const REMARKS = {
  a: [
    "Reprendre le débit d'air neuf du hall.",
    "Indiquer la classe d'étanchéité retenue.",
    "Compléter le synoptique des registres.",
  ],
  b: [
    "Page 1 : préciser le niveau concerné par la note.",
    "§2.1 : justifier la vitesse adoptée.",
    "Ajouter une conclusion signée.",
    "Reprendre le débit d'air neuf du hall, point toujours ouvert.",
    // A line of the same sheet about another document (its reviewed-document column).
    "Page 1 : préciser la légende.",
  ],
};

const TEXT_A = [
  { ordinal: 0, section_path: ["1 Objet"], article: "1", page: 1, text: "1 Objet de la note" },
  {
    ordinal: 1,
    section_path: ["1 Objet"],
    article: "1",
    page: 1,
    text: "La note traite du réseau de soufflage du niveau 2.",
  },
  {
    ordinal: 2,
    section_path: ["2 Réseau"],
    article: "2.1",
    page: 2,
    text: "La vitesse en gaine reste sous 5 m/s.",
  },
];
// Index B: page 1 re-exported unchanged (other white space), paragraph 2.1 rewritten.
const TEXT_B = TEXT_A.map((f) =>
  f.ordinal === 0
    ? { ...f, text: "1  Objet de la note" }
    : f.ordinal === 2
      ? { ...f, text: "La vitesse en gaine reste sous 4 m/s." }
      : f,
);

async function stored(projectId: string, text: string) {
  const bytes = new TextEncoder().encode(text);
  const sha = createHash("sha256").update(bytes).digest("hex");
  const upload = await serviceClient()
    .storage.from("documents")
    .upload(`${projectId}/${sha}`, bytes, { contentType: "application/pdf" });
  if (upload.error && !/exists/i.test(upload.error.message)) throw upload.error;
  return { sha, size: bytes.length };
}

async function officeDeposit(
  t: Omit<AcrossProject, "a" | "b" | "drawingRemark">,
  index: string,
  fragments: typeof TEXT_A,
) {
  const file = await stored(t.projectId, `index ${index} ${randomUUID()}`);
  await noteStored(t.office.db, t.projectId, file.sha);
  await must(
    t.office.db.rpc("deposit_index_file", {
      p_entry_id: t.entry,
      p_index: index,
      p_file_name: `note-${index}.pdf`,
      p_sha256: file.sha,
      p_byte_size: file.size,
    }),
  );
  // Read and its inventory settled before it is verified (R19).
  const velocity = index === "A" ? "5" : "4";
  await settleByHand(t.checker.db, await importText(t, index, fragments, file.sha), {
    quantity: "Duct velocity",
    value: velocity,
    unit: "m/s",
    passage: `${velocity} m/s`,
  });
  for (const [db, kind, extra] of [
    [t.checker.db, "verified", {}],
    [t.approver.db, "approved", {}],
    [t.owner.db, "deposited", { on: TODAY }],
  ] as const)
    await must(event(db, t.entry, kind, extra));
}

async function importReturn(t: Team, code: string, index: string, remarks: string[]) {
  const id = await must(
    t.owner.db.rpc("import_review_return", {
      p_project_id: t.projectId,
      p_file_name: `${code}-${index}.xlsx`,
      ...storedAt(t.projectId),
      p_source_entry_count: remarks.length,
      p_skipped_entries: [],
      p_comments: remarks.map((text, i) => ({
        ordinal: i + 1,
        anchor: { kind: "cell", sheet: "Visa", cell: `C${i + 3}` },
        original_text: text,
        reviewed_document: text === "Page 1 : préciser la légende." ? "PLN-AX-01" : null,
      })),
      p_document_code: code,
      p_revision: index,
      p_review_code: "VAO",
      p_returned_on: TODAY,
      p_type: "review_sheet",
    }),
  );
  const rows = await must(
    t.owner.db.from("comment").select("id").eq("document_id", id).order("ordinal"),
  );
  return rows.map((r) => r.id);
}

/** The deposited bytes of an index read as its note: their digest and stored path. */
const importText = (
  t: Omit<AcrossProject, "a" | "b" | "drawingRemark">,
  index: string,
  fragments: typeof TEXT_A,
  sha: string,
) =>
  must(
    t.owner.db.rpc("import_execution_document", {
      p_project_id: t.projectId,
      p_file_name: `note-${index}.pdf`,
      p_sha256: sha,
      p_storage_path: `${t.projectId}/${sha}`,
      p_fragments: fragments,
      p_entry_id: t.entry,
      p_index: index,
    }),
  );

export async function acrossProject(): Promise<AcrossProject> {
  const team = await registerTeam();
  const office = await newUser();
  const wp = await must(
    team.owner.db.rpc("create_work_package", {
      p_project_id: team.projectId,
      p_code: "CVC",
      p_name: "Lot CVC",
      p_trade: "hvac",
    }),
  );
  const X = await must(
    team.owner.db.rpc("create_party", { p_project_id: team.projectId, p_name: "BE Exemple" }),
  );
  const entry = await newEntry(team.owner.db, team.projectId, "NDC-AX-01", {
    kind: "calculation_note",
    work_package_id: wp,
  });
  await must(team.owner.db.rpc("assign_register_entry", { p_entry_id: entry, p_party_id: X }));
  await addExternal(team.owner.db, X, office.email, [wp]);
  const t = { ...team, office, X, entry };

  // Index A, returned with three remarks; two accepted for rework and sent to the office.
  await officeDeposit(t, "A", TEXT_A);
  const [a1, a2, a3] = await importReturn(t, "NDC-AX-01", "A", REMARKS.a);
  const a = { a1: a1 as string, a2: a2 as string, a3: a3 as string };
  await must(t.owner.db.rpc("sort_remarks", { p_comment_ids: [a.a1, a.a3], p_action: "rework" }));
  await must(t.owner.db.rpc("sort_remarks", { p_comment_ids: [a.a2], p_action: "reply_only" }));
  await must(t.owner.db.rpc("send_rework_package", { p_entry_id: t.entry }));

  // Index B, returned with four planted remarks.
  await officeDeposit(t, "B", TEXT_B);
  const [b1, b2, b3, b4, b5] = (await importReturn(t, "NDC-AX-01", "B", REMARKS.b)) as [
    string,
    string,
    string,
    string,
    string,
  ];
  const b = { b1, b2, b3, b4, b5 };

  // A drawing of the contractor's own, returned once.
  const drawing = await must(
    t.owner.db
      .from("register_entry")
      .insert({ project_id: t.projectId, code: "PLN-AX-01", title: "Plan", kind: "drawing" })
      .select("id")
      .single(),
  );
  await deposit(team, drawing.id, "A");
  const [drawingRemark] = (await importReturn(t, "PLN-AX-01", "A", [
    "Page 1 : coter la gaine.",
  ])) as [string];
  return { ...t, a, b, drawingRemark };
}
