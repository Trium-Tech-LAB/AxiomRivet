import { randomUUID } from "node:crypto";
import { expect, type Page, test } from "@playwright/test";
import ExcelJS from "exceljs";
import { translatePlural } from "../../src/i18n";
import { en, type Messages } from "../../src/i18n/en";
import { fr } from "../../src/i18n/fr";
import { buildTemplate, TEMPLATE } from "../fixtures/reply-sheet";
import { expandMenu } from "./menu";
import { passSecondFactor } from "./second-factor";

const REPLY = "Le débit d'air neuf est porté à 1 200 m3/h.";
const FILE = "visa-indA.xlsx";
const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

async function start(page: Page, locale: "en" | "fr", c: Messages) {
  await page.context().clearCookies();
  await page.goto("/login");
  // The language select is enabled once the page is hydrated.
  await expect(page.getByLabel(en.language.label)).toBeEnabled();
  await page.getByLabel(en.language.label).selectOption(locale);
  await expect(page.getByLabel(c.language.label)).toBeEnabled();
  await page.getByLabel(c.auth.email).fill(`e2e-${randomUUID()}@example.test`);
  await page.getByLabel(c.auth.password).fill(`pw-${randomUUID()}`);
  await page.getByRole("button", { name: c.auth.signUp }).click();
  await passSecondFactor(page, locale);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(c.projects.title);
  await page.getByLabel(c.projects.name).fill(`E2E ${randomUUID().slice(0, 8)}`);
  await page.getByRole("button", { name: c.projects.create }).click();
  await expect(page.getByRole("heading", { level: 2, name: c.replySheet.title })).toBeVisible();
}

for (const [locale, c] of [
  ["en", en],
  ["fr", fr],
] as const) {
  test(`template, mapping, validation and export into the project manager's sheet (${locale})`, async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const buffer = Buffer.from(await buildTemplate());
    await start(page, locale, c);

    // The project manager's return, imported as remarks.
    await page.getByLabel(c.comments.file).setInputFiles({ name: FILE, mimeType: XLSX, buffer });
    await expect(page.getByLabel(c.comments.columns.comment, { exact: true })).toHaveValue(
      TEMPLATE.commentColumn,
    );
    await page.getByRole("button", { name: c.comments.import }).click();
    await expect(page.getByRole("heading", { level: 3, name: FILE })).toBeVisible();

    // The template, mapped once.
    await page
      .getByLabel(c.replySheet.template)
      .setInputFiles({ name: FILE, mimeType: XLSX, buffer });
    await page.getByLabel(c.comments.sheet, { exact: true }).selectOption(TEMPLATE.sheet);
    await page
      .getByLabel(c.replySheet.columns.reply, { exact: true })
      .selectOption(TEMPLATE.columns.reply.column);
    await page
      .getByLabel(c.replySheet.columns.date, { exact: true })
      .selectOption(TEMPLATE.columns.date.column);
    await page.getByLabel(c.replySheet.unvalidated).selectOption("marked");
    await page.getByRole("button", { name: c.replySheet.save }).click();
    await expect(page.getByRole("status").filter({ hasText: c.replySheet.saved })).toBeVisible();

    // One reply validated by a person.
    await expandMenu(page, { name: c.review.open, exact: true });
    await page.getByRole("link", { name: c.review.open, exact: true }).click();
    const remarks = Object.values(TEMPLATE.remarks);
    await page
      .getByRole("button", {
        name: translatePlural(locale, "review.assess", remarks.length),
        exact: true,
      })
      .click();
    const list = page.getByRole("navigation", { name: c.review.listLabel });
    await expect(list.getByText(c.review.status.notAssessed)).toHaveCount(0);
    await list.getByRole("listitem").filter({ hasText: TEMPLATE.remarks[3] }).click();
    const proposal = page.getByRole("complementary", { name: c.review.proposalLabel });
    const reply = proposal.getByLabel(c.review.reply, { exact: true });
    await reply.fill(REPLY);
    await reply.press("Control+Enter");
    await expect(list.getByRole("listitem").filter({ hasText: TEMPLATE.remarks[3] })).toContainText(
      c.review.status.validated,
    );

    // Export into the sheet.
    await expandMenu(page, { name: c.nav.project, exact: true });
    await page.getByRole("link", { name: c.nav.project, exact: true }).click();
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: c.replySheet.fill.replace("{file}", FILE) }).click();
    const file = await (await download).path();
    await expect(page.getByTestId("replies-written")).toHaveText("1");
    await expect(page.getByTestId("replies-unvalidated")).toHaveText(String(remarks.length - 1));
    expect((await download).suggestedFilename()).toBe(`visa-indA-${c.replySheet.fileSuffix}.xlsx`);

    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(file);
    const sheet = workbook.getWorksheet(TEMPLATE.sheet);
    expect(sheet?.getCell("D3").value).toBe(REPLY);
    expect(String(sheet?.getCell("G3").value)).toMatch(/\d/);
    for (const row of [4, 5, 7, 8])
      expect(sheet?.getCell(`D${row}`).value).toBe(c.export.status.notValidated);
    expect(sheet?.getCell("C3").value).toBe(TEMPLATE.remarks[3]);

    // The remark the export wrote a reply for is still open in the follow-up: proposed as
    // answered, recorded only once the person says the file was sent (audit lot 4).
    const sent = page.getByTestId("replies-sent");
    await expect(sent).toContainText(translatePlural(locale, "followUp.repliesSent.proposal", 1));
    await sent
      .getByRole("button", { name: translatePlural(locale, "followUp.repliesSent.record", 1) })
      .click();
    await expect(sent.getByRole("status")).toHaveText(
      translatePlural(locale, "followUp.repliesSent.recorded", 1),
    );
    // The next export has nothing left to propose.
    const again = page.waitForEvent("download");
    await page.getByRole("button", { name: c.replySheet.fill.replace("{file}", FILE) }).click();
    await again;
    await expect(page.getByTestId("replies-written")).toHaveText("1");
    await expect(page.getByTestId("replies-sent")).toHaveCount(0);
  });
}
