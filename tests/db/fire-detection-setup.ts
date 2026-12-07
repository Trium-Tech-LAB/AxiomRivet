import { Document, Packer, Paragraph } from "docx";
import { importExecutionFile } from "@/lib/execution/import.server";
import { ok } from "./checks-setup";
import { type Db, newUser } from "./helpers";
import { event, must } from "./register-setup";
import { cite, smokeProject } from "./smoke-setup";

// R61: the smoke control project of R27 (DES, CVC) with a low-current work package SSI holding a
// fabricated correspondence table of the fire safety system, and an account of ours limited to SSI
// with the checker role. No row is entered here.

// The correspondence table, fabricated: one line per safety zone.
export const TABLE = [
  "Tableau de correspondance du SSI (fictif)",
  "ZS ZD-1 : ZDI-1, ZDI-2 ; commande VED-11, VDF-11, OAA-11, VDF-13",
  "ZS ZD-2 : ZDI-3 ; commande VED-21, VDF-21, OAA-21, PCF-01",
  "ZS CF-3 : ZDI-4 ; commande PCF-02",
];
export const ROWS = [
  {
    zone: "ZD-1",
    detection: ["ZDI-1", "ZDI-2"],
    devices: ["VED-11", "VDF-11", "OAA-11", "VDF-13"],
  },
  { zone: "ZD-2", detection: ["ZDI-3"], devices: ["VED-21", "VDF-21", "OAA-21", "PCF-01"] },
  { zone: "CF-3", detection: ["ZDI-4"], devices: ["PCF-02"] },
];

async function docx(lines: string[]): Promise<Uint8Array> {
  const doc = new Document({ sections: [{ children: lines.map((l) => new Paragraph(l)) }] });
  return new Uint8Array(await Packer.toBuffer(doc));
}

export async function fireDetectionProject() {
  const t = await smokeProject();
  const db = t.owner.db;
  const LC = await must(
    db.rpc("create_work_package", {
      p_project_id: t.projectId,
      p_code: "SSI",
      p_name: "Lot SSI",
      p_trade: "low_current",
    }),
  );
  const { id: entryId } = await must(
    db
      .from("register_entry")
      .insert({
        project_id: t.projectId,
        code: "TC-SSI-001",
        title: "Tableau de correspondance",
        kind: "other",
        work_package_id: LC,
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
      name: "tableau-correspondance.docx",
      type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      bytes: await docx(TABLE),
    },
    { entryId, index: "A" },
  );
  if (!imported.ok) throw new Error(`import refused: ${imported.error}`);
  const table = imported.documentId;
  // An account of ours limited to the low-current package, with the checker role.
  const lowCurrent = await newUser();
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
      p_email: lowCurrent.email,
      p_work_package_ids: [LC],
    }),
  );
  ok(
    await db.rpc("grant_role", {
      p_project_id: t.projectId,
      p_email: lowCurrent.email,
      p_role: "checker",
    }),
  );
  return { ...t, LC, table, lowCurrent };
}

export type FireDetectionProject = Awaited<ReturnType<typeof fireDetectionProject>>;

export const recordRow = (client: Db, table: string, over: Record<string, unknown> = {}) =>
  client.rpc("record_correspondence_row", {
    p_document_id: table,
    p_safety_zone: "ZD-9",
    p_detection_zones: ["ZDI-9"],
    p_devices: ["VDF-91"],
    ...over,
  } as never);

/** Records the rows of the table (all, or those of `only`), citing each one's line. */
export async function enterRows(client: Db, table: string, only?: string[]) {
  for (const [i, r] of ROWS.entries()) {
    if (only && !only.includes(r.zone)) continue;
    const { fragmentId, passage } = await cite(client, table, (TABLE[i + 1] ?? "").slice(0, 24));
    ok(
      await recordRow(client, table, {
        p_safety_zone: r.zone,
        p_detection_zones: r.detection,
        p_devices: r.devices,
        p_fragment_id: fragmentId,
        p_passage: passage,
      }),
    );
  }
}
