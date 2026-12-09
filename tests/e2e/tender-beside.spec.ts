import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, type Page, test } from "@playwright/test";
import ExcelJS from "exceljs";
import { translate } from "../../src/i18n";
import { findBannedWords } from "../../src/i18n/banned-words";
import { importChangeOrderFile } from "../../src/lib/change-orders/import.server";
import { importSpecificationFile, sha256 } from "../../src/lib/specification/import.server";
import { importTenderDrop } from "../../src/lib/tender/import.server";
import { decideOfferItem, offerItems, recordOfferItem } from "../../src/lib/tender/items.server";
import { newUser } from "../db/helpers";
import { importReturn } from "../db/register-setup";
import { CHANGE_ORDER_DOCX } from "../fixtures/baseline";
import { buildCoverageFile, COVERAGE } from "../fixtures/tender";
import { type Account, signIn } from "./tender-seed";

// R92: the offer beside a remark's assessment and beside a change order. A reader of the tender
// file sees a panel headed as internal and not contractual, with the validated items and the
// pricing rows that share an article number with the contract side; a row opens in the source
// viewer among the rows around it, its price cell shown by what it holds; no amount and no
// verdict word on the page. A member who does not read the tender file sees no panel.

const ITEM = "L'offre suppose des gaines acier galvanisé de classe d'étanchéité B.";
const ROW = "Gaines principales calorifugées";
const AMOUNTS = [/54[\s.,]?321/, /43[\s.,]?210/, /98[\s.,]?765/, /87[\s.,]?654/];

async function seed(owner: Account) {
  const created = await owner.db
    .from("project")
    .insert({ name: `E2E ${randomUUID().slice(0, 8)}` })
    .select("id")
    .single();
  if (created.error) throw new Error(created.error.message);
  const projectId = created.data.id;
  const wp = await owner.db.rpc("create_work_package", {
    p_project_id: projectId,
    p_code: "CVC",
    p_name: "Lot CVC",
    p_trade: "hvac",
  });
  if (wp.error) throw new Error(wp.error.message);
  const files = await buildCoverageFile();
  const dpgf = await importSpecificationFile(
    owner.db,
    projectId,
    { name: COVERAGE.dpgf, type: "application/octet-stream", bytes: files.dpgf },
    {
      kind: "dpgf",
      workPackageIds: [wp.data],
      dpgf: { sheet: COVERAGE.dpgfSheet, mapping: COVERAGE.dpgfMapping },
    },
  );
  if (!dpgf.ok) throw new Error(dpgf.error);
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet("Etude");
  sheet.addRow(["N°", "Désignation", "Unité", "Quantité", "Prix unitaire"]);
  sheet.addRow(["2", "RESEAUX", null, null, null]);
  sheet.addRow(["2.1", ROW, "ml", 140, 98765.43]);
  sheet.addRow(["2.2", "Gaines secondaires", "ml", 60, "87 654,32 €"]);
  const studies = [
    { path: COVERAGE.study, bytes: files.study, sheet: COVERAGE.studySheet },
    {
      path: "Chiffrage/Etude réseaux.xlsx",
      bytes: new Uint8Array(await book.xlsx.writeBuffer()),
      sheet: "Etude",
    },
  ];
  const imported = await importTenderDrop(
    owner.db,
    projectId,
    studies.map((s) => ({ path: s.path, bytes: s.bytes })),
    studies.map((s) => ({
      sha256: sha256(s.bytes),
      kind: "pricing_study",
      standing: "internal",
      rows: { sheet: s.sheet, mapping: COVERAGE.studyMapping },
      workPackageIds: [wp.data],
    })),
  );
  if (!imported.ok || imported.outcomes.some((o) => !o.ok))
    throw new Error(`tender import: ${JSON.stringify(imported)}`);
  // A remark, assessed by a person, citing the signed DPGF's row 3.2.
  const returned = await importReturn(owner.db, projectId, "NDC-01", "A", null, [
    "Préciser la gaine de l'article 3.2.",
  ]);
  const comment = await owner.db.from("comment").select("id").eq("document_id", returned).single();
  if (comment.error) throw new Error(comment.error.message);
  const row = await owner.db
    .from("fragment")
    .select("id, text")
    .eq("document_id", dpgf.documentId)
    .like("text", "3.2 %")
    .single();
  if (row.error) throw new Error(row.error.message);
  const assessed = await owner.db.rpc("record_assessment", {
    p_comment_id: comment.data.id,
    p_technical_merit: "justified",
    p_contract_status: "in_scope",
    p_proposed_reply: "Voir l'article 3.2 de la DPGF.",
    p_origin: "human",
    p_status: "proposed",
    p_citations: [{ fragment_id: row.data.id, passage: row.data.text }],
  });
  if (assessed.error) throw new Error(assessed.error.message);
  const recorded = await recordOfferItem(owner.db, projectId, {
    kind: "assumption",
    text: ITEM,
    article: "3.2",
    equipmentTag: "",
    workPackageIds: [wp.data],
    pieceId: null,
    passage: "",
  });
  if (!recorded.ok) throw new Error(recorded.error);
  const [item] = await offerItems(owner.db, projectId);
  if (!item) throw new Error("no item");
  const decided = await decideOfferItem(owner.db, item.id, "validated", {
    kind: item.kind,
    text: item.text,
    article: "3.2",
    equipmentTag: "",
    workPackageIds: item.workPackageIds,
  });
  if (!decided.ok) throw new Error(decided.error);
  const order = await importChangeOrderFile(
    owner.db,
    projectId,
    {
      name: CHANGE_ORDER_DOCX.file,
      type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      bytes: new Uint8Array(
        readFileSync(
          fileURLToPath(new URL(`../fixtures/files/${CHANGE_ORDER_DOCX.file}`, import.meta.url)),
        ),
      ),
    },
    { number: CHANGE_ORDER_DOCX.number, workPackageIds: [wp.data] },
  );
  if (!order.ok) throw new Error(order.error);
  return projectId;
}

async function noAmountNorVerdict(page: Page) {
  const text = (await page.locator("#content").textContent()) ?? "";
  for (const amount of AMOUNTS) expect(text).not.toMatch(amount);
  expect(findBannedWords(text)).toEqual([]);
}

for (const locale of ["en", "fr"] as const) {
  test(`the offer beside a remark and a change order (${locale})`, async ({ page }) => {
    test.setTimeout(240_000);
    const t = (key: Parameters<typeof translate>[1], values?: Record<string, string | number>) =>
      translate(locale, key, values);
    const [owner, member] = await Promise.all([newUser(), newUser()]);
    const projectId = await seed(owner);
    const granted = await owner.db.rpc("grant_role", {
      p_project_id: projectId,
      p_email: member.email,
      p_role: "checker",
    });
    if (granted.error) throw new Error(granted.error.message);

    // --- A reader of the tender file: the owner ------------------------------------------------
    await signIn(page, owner, locale);
    await page.goto(`/projects/${projectId}/review`);
    const panel = page.getByTestId("offer-beside");
    await expect(panel).toBeVisible();
    await expect(panel.getByRole("heading", { level: 3 })).toHaveText(t("tender.beside.title"));
    await expect(panel.getByTestId("offer-beside-items")).toContainText(ITEM);
    const rows = panel.getByTestId("offer-beside-rows");
    await expect(rows.getByRole("listitem")).toHaveCount(1);
    await expect(rows).toContainText(COVERAGE.differs.designation);
    await expect(rows).toContainText(t("tender.beside.priceStates.filled"));
    await noAmountNorVerdict(page);

    // --- Beside the change order, a row opens in the viewer -----------------------------------
    await page.goto(`/projects/${projectId}/change-orders`);
    const beside = page.getByTestId("change-order").getByTestId("offer-beside");
    await expect(beside).toBeVisible();
    await expect(beside.getByTestId("offer-beside-items")).toHaveCount(0);
    const row = beside.getByTestId("offer-beside-rows").getByRole("listitem");
    await expect(row).toHaveCount(1);
    await expect(row).toContainText(ROW);
    await row.getByRole("button", { name: t("source.open") }).click();
    const viewer = page.getByTestId("source-viewer");
    await expect(viewer.getByTestId("tender-row-highlight")).toContainText(ROW);
    await expect(viewer.getByTestId("tender-row-highlight")).toContainText("2.1");
    await expect(viewer).toContainText("Gaines secondaires");
    await expect(viewer).toContainText(t("tender.beside.viewer"));
    const shown = (await viewer.textContent()) ?? "";
    for (const amount of AMOUNTS) expect(shown).not.toMatch(amount);
    expect(findBannedWords(shown)).toEqual([]);
    await noAmountNorVerdict(page);

    // --- A member who does not read the tender file: no panel --------------------------------
    await signIn(page, member, locale);
    await page.goto(`/projects/${projectId}/review`);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.getByText("Voir l'article 3.2 de la DPGF.").first()).toBeVisible();
    await expect(page.getByTestId("offer-beside")).toHaveCount(0);
    await expect(page.locator("#content")).not.toContainText(ITEM);
    await page.goto(`/projects/${projectId}/change-orders`);
    await expect(page.getByTestId("change-order")).toHaveCount(1);
    await expect(page.getByTestId("offer-beside")).toHaveCount(0);
    await expect(page.locator("#content")).not.toContainText(ROW);
  });
}
