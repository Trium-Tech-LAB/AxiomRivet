import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ExcelJS from "exceljs";
import { beforeAll, describe, expect, it } from "vitest";
import { searchProject } from "@/lib/search/screen.server";
import { importSpecificationFile, type PieceOptions } from "@/lib/specification/import.server";
import { CCAP_DOCX, DPGF_XLSX } from "../fixtures/baseline";
import { CCTP_NUMBERED } from "../fixtures/expected";
import { type Db, newUser } from "./helpers";

// R9 (second half of step 42): the search screen's query, filtered by work package, piece kind
// and effective date, under the caller's own rights.

const fixture = (name: string) =>
  new Uint8Array(
    readFileSync(fileURLToPath(new URL(`../fixtures/files/${name}`, import.meta.url))),
  );

/** A second DPGF, of the smoke control package, fabricated here. */
async function smokeDpgf() {
  const wb = new ExcelJS.Workbook();
  const sheet = wb.addWorksheet("DPGF DSF");
  sheet.addRow(["N°", "Désignation", "Unité", "Quantité"]);
  sheet.addRow(["1", "Gaine de désenfumage coupe-feu 600x400", "ml", 40]);
  sheet.addRow(["2", "Volet de désenfumage motorisé", "u", 6]);
  return new Uint8Array(await wb.xlsx.writeBuffer());
}

let db: Db;
let projectId: string;
const wp: Record<"hvac" | "smoke", string> = { hvac: "", smoke: "" };
const doc: Record<"cctp" | "dpgf" | "dsf" | "ccap", string> = {
  cctp: "",
  dpgf: "",
  dsf: "",
  ccap: "",
};

beforeAll(async () => {
  ({ db } = await newUser());
  const project = await db.from("project").insert({ name: "Search screen" }).select().single();
  if (project.error) throw project.error;
  projectId = project.data.id;
  for (const [key, code] of [
    ["hvac", "CVC"],
    ["smoke", "DSF"],
  ] as const) {
    const id = await db.rpc("create_work_package", {
      p_project_id: projectId,
      p_code: code,
      p_name: `Lot ${code}`,
      p_trade: key === "hvac" ? "hvac" : "smoke_control",
    });
    if (id.error) throw id.error;
    wp[key] = id.data;
  }
  const piece = async (name: string, bytes: Uint8Array, options: PieceOptions) => {
    const result = await importSpecificationFile(db, projectId, { name, type: "", bytes }, options);
    if (!result.ok) throw new Error(`import of ${name}: ${result.error}`);
    return result.documentId;
  };
  doc.cctp = await piece(CCTP_NUMBERED.file, fixture(CCTP_NUMBERED.file), {
    workPackageIds: [wp.hvac],
  });
  doc.dpgf = await piece(DPGF_XLSX.file, fixture(DPGF_XLSX.file), {
    kind: "dpgf",
    dpgf: { sheet: DPGF_XLSX.sheet, mapping: DPGF_XLSX.mapping },
    workPackageIds: [wp.hvac],
  });
  doc.dsf = await piece("dpgf-dsf.xlsx", await smokeDpgf(), {
    kind: "dpgf",
    dpgf: { sheet: "DPGF DSF", mapping: { designation: "B", unit: "C", quantity: "D" } },
    workPackageIds: [wp.smoke],
  });
  // Linked to no work package: common to all of them, in force from 2027.
  doc.ccap = await piece(CCAP_DOCX.file, fixture(CCAP_DOCX.file), {
    kind: "ccap",
    effectiveOn: "2027-01-01",
  });
});

describe("search screen", () => {
  it("returns only fragments of the work package and kind filtered, each with its place", async () => {
    const dpgf = await searchProject(
      db,
      projectId,
      { q: "gaine", wp: wp.hvac, kind: "dpgf" },
      { arms: [] },
    );
    expect(dpgf.length).toBeGreaterThan(0);
    for (const hit of dpgf) {
      expect(hit).toMatchObject({ document_id: doc.dpgf, piece_kind: "dpgf", sheet: "DPGF CVC" });
      expect(hit.work_package_ids).toEqual([wp.hvac]);
      expect(hit.row_number).toBeGreaterThan(1);
      expect(hit.page).toBeNull();
    }

    const cctp = await searchProject(
      db,
      projectId,
      { q: "gaine", wp: wp.hvac, kind: "cctp" },
      { arms: [] },
    );
    expect(cctp.length).toBeGreaterThan(0);
    for (const hit of cctp) {
      expect(hit).toMatchObject({ document_id: doc.cctp, piece_kind: "cctp", sheet: null });
      expect(hit.page).toBeGreaterThan(0);
    }

    const smoke = await searchProject(
      db,
      projectId,
      { q: "gaine", wp: wp.smoke, kind: "dpgf" },
      { arms: [] },
    );
    expect(smoke.map((h) => [h.document_id, h.sheet, h.row_number])).toEqual([
      [doc.dsf, "DPGF DSF", 2],
    ]);

    // Unfiltered, the same query reaches the three pieces.
    const all = await searchProject(db, projectId, { q: "gaine" }, { arms: [] });
    expect(new Set(all.map((h) => h.document_id))).toEqual(new Set([doc.cctp, doc.dpgf, doc.dsf]));
  });

  it("keeps common pieces under every work package, and filters contract pieces by date", async () => {
    const smoke = await searchProject(db, projectId, { q: "lot", wp: wp.smoke }, { arms: [] });
    const pieces = new Set(smoke.map((h) => h.document_id));
    expect(pieces.has(doc.ccap)).toBe(true);
    expect(pieces.has(doc.cctp) || pieces.has(doc.dpgf)).toBe(false);
    const ccap = smoke.find((h) => h.document_id === doc.ccap);
    expect(ccap).toMatchObject({ effective_on: "2027-01-01", work_package_ids: [] });

    const before = await searchProject(db, projectId, { q: "lot", on: "2026-12-31" }, { arms: [] });
    expect(before.some((h) => h.document_id === doc.ccap)).toBe(false);
    const after = await searchProject(db, projectId, { q: "lot", on: "2027-01-01" }, { arms: [] });
    expect(after.some((h) => h.document_id === doc.ccap)).toBe(true);

    // A phase with no fragment yet returns nothing; the contract phase returns the pieces.
    expect(
      await searchProject(db, projectId, { q: "lot", phase: "execution" }, { arms: [] }),
    ).toEqual([]);
    expect(
      (await searchProject(db, projectId, { q: "lot", phase: "contract" }, { arms: [] })).length,
    ).toBeGreaterThan(0);
  });

  it("gives a second user no hit from the first user's project", async () => {
    const { db: other } = await newUser();
    expect(await searchProject(other, projectId, { q: "gaine" }, { arms: [] })).toEqual([]);
    expect(await searchProject(other, projectId, { q: "lot", wp: wp.hvac }, { arms: [] })).toEqual(
      [],
    );
  });

  it("answers nothing to an empty or stop-word query instead of every fragment", async () => {
    expect(await searchProject(db, projectId, { q: "" }, { arms: [] })).toEqual([]);
    expect(await searchProject(db, projectId, { q: "de la" }, { arms: [] })).toEqual([]);
  });
});
