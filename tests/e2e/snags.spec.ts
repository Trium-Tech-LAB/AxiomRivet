import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, type Page, test } from "@playwright/test";
import ExcelJS from "exceljs";
import { type Locale, translate } from "../../src/i18n";
import { newUser } from "../db/helpers";
import { must } from "../db/register-setup";
import { passSecondFactor } from "./second-factor";

// R104: the project manager's snag sheet mapped and imported with its count and unread rows
// shown, a snag recorded as cleared by a person, the states written back into a copy of the
// sheet. In English and French. Fabricated sheet.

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

async function sheet() {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("OPR");
  ws.getRow(1).values = ["N°", "Réserve", "Lot", "Échéance", "Statut"];
  ws.getRow(2).values = ["R-1", "Grille de soufflage non fixée", "CVC", "31/01/2027"];
  ws.getRow(3).values = ["R-2", "Calorifuge déchiré", "CVC", "15/01/2027"];
  ws.getRow(4).values = [null, "Ligne sans référence"];
  return Buffer.from(await wb.xlsx.writeBuffer());
}

for (const locale of ["en", "fr"] as const) {
  test(`a snag list is imported, a snag cleared and the states written back (${locale})`, async ({
    page,
  }) => {
    test.setTimeout(240_000);
    const t = (key: Parameters<typeof translate>[1], values?: Record<string, string | number>) =>
      translate(locale, key, values);
    const owner = await newUser();
    const { id: projectId } = await must(
      owner.db
        .from("project")
        .insert({ name: `E2E ${randomUUID().slice(0, 8)}` })
        .select("id")
        .single(),
    );
    await must(
      owner.db.rpc("create_work_package", {
        p_project_id: projectId,
        p_code: "CVC",
        p_name: "HVAC",
        p_trade: "hvac",
      }),
    );

    await signIn(page, locale, owner);
    await page.goto(`/projects/${projectId}/snags`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("snags.title"));
    await expect(page.getByText(t("snags.empty"))).toBeVisible();

    const panel = page.getByRole("region", { name: t("snags.import.title") });
    // Hydrated first: a file chosen before is lost.
    await expect(panel.getByLabel(t("snags.import.file"))).toBeEnabled();
    await panel.getByLabel(t("snags.import.file")).setInputFiles({
      name: "opr.xlsx",
      mimeType: "application/octet-stream",
      buffer: await sheet(),
    });
    await panel.getByLabel(t("snags.import.fields.reference"), { exact: true }).selectOption("A");
    await panel.getByLabel(t("snags.import.fields.description"), { exact: true }).selectOption("B");
    await panel.getByLabel(t("snags.import.fields.workPackage"), { exact: true }).selectOption("C");
    await panel.getByLabel(t("snags.import.fields.due"), { exact: true }).selectOption("D");
    await panel.getByLabel(t("snags.import.fields.status"), { exact: true }).selectOption("E");
    await panel.getByRole("button", { name: t("snags.import.submit") }).click();
    await expect(panel.getByTestId("snag-import-done")).toHaveText(
      t("snags.import.done", { source: 3, read: 2, unread: 1, added: 2, carried: 0, absent: 0 }),
    );
    await expect(page.getByTestId("snag-unread")).toContainText(
      t("snags.list.unreadRow", { row: 4, reason: t("snags.unread.missingReference") }),
    );
    await expect(page.getByTestId("snag")).toHaveCount(2);

    // A person records R-1 as cleared, with its date.
    const r1 = page.getByTestId("snag").filter({ hasText: "R-1" });
    await r1.getByRole("button", { name: t("snags.actions.cleared") }).click();
    await r1.getByRole("button", { name: t("snags.record"), exact: true }).click();
    await expect(r1.getByTestId("snag-state")).toContainText(t("snags.states.cleared"));

    // The states written back into a copy of the sheet: R-1's state cell only.
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: t("snags.writeBack.button") }).click();
    const file = await (await download).path();
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load((await readFile(file)) as unknown as ArrayBuffer);
    const ws = wb.getWorksheet("OPR");
    expect(ws?.getCell("E2").value).toBe(t("snags.states.cleared"));
    expect(ws?.getCell("E3").value ?? null).toBeNull();
    expect(ws?.getCell("B2").value).toBe("Grille de soufflage non fixée");
    await expect(
      page.getByText(t("snags.writeBack.done", { written: 1, untouched: 1 })),
    ).toBeVisible();
  });
}
