import ExcelJS from "exceljs";
import { unzipSync } from "fflate";
import { beforeAll, describe, expect, it } from "vitest";
import {
  fillApprovalForm,
  headersOf,
  readApprovalForm,
} from "@/lib/approval-form/approval-form.server";
import type { ApprovalMapping } from "@/lib/approval-form/form";
import { runComparison } from "@/lib/datasheet/compare.server";
import { SimulatedModel } from "@/lib/llm";
import { importSpecificationFile } from "@/lib/specification/import.server";
import { datasheet, file, writeRequirement } from "./datasheet-setup";
import { type Db, newUser } from "./helpers";
import { must } from "./register-setup";

// R101: the approval request form of a datasheet. No line is written without a person's
// validation; the filled form differs from the blank one only in the mapped cells; a verdict
// cell stays empty, a line with a verdict word is refused in both locales, and a smoke damper's
// value within its bound is proposed as no line. Fabricated corpus of the R22 bench.

type Owner = Awaited<ReturnType<typeof newUser>>;
let owner: Owner;
let projectId: string;
let cta: string;
let damperProject: string;
let damper: string;

const MAPPING: ApprovalMapping = {
  sheet: "Demande",
  headerCells: { designation: "B2", makeModel: "B3", reference: "D2" },
  columns: { article: "A", required: "B", proposed: "C", difference: "D" },
  firstRow: 6,
  lastRow: 12,
};

/** A blank form: a header, the line area of rows 6 to 12, an opinion column and an opinion cell. */
async function blankForm(lastRow = MAPPING.lastRow) {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Demande");
  sheet.getCell("A1").value = "Demande d'agrément de matériel";
  sheet.getCell("A2").value = "Désignation";
  sheet.getCell("C2").value = "Référence";
  sheet.getCell("A3").value = "Marque et modèle";
  sheet.getRow(5).values = [
    "Article du CCTP",
    "Caractéristique demandée",
    "Caractéristique proposée",
    "Écart",
    "Avis du maître d'œuvre",
  ];
  for (let row = MAPPING.firstRow; row <= lastRow; row++)
    for (const column of ["A", "B", "C", "D", "E"])
      sheet.getCell(`${column}${row}`).border = { bottom: { style: "thin" } };
  sheet.getCell(`A${lastRow + 2}`).value = "Avis :";
  sheet.getCell(`B${lastRow + 2}`).border = { bottom: { style: "thin" } };
  return new Uint8Array(await workbook.xlsx.writeBuffer());
}

async function saveTemplate(db: Db, project: string, bytes: Uint8Array, mapping = MAPPING) {
  const headers = (await headersOf(bytes, mapping))?.headers as Record<string, string>;
  return db.rpc("save_approval_form_template", {
    p_project_id: project,
    p_sheet: mapping.sheet,
    p_header_cells: Object.fromEntries(
      Object.entries(mapping.headerCells).map(([k, cell]) => [k, { cell }]),
    ),
    p_columns: Object.fromEntries(
      Object.entries(mapping.columns).map(([k, column]) => [
        k,
        { column, header: headers[k] as string },
      ]),
    ),
    p_first_row: mapping.firstRow,
    p_last_row: mapping.lastRow,
  });
}

const decide = (
  db: Db,
  rowId: string,
  status: "validated" | "dropped",
  texts?: { article: string; required: string; proposed: string; difference: string },
) =>
  db.rpc("decide_approval_form_line", {
    p_row_id: rowId,
    p_status: status,
    p_article: (texts?.article ?? null) as string,
    p_required: (texts?.required ?? null) as string,
    p_proposed: (texts?.proposed ?? null) as string,
    p_difference: (texts?.difference ?? null) as string,
  });

beforeAll(async () => {
  owner = await newUser();
  const project = async (name: string, keys: string[]) => {
    const { id } = await must(owner.db.from("project").insert({ name }).select("id").single());
    const cvc = await must(
      owner.db.rpc("create_work_package", {
        p_project_id: id,
        p_code: "CVC",
        p_name: "CVC",
        p_trade: "hvac",
      }),
    );
    const cctp = await importSpecificationFile(owner.db, id, file("datasheet-cctp.docx"));
    if (!cctp.ok) throw new Error(cctp.error);
    for (const key of keys)
      await writeRequirement(owner.db, cctp.documentId, key, { CVC: cvc, DES: cvc });
    return { id, cvc };
  };
  const main = await project("Approval form", ["R01", "R02", "R03", "R04", "R05"]);
  projectId = main.id;
  cta = await datasheet(owner.db, projectId, "FT-CVC-CTA-01", main.cvc, "datasheet-cta-01.docx");
  expect((await runComparison(owner.db, new SimulatedModel(), cta)).error).toBeNull();
  const second = await project("Approval form damper", ["R31", "R32", "R33", "R34"]);
  damperProject = second.id;
  damper = await datasheet(
    owner.db,
    damperProject,
    "FT-CVC-VDS-01",
    second.cvc,
    "datasheet-vds-01.docx",
  );
  expect((await runComparison(owner.db, new SimulatedModel(), damper)).error).toBeNull();
}, 180_000);

describe("R101 the approval request form", () => {
  it("writes no line a person did not validate", async () => {
    const form = await readApprovalForm(owner.db, { projectId, documentId: cta });
    expect(form.lines.length).toBeGreaterThan(1);
    const [first, second] = form.lines;
    if (!first || !second) throw new Error("two lines expected");
    // Proposed lines are not lines of the form.
    expect(
      await must(owner.db.rpc("approval_form_lines_in_force", { p_document_id: cta })),
    ).toEqual([]);
    await must(decide(owner.db, first.rowId, "validated", first.proposal));
    await must(decide(owner.db, second.rowId, "dropped"));
    const inForce = await must(
      owner.db.rpc("approval_form_lines_in_force", { p_document_id: cta }),
    );
    expect(inForce.map((l) => l.datasheet_row_id)).toEqual([first.rowId]);
    // A person's later decision is the one in force; the earlier one stays readable.
    await must(decide(owner.db, first.rowId, "dropped"));
    expect(
      await must(owner.db.rpc("approval_form_lines_in_force", { p_document_id: cta })),
    ).toEqual([]);
    await must(decide(owner.db, first.rowId, "validated", first.proposal));
    const rows = await must(
      owner.db.from("approval_form_line").select("id, status").eq("datasheet_row_id", first.rowId),
    );
    expect(rows.map((r) => r.status).slice(0, 3)).toEqual(["validated", "dropped", "validated"]);
    // A text of blanks and line breaks only is no text.
    await must(
      decide(owner.db, first.rowId, "validated", { ...first.proposal, difference: "\n\t " }),
    );
    const [blankDifference] = await must(
      owner.db.rpc("approval_form_lines_in_force", { p_document_id: cta }),
    );
    expect(blankDifference?.difference).toBeNull();
    // Nothing is written but through the function, nothing is changed afterwards.
    const forged = await owner.db.from("approval_form_line").insert({
      project_id: projectId,
      document_id: cta,
      datasheet_row_id: second.rowId,
      status: "validated",
      article: "A",
      required: "B",
    });
    expect(forged.error).not.toBeNull();
    const changed = await owner.db
      .from("approval_form_line")
      .update({ article: "Autre" })
      .eq("datasheet_row_id", first.rowId)
      .select("id");
    expect(changed.data ?? []).toEqual([]);
  });

  it("fills only the mapped cells, and leaves the opinion cells empty", async () => {
    const blank = await blankForm();
    await must(saveTemplate(owner.db, projectId, blank));
    await must(
      owner.db.rpc("save_approval_form_request", {
        p_document_id: cta,
        p_designation: "Centrale de traitement d'air",
        p_make_model: "Fabricant fictif CTA-200",
      }),
    );
    const filled = await fillApprovalForm(owner.db, projectId, cta, blank);
    if (!filled.ok) throw new Error(filled.error);
    expect(filled.lines).toBe(1);
    // Every part of the archive but the sheet keeps its bytes.
    const before = unzipSync(blank);
    const after = unzipSync(filled.bytes);
    for (const [name, bytes] of Object.entries(before))
      if (!name.startsWith("xl/worksheets/") && name !== "xl/sharedStrings.xml")
        expect(after[name], name).toEqual(bytes);
    // In the sheet, only the mapped cells differ.
    const read = async (bytes: Uint8Array) => {
      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.load(bytes as unknown as ArrayBuffer);
      const sheet = workbook.getWorksheet("Demande") as ExcelJS.Worksheet;
      const cells = new Map<string, string>();
      sheet.eachRow({ includeEmpty: true }, (row) =>
        row.eachCell({ includeEmpty: true }, (cell) => {
          const text = cell.text;
          if (text) cells.set(cell.address, text);
        }),
      );
      return cells;
    };
    const was = await read(blank);
    const now = await read(filled.bytes);
    const changed = [...new Set([...was.keys(), ...now.keys()])]
      .filter((a) => was.get(a) !== now.get(a))
      .sort();
    const form = await readApprovalForm(owner.db, { projectId, documentId: cta });
    const line = form.lines.find((l) => l.decision?.status === "validated");
    const expected = ["B2", "B3", "D2", "A6", "B6", "C6"].concat(
      line?.proposal.difference ? ["D6"] : [],
    );
    expect(changed).toEqual(expected.sort());
    expect(now.get("B2")).toBe("Centrale de traitement d'air");
    expect(now.get("D2")).toBe("FT-CVC-CTA-01 A");
    // The opinion column and the opinion cell below the lines stay empty.
    expect(now.get("E6")).toBeUndefined();
    expect(now.get(`B${MAPPING.lastRow + 2}`)).toBeUndefined();
  });

  it("shows and refuses at export a verdict word written past the server's check, in either language", async () => {
    const form = await readApprovalForm(owner.db, { projectId, documentId: cta });
    const line = form.lines.find((l) => l.decision?.status === "validated");
    if (!line) throw new Error("no validated line");
    const blank = await blankForm();
    for (const word of ["Matériel conforme au CCTP.", "The unit is compliant."]) {
      // Through the function itself, past the server's check: the export still refuses it.
      await must(decide(owner.db, line.rowId, "validated", { ...line.proposal, difference: word }));
      const filled = await fillApprovalForm(owner.db, projectId, cta, blank);
      expect(filled).toMatchObject({ ok: false, error: "verdictWords" });
      const shown = await readApprovalForm(owner.db, { projectId, documentId: cta });
      expect(shown.lines.find((l) => l.rowId === line.rowId)?.verdictWords).toBe(true);
    }
    await must(decide(owner.db, line.rowId, "validated", line.proposal));
    expect((await fillApprovalForm(owner.db, projectId, cta, blank)).ok).toBe(true);
  });

  it("refuses a form too short for the lines, and a header cell inside the line area", async () => {
    const form = await readApprovalForm(owner.db, { projectId, documentId: cta });
    for (const line of form.lines)
      await must(decide(owner.db, line.rowId, "validated", line.proposal));
    const lines = form.lines.length;
    const short = { ...MAPPING, lastRow: MAPPING.firstRow + lines - 2 };
    const blank = await blankForm(short.lastRow);
    await must(saveTemplate(owner.db, projectId, blank, short));
    expect(await fillApprovalForm(owner.db, projectId, cta, blank)).toMatchObject({
      ok: false,
      error: "formTooShort",
    });
    const inside = { ...MAPPING, headerCells: { designation: "B7" } };
    expect((await saveTemplate(owner.db, projectId, await blankForm(), inside)).error?.code).toBe(
      "22023",
    );
    await must(saveTemplate(owner.db, projectId, await blankForm()));
  });

  it("proposes no line for a smoke damper's value within its bound, and writes none", async () => {
    const all = await must(
      owner.db
        .from("datasheet_row")
        .select("id, flag, datasheet_comparison!inner(document_id)")
        .eq("datasheet_comparison.document_id", damper),
    );
    const within = all.find((r) => r.flag === "within");
    if (!within) throw new Error("no value within its bound");
    const form = await readApprovalForm(owner.db, { projectId: damperProject, documentId: damper });
    expect(form.lines.map((l) => l.rowId)).not.toContain(within.id);
    // Validated through the function itself, the line is still not written.
    await must(
      decide(owner.db, within.id, "validated", {
        article: "Article",
        required: "Exigence",
        proposed: "Valeur",
        difference: "",
      }),
    );
    const blank = await blankForm();
    await must(saveTemplate(owner.db, damperProject, blank));
    await must(
      owner.db.rpc("save_approval_form_request", {
        p_document_id: damper,
        p_designation: "Volet de désenfumage",
        p_make_model: null as unknown as string,
      }),
    );
    expect(await fillApprovalForm(owner.db, damperProject, damper, blank)).toMatchObject({
      ok: false,
      error: "linesOutdated",
      count: 1,
    });
  });

  it("makes the decisions of an earlier comparison inert", async () => {
    const before = await readApprovalForm(owner.db, { projectId, documentId: cta });
    const old = before.lines[0];
    if (!old) throw new Error("no line");
    expect((await runComparison(owner.db, new SimulatedModel(), cta)).error).toBeNull();
    expect(
      await must(owner.db.rpc("approval_form_lines_in_force", { p_document_id: cta })),
    ).toEqual([]);
    expect((await decide(owner.db, old.rowId, "dropped")).error?.code).toBe("AR226");
  });
});
