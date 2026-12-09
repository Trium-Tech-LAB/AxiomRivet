import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ExcelJS from "exceljs";
import { beforeAll, describe, expect, it } from "vitest";
import { assessProject } from "@/lib/assessment/assess.server";
import { importChangeOrderFile } from "@/lib/change-orders/import.server";
import { buildResponseSheet } from "@/lib/export.server";
import { type CandidateFragment, type Prompt, SimulatedModel } from "@/lib/llm";
import { readSource } from "@/lib/source/read.server";
import { importSpecificationFile, sha256 } from "@/lib/specification/import.server";
import { readOfferBeside } from "@/lib/tender/beside.server";
import { importTenderDrop, type TenderDecision } from "@/lib/tender/import.server";
import { decideOfferItem, offerItems, recordOfferItem } from "@/lib/tender/items.server";
import { CHANGE_ORDER_DOCX } from "../fixtures/baseline";
import { buildCoverageFile, COVERAGE, withoutIds } from "../fixtures/tender";
import { type AccessProject, accessProject, ok } from "./access-setup";
import type { Db } from "./helpers";
import { importReturn, must } from "./register-setup";

// R92: the offer beside a remark's assessment and beside a change order. Read by the readers of
// the tender file only; it enters no prompt, no reply, no reply sheet and no export to the client.

/** Words that only the tender file writes: none may leave it except into the panel. */
const MARK = "REPERE-OFFRE-R92";
const ROW_TEXT = `Gaines principales calorifugées ${MARK}`;
const ITEM_TEXT = `L'offre suppose des gaines principales en acier galvanisé ${MARK}.`;

let t: AccessProject;
let assessmentId: string;
let changeOrder: string;

async function tenderPiece(
  path: string,
  bytes: Uint8Array,
  rows: NonNullable<TenderDecision["rows"]>,
) {
  const imported = await importTenderDrop(
    t.owner.db,
    t.projectId,
    [{ path, bytes }],
    [
      {
        sha256: sha256(bytes),
        kind: "pricing_study",
        standing: "internal",
        rows,
        workPackageIds: [t.wp.A],
      },
    ],
  );
  const outcome = imported.ok ? imported.outcomes[0] : undefined;
  if (!outcome?.ok) throw new Error(`tender import: ${JSON.stringify(imported)}`);
  return (outcome as { pieceId: string }).pieceId;
}

const beside = (db: Db, target: { assessmentId: string } | { changeOrderId: string }) =>
  readOfferBeside(db, t.projectId, target);

beforeAll(async () => {
  t = await accessProject();
  const files = await buildCoverageFile();
  const imported = await importSpecificationFile(
    t.owner.db,
    t.projectId,
    { name: COVERAGE.dpgf, type: "application/octet-stream", bytes: files.dpgf },
    {
      kind: "dpgf",
      workPackageIds: [t.wp.A],
      dpgf: { sheet: COVERAGE.dpgfSheet, mapping: COVERAGE.dpgfMapping },
    },
  );
  if (!imported.ok) throw new Error(imported.error);
  await tenderPiece(COVERAGE.study, files.study, {
    sheet: COVERAGE.studySheet,
    mapping: COVERAGE.studyMapping,
  });
  // A second study whose row 2.1 is the article the change order amends, with a price.
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet("Etude");
  sheet.addRow(["N°", "Désignation", "Unité", "Quantité", "Prix unitaire"]);
  sheet.addRow(["2", "RESEAUX", null, null, null]);
  sheet.addRow(["2.1", ROW_TEXT, "ml", 140, 98765.43]);
  sheet.addRow(["2.2", "Gaines secondaires", "ml", 60, 87654.32]);
  await tenderPiece("Chiffrage/Etude réseaux.xlsx", new Uint8Array(await book.xlsx.writeBuffer()), {
    sheet: "Etude",
    mapping: COVERAGE.studyMapping,
  });
  // The remark's assessment cites the signed DPGF's row 3.2.
  const row = await must(
    t.owner.db
      .from("fragment")
      .select("id, text")
      .eq("document_id", imported.documentId)
      .like("text", "3.2 %")
      .single(),
  );
  assessmentId = await must(
    t.owner.db.rpc("record_assessment", {
      p_comment_id: t.comment.id,
      p_technical_merit: "justified",
      p_contract_status: "in_scope",
      p_proposed_reply: "Voir l'article 3.2 de la DPGF.",
      p_origin: "human",
      p_status: "proposed",
      p_citations: [{ fragment_id: row.id, passage: row.text }],
    }),
  );
  // A validated item on article 3.2, and one on 2.1 that is only proposed.
  for (const [article, text] of [
    ["3.2", ITEM_TEXT],
    ["2.1", "L'offre suppose un accès libre aux gaines principales."],
  ] as const) {
    const recorded = await recordOfferItem(t.owner.db, t.projectId, {
      kind: "assumption",
      text,
      article,
      equipmentTag: "",
      workPackageIds: [t.wp.A],
      pieceId: null,
      passage: "",
    });
    expect(recorded).toEqual({ ok: true });
  }
  const items = await offerItems(t.owner.db, t.projectId);
  const first = items.find((i) => i.article === "3.2");
  if (!first) throw new Error("item not recorded");
  expect(
    await decideOfferItem(t.owner.db, first.id, "validated", {
      kind: first.kind,
      text: first.text,
      article: first.article ?? "",
      equipmentTag: "",
      workPackageIds: first.workPackageIds,
    }),
  ).toEqual({ ok: true });
  const order = await importChangeOrderFile(
    t.owner.db,
    t.projectId,
    {
      name: CHANGE_ORDER_DOCX.file,
      type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      bytes: new Uint8Array(
        readFileSync(
          fileURLToPath(new URL(`../fixtures/files/${CHANGE_ORDER_DOCX.file}`, import.meta.url)),
        ),
      ),
    },
    { number: CHANGE_ORDER_DOCX.number, workPackageIds: [t.wp.A] },
  );
  if (!order.ok) throw new Error(order.error);
  changeOrder = order.documentId;
}, 240_000);

describe("the offer beside a remark", () => {
  it("lists the validated items and the pricing rows that share the cited article", async () => {
    const panel = await beside(t.owner.db, { assessmentId });
    expect(panel?.articles).toEqual(["3.2"]);
    expect(panel?.items.map((i) => [i.text, i.match])).toEqual([
      [ITEM_TEXT, { articles: ["3.2"], tags: [] }],
    ]);
    expect(panel?.rows.map((r) => [r.article, r.designation, r.quantity, r.priceState])).toEqual([
      ["3.2", COVERAGE.differs.designation, "85", "filled"],
    ]);
    expect(panel?.rows[0]?.pieceName).toBe(COVERAGE.study.split("/").at(-1));
    // No amount anywhere in what the panel holds.
    for (const amount of [...COVERAGE.amounts, "43 210", "98765", "87654"])
      expect(withoutIds(JSON.stringify(panel))).not.toContain(amount);
  });

  it("is nothing to an account that does not read the tender file", async () => {
    for (const who of [t.checker, t.limited, t.do1, t.do2, t.revoked])
      expect(await beside(who.db, { assessmentId })).toBeNull();
    // An assessment of another project, named under this one, gives nothing either.
    expect(
      await beside(t.owner.db, { assessmentId: "00000000-0000-4000-8000-000000000000" }),
    ).toBeNull();
  });

  it("opens a row in the viewer among the rows around it, with no price", async () => {
    const panel = await beside(t.owner.db, { changeOrderId: changeOrder });
    const row = panel?.rows.find((r) => r.article === "2.1");
    expect(row?.designation).toBe(ROW_TEXT);
    const view = await readSource(t.owner.db, { tenderFragmentId: row?.fragmentId as string });
    expect(view).toMatchObject({ kind: "tenderRows", sheet: "Etude", row: 3 });
    if (view?.kind !== "tenderRows") throw new Error("not a row view");
    expect(view.rows.map((r) => [r.row, r.article, r.priceState])).toEqual([
      [2, "2", "empty"],
      [3, "2.1", "filled"],
      [4, "2.2", "filled"],
    ]);
    expect(JSON.stringify(view)).not.toMatch(/98[\s.,]?765|87[\s.,]?654/);
    // Nothing to an account that does not read the tender file.
    for (const who of [t.checker, t.limited, t.do1])
      expect(await readSource(who.db, { tenderFragmentId: row?.fragmentId as string })).toBeNull();
  });
});

describe("the offer beside a change order", () => {
  it("lists the rows sharing the change order's articles, the proposed item left out", async () => {
    const panel = await beside(t.owner.db, { changeOrderId: changeOrder });
    expect(panel?.articles).toEqual(["1", "2.1"]);
    expect(panel?.items).toEqual([]);
    expect(panel?.rows.map((r) => [r.article, r.pieceName])).toEqual([
      ["2.1", "Etude réseaux.xlsx"],
    ]);
    for (const who of [t.checker, t.limited, t.do1])
      expect(await beside(who.db, { changeOrderId: changeOrder })).toBeNull();
  });
});

describe("the offer stays out of the reply", () => {
  it("sends the model no word of it when a remark is assessed, and writes none in the reply", async () => {
    class Recording extends SimulatedModel {
      sent: string[] = [];
      override async assess(prompt: Prompt, candidates: CandidateFragment[]) {
        this.sent.push(JSON.stringify([prompt, candidates]));
        return super.assess(prompt, candidates);
      }
    }
    // A remark on the duct of article 3.2, which the pricing study and the register also name.
    const returned = await importReturn(t.owner.db, t.projectId, "NDC-R92", "A", null, [
      "Préciser la gaine acier galvanisé de l'article 3.2 de la DPGF.",
    ]);
    const comment = await must(
      t.owner.db.from("comment").select("id").eq("document_id", returned).single(),
    );
    await ok(
      t.owner.db.rpc("set_work_package", {
        p_table: "comment",
        p_row_id: comment.id,
        p_work_package_id: t.wp.A,
      }),
    );
    const model = new Recording();
    await assessProject(t.owner.db, model, t.projectId);
    const sent = model.sent.join("\n");
    expect(sent).toContain("Gaine acier galvanisé");
    expect(sent).not.toContain(MARK);
    expect(sent).not.toContain(ITEM_TEXT);
    // The panel beside that assessment shows the offer to this account; its reply holds none.
    const assessed = await must(
      t.owner.db
        .from("current_assessment")
        .select("id, proposed_reply")
        .eq("comment_id", comment.id)
        .single(),
    );
    const panel = await beside(t.owner.db, { assessmentId: assessed.id });
    expect(panel?.items.map((i) => i.text)).toEqual([ITEM_TEXT]);
    const replies = await must(
      t.owner.db.from("assessment").select("proposed_reply").eq("project_id", t.projectId),
    );
    expect(JSON.stringify(replies)).not.toContain(MARK);
  });

  it("writes none of it in the response sheet exported to the client", async () => {
    const bytes = await buildResponseSheet(t.owner.db, t.projectId, "fr");
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(bytes as unknown as ArrayBuffer);
    const cells: string[] = [];
    for (const sheet of book.worksheets)
      sheet.eachRow((row) => row.eachCell((cell) => cells.push(String(cell.text))));
    const text = cells.join("\n");
    expect(text).toContain("3.2");
    expect(text).not.toContain(MARK);
    expect(text).not.toContain(ITEM_TEXT);
    for (const amount of COVERAGE.amounts) expect(text).not.toContain(amount);
  });
});
