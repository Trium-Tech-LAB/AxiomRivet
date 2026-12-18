import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, type Page, test } from "@playwright/test";
import ExcelJS from "exceljs";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { type Locale, translate } from "../../src/i18n";
import { stageIntakeFiles } from "../../src/lib/intake/stage.server";
import {
  importSpecificationFile,
  type PieceOptions,
} from "../../src/lib/specification/import.server";
import { newUser, serviceClient } from "../db/helpers";
import { CCAP_DOCX } from "../fixtures/baseline";
import { passSecondFactor } from "./second-factor";

// R8a (Done when): every citation and every check result of the existing screens opens the source
// viewer at its place, in both languages. The project is seeded through the account's own client
// (no model call), then every screen is driven in the browser.
const VALUE = "4,6 m/s";
const FLOW = "2000 m3/h";

const must = <T>(r: { data: T; error: { message: string } | null }): NonNullable<T> => {
  if (r.error || r.data === null || r.data === undefined)
    throw new Error(r.error?.message ?? "no data");
  return r.data as NonNullable<T>;
};

async function fabricatedNote() {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const first = pdf.addPage([595, 842]);
  first.drawText("1 Debits", { x: 60, y: 760, size: 11, font });
  first.drawText(`Debit de soufflage de la centrale : ${FLOW}`, { x: 60, y: 740, size: 11, font });
  const second = pdf.addPage([595, 842]);
  second.drawText("2 Diffusion", { x: 60, y: 760, size: 11, font });
  second.drawText(`Vitesse maximale de soufflage : ${VALUE}`, { x: 60, y: 740, size: 11, font });
  return pdf.save();
}

async function fabricatedWorkbook() {
  const wb = new ExcelJS.Workbook();
  wb.addWorksheet("Garde").getCell("A1").value = "DPGF fabrique";
  const sheet = wb.addWorksheet("Prix");
  sheet.addRow(["N°", "Désignation", "Unité", "Quantité"]);
  sheet.addRow(["1", "Gaine circulaire Ø160", "ml", 12]);
  sheet.addRow(["2", "Clapet coupe-feu Ø160", "u", { formula: "1+1", result: 7 }]);
  return new Uint8Array(await wb.xlsx.writeBuffer());
}

async function seed() {
  const { db, email, password, secret } = await newUser();
  const credentials = { email, password, secret };
  const projectId = must(
    await db
      .from("project")
      .insert({ name: `E2E ${randomUUID().slice(0, 8)}` })
      .select()
      .single(),
  ).id;
  const piece = async (name: string, bytes: Uint8Array, options: PieceOptions = {}) => {
    const result = await importSpecificationFile(db, projectId, { name, type: "", bytes }, options);
    if (!result.ok) throw new Error(`import of ${name}: ${result.error}`);
    return result.documentId;
  };
  const note = await fabricatedNote();
  const pdf = await piece("note-fabriquee.pdf", note);
  const xlsx = await piece("dpgf-fabrique.xlsx", await fabricatedWorkbook(), {
    kind: "dpgf",
    dpgf: { sheet: "Prix", mapping: { designation: "B", unit: "C", quantity: "D" } },
  });
  const ccap = await piece(
    CCAP_DOCX.file,
    new Uint8Array(
      readFileSync(fileURLToPath(new URL(`../fixtures/files/${CCAP_DOCX.file}`, import.meta.url))),
    ),
    { kind: "ccap" },
  );
  const fragments = must(
    await db.from("fragment").select("id, document_id, text").eq("project_id", projectId),
  );
  const find = (documentId: string, text: string) => {
    const found = fragments.find((f) => f.document_id === documentId && f.text.includes(text));
    if (!found) throw new Error(`no fragment with ${text}`);
    return found;
  };
  const velocity = find(pdf, VALUE);
  const flow = find(pdf, FLOW);
  const clapet = find(xlsx, "Clapet");
  const clause = fragments.find((f) => f.document_id === ccap) ?? velocity;
  const clausePassage = clause.text.slice(0, 20);

  // A remark with a proposal citing the three pieces.
  const comment = must(
    await serviceClient()
      .from("comment")
      .insert({
        project_id: projectId,
        document_id: pdf,
        ordinal: 1,
        anchor: { kind: "cell", sheet: "Visa", cell: "B2" },
        original_text: "La vitesse de soufflage paraît élevée.",
      })
      .select()
      .single(),
  );
  must(
    await db.rpc("record_assessment", {
      p_comment_id: comment.id,
      p_technical_merit: "justified",
      p_contract_status: "in_scope",
      p_proposed_reply: "La vitesse est celle de la note.",
      p_origin: "human",
      p_status: "validated",
      p_citations: [
        { fragment_id: velocity.id, passage: VALUE },
        { fragment_id: clapet.id, passage: "Clapet coupe-feu Ø160" },
        { fragment_id: clause.id, passage: clausePassage },
      ],
    }),
  );

  // A validated requirement, and a check whose flow comes from a passage of the note.
  must(
    await db.rpc("propose_requirement", {
      p_fragment_id: velocity.id,
      p_text: `Vitesse maximale de soufflage ${VALUE}`,
      p_passage: `Vitesse maximale de soufflage : ${VALUE}`,
      p_origin: "human",
      p_quantity_kind: "velocity",
      p_comparator: "le",
      p_threshold: "4,6",
      p_unit: "m/s",
    }),
  );
  const current = must(
    await db
      .from("current_requirement")
      .select("*")
      .eq("project_id", projectId)
      .eq("fragment_id", velocity.id)
      .single(),
  );
  must(
    await db.rpc("decide_requirement", {
      p_revises_id: current.id as string,
      p_status: "validated",
      p_text: current.text as string,
      p_passage: current.passage as string,
      p_quantity_kind: "velocity",
      p_comparator: "le",
      p_threshold: "4,6",
      p_unit: "m/s",
    }),
  );
  const deliverableId = must(
    await db.rpc("create_deliverable", { p_project_id: projectId, p_title: "Note" }),
  );
  const checkId = must(
    await db.rpc("create_check", {
      p_deliverable_id: deliverableId,
      p_requirement_id: current.requirement_id as string,
      p_rule: "duct_air_velocity_max",
      p_object_label: "Gaine G1",
    }),
  );
  must(
    await db.rpc("enter_check_input", {
      p_check_id: checkId,
      p_name: "flow",
      p_value: "2000",
      p_unit: "m3/h",
      p_source: "passage",
      p_fragment_id: flow.id,
      p_passage: FLOW,
    }),
  );

  // A staged file waiting for confirmation. The same bytes as an imported piece: another run's
  // purge of expired staged files (shared local stack, tests/db/intake.test.ts) keeps them.
  const staged = await stageIntakeFiles(db, null, projectId, [
    { path: "lot/note-recue.pdf", bytes: note },
  ]);
  if (!staged.ok) throw new Error("staging failed");
  return { credentials, projectId };
}

async function signIn(
  page: Page,
  locale: Locale,
  credentials: { email: string; password: string; secret: string },
) {
  const t = (key: Parameters<typeof translate>[1]) => translate(locale, key);
  await page.context().clearCookies();
  await page.goto("/login");
  const language = page.getByLabel(translate("en", "language.label"));
  await expect(language).toBeEnabled();
  await language.selectOption(locale);
  await expect(page.locator("html")).toHaveAttribute("lang", locale);
  await page.getByLabel(t("auth.email")).fill(credentials.email);
  await page.getByLabel(t("auth.password")).fill(credentials.password);
  await page.getByRole("button", { name: t("auth.signIn"), exact: true }).click();
  await passSecondFactor(page, locale, credentials.secret);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("projects.title"));
}

for (const locale of ["en", "fr"] as const) {
  test(`every citation and check result opens the source viewer at its place (${locale})`, async ({
    page,
  }) => {
    test.setTimeout(240_000);
    const t = (key: Parameters<typeof translate>[1]) => translate(locale, key);
    const { credentials, projectId } = await seed();
    await signIn(page, locale, credentials);

    // Review: the proposal's citations, one by one, in the screen's own source column.
    await page.goto(`/projects/${projectId}/review`);
    const column = page.getByRole("region", { name: t("review.sourceLabel") });
    const short = column.getByTestId("pdf-highlight");
    await expect(short).toHaveCount(1, { timeout: 30_000 });
    // The value of 7 characters is boxed over its words, not its whole line.
    const box = await short.boundingBox();
    expect(box?.width).toBeGreaterThan(15);
    expect(box?.width).toBeLessThan(140);
    await expect(column.getByRole("textbox", { name: t("source.page"), exact: true })).toHaveValue(
      "2",
    );
    await expect(column.getByTestId("source-pages")).toHaveText("/ 2");

    // Page navigation, zoom and find.
    await column.getByRole("button", { name: t("source.previousPage") }).click();
    await expect(column.getByRole("textbox", { name: t("source.page"), exact: true })).toHaveValue(
      "1",
    );
    await expect(short).toHaveCount(0);
    await column.getByRole("button", { name: t("source.nextPage") }).click();
    await expect(short).toHaveCount(1);
    await column.getByRole("button", { name: t("source.zoomIn") }).click();
    await expect(column.getByTestId("source-zoom")).toHaveText("125 %");
    // Ctrl + wheel zooms the document in its box, one step per 60 px of wheel, not the page.
    await column.getByTestId("source-pdf-box").hover();
    await page.keyboard.down("Control");
    await page.mouse.wheel(0, -60);
    await page.keyboard.up("Control");
    await expect(column.getByTestId("source-zoom")).toHaveText("150 %");
    await page.keyboard.down("Control");
    await page.mouse.wheel(0, 60);
    await page.keyboard.up("Control");
    await expect(column.getByTestId("source-zoom")).toHaveText("125 %");
    await column.getByRole("searchbox", { name: t("source.find") }).fill("m3/h");
    await column.getByRole("searchbox", { name: t("source.find") }).press("Enter");
    await expect(column.getByTestId("source-hits")).toHaveText("1 / 1");
    await expect(column.getByRole("textbox", { name: t("source.page"), exact: true })).toHaveValue(
      "1",
    );
    await expect(column.getByTestId("pdf-find")).toHaveCount(1);

    const citations = page.getByRole("group", { name: t("review.citations") });
    await citations.getByRole("button", { name: /Clapet/ }).click();
    const cell = column.getByTestId("sheet-highlight");
    await expect(cell).toHaveAttribute("data-cell", "B3");
    await expect(cell).toHaveText("Clapet coupe-feu Ø160");
    await expect(column.locator('[data-cell="D3"]')).toHaveText("7");
    await expect(column.getByTestId("source-title")).toHaveText("dpgf-fabrique.xlsx");
    await citations.getByRole("button").nth(2).click();
    await expect(column.getByTestId("text-highlight")).toBeVisible();

    // Requirements: the passage of the requirement being decided, beside it.
    const viewer = page.getByRole("complementary", { name: t("source.title") });
    await page.goto(`/projects/${projectId}/requirements`);
    const opener = page.getByRole("button", { name: t("source.open") });
    await opener.click();
    await expect(viewer.getByTestId("pdf-highlight")).toHaveCount(1, { timeout: 30_000 });
    await expect(viewer.getByRole("textbox", { name: t("source.page"), exact: true })).toHaveValue(
      "2",
    );
    // The divider moves with the keyboard; Escape closes and gives the focus back.
    const divider = page.getByRole("separator", { name: t("source.resize") });
    const before = Number(await divider.getAttribute("aria-valuenow"));
    await divider.focus();
    await page.keyboard.press("ArrowLeft");
    await expect(divider).toHaveAttribute("aria-valuenow", String(before + 32));
    await page.keyboard.press("Escape");
    await expect(viewer).toHaveCount(0);
    await expect(opener).toBeFocused();

    // Checks: the requirement's passage and the input value's passage.
    await page.goto(`/projects/${projectId}/checks`);
    const check = page.getByRole("article", { name: "Gaine G1" });
    await check
      .getByRole("button", { name: t("source.open") })
      .first()
      .click();
    await expect(viewer.getByRole("textbox", { name: t("source.page"), exact: true })).toHaveValue(
      "2",
      { timeout: 30_000 },
    );
    await expect(viewer.getByTestId("pdf-highlight")).toHaveCount(1);
    await check
      .getByTestId("input-flow")
      .getByRole("button", { name: t("source.open") })
      .click();
    await expect(viewer.getByRole("textbox", { name: t("source.page"), exact: true })).toHaveValue(
      "1",
      { timeout: 30_000 },
    );
    await expect(viewer.getByTestId("pdf-highlight")).toHaveCount(1);
    await viewer.getByRole("button", { name: t("source.close") }).click();
    await expect(viewer).toHaveCount(0);

    // Contract: a whole piece opens, a DPGF at its priced sheet.
    await page.goto(`/projects/${projectId}/contract`);
    await page
      .getByRole("row", { name: /dpgf-fabrique\.xlsx/ })
      .getByRole("button", { name: t("source.open") })
      .click();
    await expect(viewer.getByTestId("source-title")).toHaveText("dpgf-fabrique.xlsx");
    await expect(viewer.getByText("Prix", { exact: true })).toBeVisible();

    // Intake: a staged file opens before it is confirmed.
    await page.goto(`/projects/${projectId}`);
    await page
      .getByRole("row", { name: /note-recue\.pdf/ })
      .getByRole("button", { name: t("source.open") })
      .click();
    await expect(viewer.getByTestId("source-title")).toHaveText("note-recue.pdf");
    await expect(viewer.getByTestId("source-pages")).toHaveText("/ 2", { timeout: 30_000 });
  });
}
