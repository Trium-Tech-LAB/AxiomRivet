import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import ExcelJS from "exceljs";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { type Locale, translate, translatePlural } from "../../src/i18n";
import { recordIndexWithFile } from "../../src/lib/execution/import.server";
import { outcome } from "../../src/lib/workflow/workflow";
import { newUser } from "../db/helpers";
import { deposit, event, must, newEntry } from "../db/register-setup";
import { passSecondFactor } from "./second-factor";

// R102 (Done when): in both languages, an index marked deposited whose title block carries
// another index is listed and the deposit stands, and the transmittal slip lists exactly the
// selected indices.

async function drawing(titleBlock: string) {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  pdf.addPage([842, 595]).drawText(titleBlock, { x: 500, y: 60, size: 10, font });
  return new Uint8Array(await pdf.save());
}

async function seed() {
  const [owner, checker, approver] = await Promise.all([newUser(), newUser(), newUser()]);
  const project = await must(
    owner.db
      .from("project")
      .insert({ name: `E2E ${randomUUID().slice(0, 8)}` })
      .select("id")
      .single(),
  );
  const projectId = project.id;
  for (const [who, role] of [
    [checker, "checker"],
    [approver, "approver"],
  ] as const)
    await must(
      owner.db.rpc("grant_role", { p_project_id: projectId, p_email: who.email, p_role: role }),
    );
  const team = { owner, checker, approver };
  // To deposit from the screen: index A, whose title block says B.
  const plan = await newEntry(owner.db, projectId, "CVC-PLN-301", { kind: "drawing" });
  const recorded = await recordIndexWithFile(
    owner.db,
    projectId,
    {
      name: "CVC-PLN-301_IndA.pdf",
      type: "application/pdf",
      bytes: await drawing("Plan de principe CVC-PLN-301 IND B 2026-11-02"),
    },
    { entryId: plan, index: "A" },
    async () => outcome((await event(owner.db, plan, "drafted", { index: "A" })).error),
  );
  if (!recorded.ok) throw new Error(String(recorded.error));
  await must(event(checker.db, plan, "verified"));
  await must(event(approver.db, plan, "approved"));
  // Already deposited, for the slip.
  const other = await newEntry(owner.db, projectId, "CVC-FT-302", { kind: "datasheet" });
  await deposit(team, other, "A");
  return { owner, projectId };
}

async function signIn(
  page: Page,
  locale: Locale,
  who: { email: string; password: string; secret: string },
) {
  const t = (key: Parameters<typeof translate>[1]) => translate(locale, key);
  await page.context().clearCookies();
  await page.goto("/login");
  const language = page.getByLabel(translate("en", "language.label"));
  await expect(language).toBeEnabled();
  await language.selectOption(locale);
  await expect(page.locator("html")).toHaveAttribute("lang", locale);
  await page.getByLabel(t("auth.email")).fill(who.email);
  await page.getByLabel(t("auth.password")).fill(who.password);
  await page.getByRole("button", { name: t("auth.signIn"), exact: true }).click();
  await passSecondFactor(page, locale, who.secret);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("projects.title"));
}

for (const locale of ["en", "fr"] as const) {
  test(`deposit check and transmittal slip (${locale})`, async ({ page }) => {
    test.setTimeout(180_000);
    const t = (key: Parameters<typeof translate>[1], vars?: Record<string, string | number>) =>
      translate(locale, key, vars);
    const { owner, projectId } = await seed();
    await signIn(page, locale, owner);
    await page.goto(`/projects/${projectId}/register`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("register.title"));

    // The deposit goes through; the title block's other index is listed beside it.
    const row = page.getByTestId("entry-CVC-PLN-301");
    await row.getByRole("button", { name: t("register.actions.deposit") }).click();
    await expect(row.getByTestId("form-check-findings")).toHaveText(
      t("depositCheck.titleBlock.indexDiffers", {
        file: "CVC-PLN-301_IndA.pdf",
        code: "CVC-PLN-301",
        index: "A",
        found: "B",
      }),
    );
    await expect(row.getByTestId("step")).toHaveText(t("register.steps.visa"));

    // The slip of one selected index: exactly that one.
    await page.getByRole("link", { name: t("transmittal.title") }).click();
    const panel = page.getByRole("region", { name: t("transmittal.title") });
    await expect(panel.getByRole("checkbox")).toHaveCount(2);
    await panel.getByRole("checkbox").first().check();
    await expect(panel.getByRole("checkbox").first()).toBeChecked();
    const download = page.waitForEvent("download");
    await panel
      .getByRole("button", { name: translatePlural(locale, "transmittal.button", 1) })
      .click();
    const path = await (await download).path();
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(readFileSync(path).buffer as ArrayBuffer);
    const sheet = workbook.worksheets[0];
    expect(sheet?.name).toBe(t("transmittal.sheet"));
    expect(sheet?.getRow(1).getCell(1).text).toBe(t("transmittal.columns.code"));
    expect(sheet?.rowCount).toBe(2);
    expect(["CVC-PLN-301", "CVC-FT-302"]).toContain(sheet?.getRow(2).getCell(1).text);
  });
}
