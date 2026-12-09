import ExcelJS from "exceljs";
import { importExecutionFile } from "@/lib/execution/import.server";
import { recordPointsReading } from "@/lib/points/points.server";
import { equipmentProject } from "./equipment-setup";
import { event, must, newEntry } from "./register-setup";

// R100, part 2: the equipment project of R22b (lines CTA-01 and VEX-02 of CVC, CTA-01 of DES)
// with VEX-03 and PAC-01 (a tag the pattern cannot read) in CVC and a smoke control package SMK
// (DSF-04, DSF-05). The points list of CVC, sheet "Points", tags in column A under a header row:
//   2 CTA-01 (also a line of DES: shared), 3 VEX-02 whose label names VEX-03 (never read from the
//   label), 4 DSF-04, 5 VEX-09 (on no line), 6 an empty tag cell, 7 a cell naming no tag.
// A second sheet "Notes" holds one row. All content is fabricated.

/** The fabricated points list as an .xlsx. */
export async function pointsWorkbook(note = "Liste fabriquée pour les tests") {
  const workbook = new ExcelJS.Workbook();
  const points = workbook.addWorksheet("Points");
  points.addRow(["Repère", "Désignation", "Type"]);
  points.addRow(["CTA-01", "Centrale de traitement d'air", "TOR"]);
  points.addRow(["VEX-02", "Extraction, asservi à VEX-03", "TOR"]);
  points.addRow(["DSF-04", "Volet de désenfumage", "TOR"]);
  points.addRow(["VEX-09", "Ventilateur des locaux", "TOR"]);
  points.addRow([null, "Commentaire de la liste", null]);
  points.addRow(["Point général", "Défaut général", "TOR"]);
  workbook.addWorksheet("Notes").addRow([note]);
  return new Uint8Array(await workbook.xlsx.writeBuffer());
}

export async function pointsProject() {
  const t = await equipmentProject();
  const smk = await must(
    t.owner.db.rpc("create_work_package", {
      p_project_id: t.projectId,
      p_code: "SMK",
      p_name: "Lot SMK",
      p_trade: "smoke_control",
    }),
  );
  const line = (workPackageId: string, tag: string, designation: string) =>
    must(
      t.owner.db.rpc("record_equipment_line", {
        p_work_package_id: workPackageId,
        p_tag: tag,
        p_designation: designation,
      }),
    );
  await line(t.wp.CVC, "VEX-03", "Ventilateur des locaux techniques");
  await line(t.wp.CVC, "PAC-01", "Pompe à chaleur");
  await line(smk, "DSF-04", "Ventilateur de désenfumage du hall");
  await line(smk, "DSF-05", "Ventilateur de désenfumage du parking");
  const entryId = await newEntry(t.owner.db, t.projectId, "LDP-CVC-001", {
    work_package_id: t.wp.CVC,
    kind: "points_list",
  });
  await must(event(t.owner.db, entryId, "drafted", { index: "A" }));
  const imported = await importExecutionFile(
    t.owner.db,
    t.projectId,
    {
      name: "liste-points.xlsx",
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      bytes: await pointsWorkbook(),
    },
    { entryId, index: "A" },
  );
  if (!imported.ok) throw new Error(`import refused: ${imported.error}`);
  return { ...t, smk, pointsEntry: entryId, pointsDoc: imported.documentId };
}

export type PointsProject = Awaited<ReturnType<typeof pointsProject>>;

/** The owner reads the list: sheet "Points", header on row 1, tags in A, for CVC and SMK. */
export async function readPoints(t: PointsProject, column = "A") {
  const r = await recordPointsReading(t.owner.db, {
    documentId: t.pointsDoc,
    sheet: "Points",
    headerRow: 1,
    tagColumn: column,
    scope: [t.wp.CVC, t.smk],
  });
  if (!r.ok) throw new Error(`reading refused: ${r.error}`);
  return r.readingId;
}
