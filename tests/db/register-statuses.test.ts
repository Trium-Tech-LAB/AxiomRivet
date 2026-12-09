import ExcelJS from "exceljs";
import { beforeAll, describe, expect, it } from "vitest";
import { findSavedMapping } from "@/lib/comments/mapping.server";
import { previewSheets } from "@/lib/comments/xlsx";
import { counts, list, rank, STATUSES } from "@/lib/register/rank";
import {
  importIndexReturn,
  importRegisterList,
  kindFromCell,
  readEntry,
  readRegister,
} from "@/lib/register/register.server";
import { buildList, buildReturn, REGISTER_LIST, RETURN_SHEET } from "../fixtures/register";
import { piece } from "./access-setup";
import { deposit, importReturn, must, newEntry, registerTeam, stateOf } from "./register-setup";

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const TODAY = "2025-12-01";
type Team = Awaited<ReturnType<typeof registerTeam>>;

const idOf = async (t: Team, code: string) =>
  (await must(t.owner.db.from("register_entry").select("id").eq("code", code).single())).id;

describe("register of two work packages from an imported list, three chains and a code mapping", () => {
  let t: Team;
  beforeAll(async () => {
    t = await registerTeam();
    for (const [code, trade] of [
      ["CVC", "hvac"],
      ["DES", "smoke_control"],
    ] as const)
      await must(
        t.owner.db.rpc("create_work_package", {
          p_project_id: t.projectId,
          p_code: code,
          p_name: code,
          p_trade: trade,
        }),
      );
    await must(
      t.owner.db
        .from("review_code_meaning")
        .insert([
          { project_id: t.projectId, code: "VSO", meaning: "accepted" },
          { project_id: t.projectId, code: "VAO", meaning: "resubmit" },
          { project_id: t.projectId, code: "REF", meaning: "refused" },
        ])
        .select("id"),
    );
  });

  it("imports the list with every row counted, and gives each entry its status and reason", async () => {
    const imported = await importRegisterList(t.owner.db, t.projectId, await buildList(), {
      sheet: REGISTER_LIST.sheet,
      ...REGISTER_LIST.columns,
      kind: "drawing",
    });
    expect(imported).toEqual({
      ok: true,
      sourceRows: REGISTER_LIST.rows.length,
      created: 5,
      skipped: REGISTER_LIST.skipped,
      prerequisites: { references: 0, linked: 0, skipped: [] },
    });
    // A second import of the same list creates nothing: every row is a known code or skipped.
    const again = await importRegisterList(t.owner.db, t.projectId, await buildList(), {
      sheet: REGISTER_LIST.sheet,
      ...REGISTER_LIST.columns,
      kind: "drawing",
    });
    expect(again.ok && again.created).toBe(0);

    // Chain 1: refused at A, accepted at B (a chain imported before the register knew it).
    await importReturn(t.owner.db, t.projectId, "CVC-PLN-001", "A", "REF", ["Refusé."]);
    await importReturn(t.owner.db, t.projectId, "CVC-PLN-001", "B", "VSO", []);
    // Chain 2: deposited through the register, returned as a sheet with its code in a cell.
    const note = await idOf(t, "CVC-NDC-002");
    await deposit(t, note, "A");
    const first = await importIndexReturn(
      t.owner.db,
      t.projectId,
      note,
      { name: "visa-A.xlsx", type: XLSX, bytes: await buildReturn("VAO", ["Débit à justifier."]) },
      {
        type: "review_sheet",
        sheet: RETURN_SHEET.sheet,
        mapping: { comment: RETURN_SHEET.commentColumn },
        codeCell: RETURN_SHEET.codeCell,
      },
      null,
      "2025-11-20",
    );
    expect(first.ok).toBe(true);
    // Chain 3: a code the project has not mapped.
    await importReturn(t.owner.db, t.projectId, "DES-PLN-001", "A", "XX", []);
    // Deposited, no return yet.
    await deposit(t, await idOf(t, "CVC-FT-003"), "A");

    const rows = await readRegister(t.owner.db, t.projectId);
    const status = Object.fromEntries(
      rows.map((r) => [r.code, [r.derivedStatus, r.derivedReason, r.latestCode]]),
    );
    expect(status).toEqual({
      "CVC-PLN-001": ["validated", "accepted", "VSO"],
      "CVC-NDC-002": ["in_progress", "resubmit", "VAO"],
      "CVC-FT-003": ["in_progress", "awaiting_return", null],
      "DES-PLN-001": ["in_progress", "code_not_mapped", "XX"],
      "DES-NDC-002": ["to_do", "no_submission", null],
    });

    // Every count equals the list it opens.
    const table = counts(rows, TODAY);
    expect(table).toHaveLength(2);
    for (const c of table)
      for (const s of [...STATUSES, "late"] as const)
        expect(list(rows, { workPackage: c.workPackage, status: s }, TODAY)).toHaveLength(c[s]);
    const cvc = table.find(
      (c) => c.workPackage === rows.find((r) => r.code === "CVC-PLN-001")?.workPackageId,
    );
    expect(cvc).toMatchObject({ to_do: 0, in_progress: 2, validated: 1, late: 1 });
  });

  it("reuses the saved mapping for the next return of the project, code cell included", async () => {
    const bytes = await buildReturn("VSO", ["Rien à signaler sur le débit."]);
    const saved = await findSavedMapping(t.owner.db, t.projectId, await previewSheets(bytes));
    expect(saved).toEqual({
      sheet: RETURN_SHEET.sheet,
      mapping: {
        comment: "C",
        reviewedDocument: null,
        itemMark: null,
        author: null,
        workPackage: null,
        dueDate: null,
      },
      codeCell: RETURN_SHEET.codeCell,
    });
    // A sheet whose mapped header changed gets no saved mapping.
    const other = await previewSheets(bytes);
    const renamed = other.map((s) => ({
      ...s,
      columns: s.columns.map((c) => (c.letter === "C" ? { ...c, header: "Autre" } : c)),
    }));
    expect(await findSavedMapping(t.owner.db, t.projectId, renamed)).toBeNull();
  });
});

describe("ranking, criteria 1, 4 and 5", () => {
  it("places the document with the most open rework remarks first when the criteria before tie", async () => {
    const t = await registerTeam();
    const ids: Record<string, string> = {};
    for (const code of ["R-1", "R-2", "R-3", "R-4"])
      ids[code] = await newEntry(t.owner.db, t.projectId, code, {
        kind: "drawing",
        planned_on: "2025-06-01",
      });
    const rework = async (code: string, remarks: string[], sorted: number) => {
      await deposit(t, ids[code] ?? "", "A");
      const doc = await importReturn(t.owner.db, t.projectId, code, "A", null, remarks);
      const comments = await must(
        t.owner.db.from("comment").select("id").eq("document_id", doc).order("ordinal"),
      );
      await must(
        t.owner.db.rpc("sort_remarks", {
          p_comment_ids: comments.slice(0, sorted).map((c) => c.id),
          p_action: "rework",
        }),
      );
      await must(
        t.owner.db.rpc("sort_remarks", {
          p_comment_ids: comments.slice(sorted).map((c) => c.id),
          p_action: "reply_only",
        }),
      );
    };
    await rework("R-3", ["a", "b", "c"], 1);
    await rework("R-4", ["a", "b", "c"], 2);
    // R-2 is pinned: first whatever its remarks.
    await must(
      t.owner.db
        .from("register_pin")
        .insert({
          project_id: t.projectId,
          entry_id: ids["R-2"] ?? "",
          position: 1,
          reason: "Bloque le chantier",
        })
        .select("id"),
    );
    const ranked = rank(await readRegister(t.owner.db, t.projectId));
    expect(ranked.map((r) => [r.code, r.placedBy])).toEqual([
      ["R-2", { criterion: 1, value: 1 }],
      ["R-4", { criterion: 4, value: 2 }],
      ["R-3", { criterion: 4, value: 1 }],
      ["R-1", { criterion: 5, value: "2025-06-01" }],
    ]);
    // The sort of the rework remarks is what the entry detail lists.
    const detail = await readEntry(t.owner.db, ids["R-4"] ?? "");
    expect(detail?.remarks.map((r) => r.action)).toEqual(["rework", "rework", "reply_only"]);
    expect((await stateOf(t.owner.db, ids["R-4"] ?? "")).step).toBe("drafting");
  });
});

describe("a list whose rows carry their kind (R34)", () => {
  it("reads labels in either language, ignoring case, accents and spacing, and names nothing else", () => {
    expect(kindFromCell("Note de calcul")).toBe("calculation_note");
    expect(kindFromCell("calculation NOTE")).toBe("calculation_note");
    expect(kindFromCell("calculation_note")).toBe("calculation_note");
    expect(kindFromCell(" fiche  technique ")).toBe("datasheet");
    expect(kindFromCell("Procedure d'execution")).toBe("method_statement");
    expect(kindFromCell("PLAN")).toBe("drawing");
    for (const text of ["", "  ", "NDC", "Note", "Plans", "Synoptique"])
      expect({ text, kind: kindFromCell(text) }).toEqual({ text, kind: null });
  });

  it("gives each entry the kind of its row, and skips and counts a row whose kind is not read", async () => {
    const t = await registerTeam();
    for (const code of ["CVC", "DES"])
      await must(
        t.owner.db.rpc("create_work_package", {
          p_project_id: t.projectId,
          p_code: code,
          p_name: code,
          p_trade: code === "CVC" ? "hvac" : "smoke_control",
        }),
      );
    const mapping = {
      sheet: REGISTER_LIST.sheet,
      ...REGISTER_LIST.columns,
      kind: "drawing" as const,
      kindColumn: REGISTER_LIST.kindColumn,
    };
    expect(await importRegisterList(t.owner.db, t.projectId, await buildList(), mapping)).toEqual({
      ok: true,
      sourceRows: REGISTER_LIST.rows.length,
      created: 5,
      skipped: REGISTER_LIST.skipped,
      prerequisites: { references: 0, linked: 0, skipped: [] },
    });
    const entries = await must(
      t.owner.db.from("register_entry").select("code, kind").eq("project_id", t.projectId),
    );
    expect(Object.fromEntries(entries.map((e) => [e.code, e.kind]))).toEqual(REGISTER_LIST.kinds);

    // An unknown or empty kind is never replaced by the default kind: the row is skipped.
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet(REGISTER_LIST.sheet);
    sheet.addRow(["Code", "Désignation", "Lot", "Date prévue", "Type"]);
    sheet.addRow(["CVC-SYN-004", "Synoptique de ventilation", "CVC", "", "Synoptique"]);
    sheet.addRow(["CVC-NDC-005", "Note sans type", "CVC", "", ""]);
    sheet.addRow(["CVC-PLN-006", "Plan du R+2", "CVC", "", "plan"]);
    const bytes = new Uint8Array(await workbook.xlsx.writeBuffer());
    expect(await importRegisterList(t.owner.db, t.projectId, bytes, mapping)).toEqual({
      ok: true,
      sourceRows: 3,
      created: 1,
      skipped: [
        { row: 2, reason: "unknownKind" },
        { row: 3, reason: "unknownKind" },
      ],
      prerequisites: { references: 0, linked: 0, skipped: [] },
    });
  });
});

describe("the contract status of a remark beside its sort (audit lot 4)", () => {
  it("shows the axis of the assessment in force, with whether a person decided it", async () => {
    const t = await registerTeam();
    const entry = await newEntry(t.owner.db, t.projectId, "CS-1", { kind: "drawing" });
    await deposit(t, entry, "A");
    const doc = await importReturn(t.owner.db, t.projectId, "CS-1", "A", null, [
      "Hors du lot.",
      "A discuter.",
      "Sans avis.",
      "Jamais evaluee.",
    ]);
    const text = "Le present lot comprend les reseaux aerauliques du batiment A.";
    const fragment = await must(
      t.owner.db
        .from("fragment")
        .select("id")
        .eq("document_id", await piece(t.owner.db, t.projectId, "cctp", [], text))
        .single(),
    );
    const comments = await must(
      t.owner.db.from("comment").select("id").eq("document_id", doc).order("ordinal"),
    );
    const assess = (commentId: string, contract: string, extra: object = {}) =>
      must(
        t.owner.db.rpc("record_assessment", {
          p_comment_id: commentId,
          p_technical_merit: "undetermined",
          p_contract_status: contract as "in_scope",
          p_proposed_reply: "Proposition.",
          p_origin: "llm",
          p_model: "simulated",
          p_prompt_version: "test",
          p_status: "proposed",
          p_citations: [{ fragment_id: fragment.id, passage: text }],
          ...extra,
        }),
      );
    const [first, second, third] = comments.map((c) => c.id) as [string, string, string];
    const proposal = await assess(first, "potentially_out_of_scope");
    const disputed = await assess(second, "disputed");
    await assess(third, "undetermined", { p_citations: [] });
    const contracts = async () =>
      (await readEntry(t.owner.db, entry))?.remarks.map((r) => r.contract);
    expect(await contracts()).toEqual([
      { status: "potentially_out_of_scope", validated: false },
      { status: "disputed", validated: false },
      null,
      null,
    ]);
    // A person validates the first and rejects the second: a rejected axis is not shown.
    await assess(first, "potentially_out_of_scope", {
      p_revises_id: proposal,
      p_origin: "human",
      p_status: "validated",
      p_model: undefined,
      p_prompt_version: undefined,
    });
    await assess(second, "disputed", {
      p_revises_id: disputed,
      p_origin: "human",
      p_status: "rejected",
      p_model: undefined,
      p_prompt_version: undefined,
    });
    expect(await contracts()).toEqual([
      { status: "potentially_out_of_scope", validated: true },
      null,
      null,
      null,
    ]);
  });
});
