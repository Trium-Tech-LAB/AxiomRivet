import { Document, Packer, Paragraph } from "docx";
import { importExecutionFile } from "@/lib/execution/import.server";
import { piece } from "./access-setup";
import { ok } from "./checks-setup";
import { type Db, newUser } from "./helpers";
import { event, must } from "./register-setup";
import { cite, smokeProject } from "./smoke-setup";

// R68: the smoke control project of R27 (DES, CVC) with a sprinkler work package SPK holding a
// fabricated hydraulic calculation note and a fabricated valve set schedule, a bill of the package
// listing some valve sets, and an account of ours limited to SPK with the checker role. The tag
// pattern is the project's R21 pattern with the valve set prefix PA. No row is entered here.

// Both documents, fabricated: one line per installation. Planted: PA-03 only in the note, PA-05
// only in the schedule, PA-02 with another head count, PA-04 with none in the note.
export const NOTE = [
  "Note de calcul hydraulique des sprinklers (fictive)",
  "Poste PA-01 : 120 têtes",
  "Poste PA-02 : 96 têtes",
  "Poste PA-03 : 48 têtes",
  "Poste PA-04 : nombre de têtes non précisé",
];
export const SCHEDULE = [
  "Bordereau des postes de contrôle (fictif)",
  "PA-01 : 120 têtes",
  "PA-02 : 90 têtes",
  "PA-05 : 32 têtes",
  "PA-04 : 40 têtes",
];
/** The rows to enter: where each comes from, its heads and the line it cites. */
export const ROWS = [
  { source: "note", installation: "PA-01", heads: 120, line: 1 },
  { source: "note", installation: "PA-02", heads: 96, line: 2 },
  { source: "note", installation: "PA-03", heads: 48, line: 3 },
  { source: "note", installation: "PA-04", heads: null, line: 4 },
  { source: "schedule", installation: "PA-01", heads: 120, line: 1 },
  { source: "schedule", installation: "PA-02", heads: 90, line: 2 },
  { source: "schedule", installation: "PA-05", heads: 32, line: 3 },
  { source: "schedule", installation: "PA-04", heads: 40, line: 4 },
] as const;
/** The bill of the sprinkler package: PA-03 and PA-05 are missing, PA-06 is entered nowhere. */
export const BILL =
  "4.1 PA-01 Poste de contrôle zone A\n4.2 PA-02 Poste de contrôle zone B\n4.3 PA-04 Poste de contrôle zone D\n4.4 PA-06 Poste de contrôle parking";

async function docx(lines: string[]): Promise<Uint8Array> {
  const doc = new Document({ sections: [{ children: lines.map((l) => new Paragraph(l)) }] });
  return new Uint8Array(await Packer.toBuffer(doc));
}

export async function sprinklerProject() {
  const t = await smokeProject();
  const db = t.owner.db;
  const SPK = await must(
    db.rpc("create_work_package", {
      p_project_id: t.projectId,
      p_code: "SPK",
      p_name: "Lot sprinkler",
      p_trade: "sprinkler",
    }),
  );
  const document = async (
    code: string,
    kind: "calculation_note" | "other" | "datasheet",
    lines: string[],
  ) => {
    const { id: entryId } = await must(
      db
        .from("register_entry")
        .insert({
          project_id: t.projectId,
          code,
          title: `Doc ${code}`,
          kind,
          work_package_id: SPK,
        })
        .select("id")
        .single(),
    );
    const drafted = await event(db, entryId, "drafted", { index: "A" });
    if (drafted.error) throw new Error(drafted.error.message);
    const imported = await importExecutionFile(
      db,
      t.projectId,
      {
        name: `${code}.docx`,
        type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        bytes: await docx(lines),
      },
      { entryId, index: "A" },
    );
    if (!imported.ok) throw new Error(`import refused: ${imported.error}`);
    return imported.documentId;
  };
  const note = await document("NDC-SPK-001", "calculation_note", NOTE);
  const schedule = await document("BPC-SPK-001", "other", SCHEDULE);
  // Not a document of the sprinkler reconciliation: a datasheet of the same package (the planted
  // wrong document of the guard; the note of the HVAC package serves as another).
  const datasheet = await document("FT-SPK-001", "datasheet", NOTE);
  const bill = await piece(db, t.projectId, "dpgf", [SPK], BILL);
  // The project's pattern, as R21 sets it, now with the valve set prefix.
  await must(
    db.rpc("set_tag_pattern", {
      p_project_id: t.projectId,
      p_prefixes: ["PA", "PB"],
      p_separators: ["-"],
      p_digits_min: 2,
      p_digits_max: 2,
      p_suffix_letters: 0,
    }),
  );
  // An account of ours limited to the sprinkler package, with the checker role.
  const sprinkler = await newUser();
  const internal = ok(
    await db
      .from("party")
      .select("id")
      .eq("project_id", t.projectId)
      .eq("kind", "internal")
      .single(),
  );
  ok(
    await db.rpc("add_party_member", {
      p_party_id: internal.id,
      p_email: sprinkler.email,
      p_work_package_ids: [SPK],
    }),
  );
  ok(
    await db.rpc("grant_role", {
      p_project_id: t.projectId,
      p_email: sprinkler.email,
      p_role: "checker",
    }),
  );
  return { ...t, SPK, note, schedule, datasheet, bill, sprinkler };
}

export type SprinklerProject = Awaited<ReturnType<typeof sprinklerProject>>;

export const recordRow = (client: Db, document: string, over: Record<string, unknown> = {}) =>
  client.rpc("record_sprinkler_installation_row", {
    p_document_id: document,
    p_installation: "PA-09",
    p_heads: 10,
    ...over,
  } as never);

/** Records the rows (all, or those whose installation and source `only` lists as "source:tag"). */
export async function enterRows(client: Db, t: SprinklerProject, only?: string[]) {
  for (const r of ROWS) {
    if (only && !only.includes(`${r.source}:${r.installation}`)) continue;
    const document = r.source === "note" ? t.note : t.schedule;
    const lines = r.source === "note" ? NOTE : SCHEDULE;
    const { fragmentId, passage } = await cite(
      client,
      document,
      (lines[r.line] ?? "").slice(0, 16),
    );
    ok(
      await recordRow(client, document, {
        p_installation: r.installation,
        p_heads: r.heads,
        p_fragment_id: fragmentId,
        p_passage: passage,
      }),
    );
  }
}
