import { randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import ExcelJS from "exceljs";
import { type Locale, translate } from "../../src/i18n";
import { runComparison } from "../../src/lib/datasheet/compare.server";
import { SimulatedModel } from "../../src/lib/llm";
import { importSpecificationFile } from "../../src/lib/specification/import.server";
import { datasheet, file, writeRequirement } from "../db/datasheet-setup";
import { newUser } from "../db/helpers";
import { passSecondFactor } from "./second-factor";

// R101 (Done when): in both languages, the project's form mapped from its blank file, a proposed
// line validated by a person, the datasheet's details saved, and the blank form filled with that
// line and nothing in its opinion column.

async function blankForm() {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Demande");
  sheet.getCell("A2").value = "Désignation";
  sheet.getCell("A3").value = "Marque et modèle";
  sheet.getRow(5).values = [
    "Article du CCTP",
    "Caractéristique demandée",
    "Caractéristique proposée",
    "Écart",
    "Avis du maître d'œuvre",
  ];
  const path = join(tmpdir(), `approval-${randomUUID().slice(0, 8)}.xlsx`);
  writeFileSync(path, new Uint8Array(await workbook.xlsx.writeBuffer()));
  return path;
}

async function seed() {
  const { db, email, password, secret } = await newUser();
  const project = await db
    .from("project")
    .insert({ name: `E2E ${randomUUID().slice(0, 8)}` })
    .select()
    .single();
  if (project.error) throw project.error;
  const projectId = project.data.id;
  const cvc = await db.rpc("create_work_package", {
    p_project_id: projectId,
    p_code: "CVC",
    p_name: "CVC",
    p_trade: "hvac",
  });
  if (cvc.error) throw cvc.error;
  const cctp = await importSpecificationFile(db, projectId, file("datasheet-cctp.docx"));
  if (!cctp.ok) throw new Error(cctp.error);
  for (const key of ["R01", "R03", "R05"])
    await writeRequirement(db, cctp.documentId, key, { CVC: cvc.data, DES: cvc.data });
  const doc = await datasheet(db, projectId, "FT-CVC-CTA-01", cvc.data, "datasheet-cta-01.docx");
  const compared = await runComparison(db, new SimulatedModel(), doc);
  if (compared.error) throw new Error(String(compared.error));
  return { credentials: { email, password, secret }, projectId, doc };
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
  test(`approval request form filled from validated lines (${locale})`, async ({ page }) => {
    test.setTimeout(180_000);
    const t = (key: Parameters<typeof translate>[1], vars?: Record<string, string | number>) =>
      translate(locale, key, vars);
    const { credentials, projectId, doc } = await seed();
    await signIn(page, locale, credentials);
    await page.goto(`/projects/${projectId}/datasheets?document=${doc}`);
    await page.getByRole("link", { name: t("approvalForm.open") }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("approvalForm.title"));
    await expect(page.getByLabel(translate(locale, "language.label"))).toBeEnabled();

    // The project's form, mapped once from its blank file.
    const blank = await blankForm();
    const mapping = page.getByRole("form", { name: t("approvalForm.template.title") });
    await mapping.getByLabel(t("approvalForm.template.file")).setInputFiles(blank);
    await mapping.getByLabel(t("approvalForm.template.sheet")).fill("Demande");
    await mapping.getByLabel(t("approvalForm.template.firstRow")).fill("6");
    await mapping.getByLabel(t("approvalForm.template.lastRow")).fill("20");
    await mapping.getByLabel(t("approvalForm.cells.designation")).fill("B2");
    await mapping.getByLabel(t("approvalForm.cells.makeModel")).fill("B3");
    await mapping.getByLabel(t("approvalForm.columns.article")).fill("A");
    await mapping.getByLabel(t("approvalForm.columns.required")).fill("B");
    await mapping.getByLabel(t("approvalForm.columns.proposed")).fill("C");
    await mapping.getByLabel(t("approvalForm.columns.difference")).fill("D");
    await mapping.getByRole("button", { name: t("approvalForm.template.save") }).click();
    await expect(mapping.getByText(t("approvalForm.template.saved"))).toBeVisible();

    // The datasheet's details, then one line validated with the person's own difference.
    const details = page.getByRole("form", { name: t("approvalForm.request.title") });
    await details.getByLabel(t("approvalForm.cells.makeModel")).fill("Fabricant fictif CTA-200");
    await details.getByRole("button", { name: t("approvalForm.request.save") }).click();
    await expect(page.getByTestId("approval-request-saved")).toBeVisible();
    const line = page.getByTestId("approval-line").first();
    await line
      .getByLabel(t("approvalForm.columns.difference"))
      .fill("Débit inférieur de 200 m³/h.");
    await line.getByRole("button", { name: t("approvalForm.validate") }).click();
    await expect(
      line.getByText(t("approvalForm.statuses.validated"), { exact: true }),
    ).toBeVisible();

    // A verdict word is refused at validation.
    const other = page.getByTestId("approval-line").nth(1);
    await other.getByLabel(t("approvalForm.columns.difference")).fill("Matériel conforme.");
    await other.getByRole("button", { name: t("approvalForm.validate") }).click();
    await expect(other.getByText(t("approvalForm.errors.verdictWords"))).toBeVisible();

    const fill = page.getByRole("form", { name: t("approvalForm.export.title") });
    await fill.getByLabel(t("approvalForm.export.file")).setInputFiles(blank);
    const download = page.waitForEvent("download");
    await fill.getByRole("button", { name: t("approvalForm.export.button") }).click();
    const path = await (await download).path();
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(readFileSync(path) as unknown as ArrayBuffer);
    const sheet = workbook.getWorksheet("Demande") as ExcelJS.Worksheet;
    expect(sheet.getCell("B3").text).toBe("Fabricant fictif CTA-200");
    expect(sheet.getCell("D6").text).toBe("Débit inférieur de 200 m³/h.");
    expect(sheet.getCell("A6").text).not.toBe("");
    expect(sheet.getCell("A7").text).toBe("");
    expect(sheet.getCell("E6").text).toBe("");
  });
}
