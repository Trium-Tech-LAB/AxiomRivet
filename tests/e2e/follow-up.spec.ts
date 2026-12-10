import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import ExcelJS from "exceljs";
import { type Locale, translate } from "../../src/i18n";
import { findBannedWords } from "../../src/i18n/banned-words";
import { en, type Messages } from "../../src/i18n/en";
import { fr } from "../../src/i18n/fr";
import { newUser } from "../db/helpers";
import { passSecondFactor } from "./second-factor";

// R37 (step 47 of docs/PLAN-v3.md): a review sheet imported with its work package and due date
// columns mapped, a remark assigned, due dates set, statuses recorded with their source, and the
// response sheet exported with the follow-up columns. Fabricated sheet, written by the test.

test.skip(process.env.E2E_BASE_URL !== undefined, "seeds accounts and reads the local database");

type User = Awaited<ReturnType<typeof newUser>>;

const FIRST = "Preciser les debits de soufflage de la CTA du niveau 2.";
const SECOND = "Coter les gaines de reprise du hall.";

/** A fabricated review sheet: item mark, work package, remark, due date (a date cell, a text). */
async function reviewSheet(): Promise<string> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Visa");
  // A title block above the headers: the form starts from the row that names the remarks, and
  // a person may pick another (audit lot 4).
  sheet.addRow(["Fiche de suivi"]);
  sheet.addRow(["Projet", "Tour fabriquee"]);
  sheet.addRow(["Repere", "Lot", "Remarque", "Echeance"]);
  sheet.addRow(["R1", "cvc", FIRST, new Date(Date.UTC(2026, 2, 15))]);
  sheet.addRow(["R2", "XX", SECOND, "fin mars"]);
  const path = join(mkdtempSync(join(tmpdir(), "axr-follow-")), "visa-suivi.xlsx");
  await workbook.xlsx.writeFile(path);
  return path;
}

async function go(page: Page, path: string) {
  await page.goto(path);
  await expect(
    page.getByLabel(en.language.label).or(page.getByLabel(fr.language.label)).first(),
  ).toBeEnabled();
}

async function signIn(page: Page, locale: Locale, c: Messages, who: User) {
  await page.context().clearCookies();
  await page.goto("/login");
  await expect(page.getByLabel(en.language.label)).toBeEnabled();
  await page.getByLabel(en.language.label).selectOption(locale);
  await expect(page.getByLabel(c.language.label)).toBeEnabled();
  await page.getByLabel(c.auth.email).fill(who.email);
  await page.getByLabel(c.auth.password).fill(who.password);
  await page.getByRole("button", { name: c.auth.signIn, exact: true }).click();
  await passSecondFactor(page, locale, who.secret);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(c.projects.title);
}

for (const [locale, c] of [
  ["en", en],
  ["fr", fr],
] as const) {
  test(`remark follow-up: import, assign, due dates, statuses, export (${locale})`, async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const t = (key: Parameters<typeof translate>[1], values?: Record<string, string | number>) =>
      translate(locale, key, values);
    const owner = await newUser();
    const { data: project, error } = await owner.db
      .from("project")
      .insert({ name: `Follow-up ${locale}` })
      .select("id")
      .single();
    if (error) throw new Error(error.message);
    for (const code of ["CVC", "DES"]) {
      const created = await owner.db.rpc("create_work_package", {
        p_project_id: project.id,
        p_code: code,
        p_name: `Lot ${code}`,
        p_trade: "hvac",
      });
      if (created.error) throw new Error(created.error.message);
    }

    // 1. Import the review sheet with the work package and due date columns mapped.
    await signIn(page, locale, c, owner);
    await go(page, `/projects/${project.id}`);
    await page.getByLabel(c.comments.file).setInputFiles(await reviewSheet());
    const mapping = page.getByRole("group", { name: c.comments.mapping });
    await expect(mapping.getByLabel(c.comments.columns.comment, { exact: true })).toHaveValue("C");
    const headerRow = mapping.getByLabel(c.comments.headerRow, { exact: true });
    await expect(headerRow).toHaveValue("3");
    // The line of the title block read as headers offers its own two columns.
    await headerRow.selectOption("2");
    await expect(mapping.getByLabel(c.comments.columns.comment, { exact: true })).toHaveValue("A");
    await headerRow.selectOption("3");
    await expect(mapping.getByLabel(c.comments.columns.comment, { exact: true })).toHaveValue("C");
    await mapping.getByLabel(c.comments.columns.workPackage, { exact: true }).selectOption("B");
    await mapping.getByLabel(c.comments.columns.dueDate, { exact: true }).selectOption("D");
    await page.getByRole("button", { name: c.comments.import }).click();
    await expect(page.getByRole("heading", { level: 3, name: "visa-suivi.xlsx" })).toBeVisible();

    // 2. The follow-up screen: what the sheet gave, and what it said when it named nothing known.
    await go(page, `/projects/${project.id}/follow-up`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(c.followUp.title);
    const first = page.getByRole("listitem", { name: FIRST.slice(0, 80) });
    const second = page.getByRole("listitem", { name: SECOND.slice(0, 80) });
    // Each remark reads as one line; its fields open with "Change".
    await expect(first.getByTestId("follow-due")).toBeVisible();
    for (const card of [first, second])
      await card.getByRole("button", { name: c.followUp.edit, exact: true }).click();
    await expect(first.getByLabel(c.followUp.workPackage, { exact: true })).toHaveValue(/.+/);
    await expect(
      first.getByLabel(c.followUp.workPackage, { exact: true }).locator("option:checked"),
    ).toHaveText("CVC · Lot CVC");
    await expect(first.getByTestId("follow-due")).toHaveText(
      `2026-03-15 · ${c.followUp.dueSource.sheet}`,
    );
    await expect(second.getByText(t("followUp.sheetSaid", { text: "XX" }))).toBeVisible();
    await expect(second.getByText(t("followUp.sheetSaid", { text: "fin mars" }))).toBeVisible();
    await expect(second.getByTestId("follow-due")).toHaveText(c.followUp.noDue);
    await expect(second.getByTestId("follow-status")).toHaveText(c.followUp.status.open);
    await expect(second.getByTestId("follow-recorded")).toHaveText(c.followUp.notRecorded);

    // 3. Assign, set the work package by hand, give a date.
    await first
      .getByLabel(c.followUp.assignee, { exact: true })
      .selectOption({ label: owner.email });
    await expect(first.getByLabel(c.followUp.assignee, { exact: true })).not.toHaveValue("");
    await second
      .getByLabel(c.followUp.workPackage, { exact: true })
      .selectOption({ label: "DES · Lot DES" });
    await expect(
      second.getByLabel(c.followUp.workPackage, { exact: true }).locator("option:checked"),
    ).toHaveText("DES · Lot DES");
    await second.getByLabel(c.followUp.dueOn, { exact: true }).fill("2026-04-30");
    await second.getByRole("button", { name: c.followUp.saveDue }).click();
    await expect(second.getByTestId("follow-due")).toHaveText(
      `2026-04-30 · ${c.followUp.dueSource.manual}`,
    );
    // The project's default: a delay after the return date, for the remarks without their own.
    const rule = page.getByRole("region", { name: c.followUp.rule.title });
    await rule.getByLabel(c.followUp.rule.delay).check();
    await rule.getByLabel(c.followUp.rule.days).fill("10");
    await rule.getByRole("button", { name: c.followUp.rule.save }).click();
    await expect(rule.getByTestId("due-rule")).toHaveText(
      t("followUp.rule.current.delay", { days: 10 }),
    );
    // An imported sheet is no return with a date: the delay gives no date, and says why.
    await expect(first.getByTestId("follow-due")).toHaveText(
      `${c.followUp.noDue} · ${c.followUp.delayNoReturn}`,
    );
    await expect(second.getByTestId("follow-due")).toContainText(c.followUp.dueSource.manual);

    // 4. Statuses, each recorded by the person with its source.
    await first.getByLabel(c.followUp.newStatus, { exact: true }).selectOption("answered");
    await first.getByLabel(c.followUp.note, { exact: true }).fill("Debits ajoutes a l'indice B.");
    await first.getByRole("button", { name: c.followUp.record }).click();
    await expect(first.getByTestId("follow-status")).toHaveText(c.followUp.status.answered);
    await expect(first.getByTestId("follow-recorded")).toContainText(owner.email);
    await first.getByLabel(c.followUp.newStatus, { exact: true }).selectOption("closed");
    await first.getByLabel(c.followUp.source, { exact: true }).selectOption("review_code");
    await first.getByLabel(c.followUp.reviewCode, { exact: true }).fill("VSO");
    await first.getByRole("button", { name: c.followUp.record }).click();
    await expect(first.getByTestId("follow-status")).toHaveText(c.followUp.status.closed);
    await expect(first.getByTestId("follow-recorded")).toContainText(
      t("followUp.sourceDetail.review_code", { code: "VSO" }),
    );
    // Closed offers only reopening.
    await expect(
      first.getByLabel(c.followUp.newStatus, { exact: true }).locator("option"),
    ).toHaveText([c.followUp.status.reopened]);

    // No verdict word in what the screen itself writes (remark texts are quoted, so left out).
    const own = ((await page.getByRole("main").textContent()) ?? "")
      .split(FIRST)
      .join(" ")
      .split(SECOND)
      .join(" ");
    expect(findBannedWords(own)).toEqual([]);

    // 5. The response sheet carries the follow-up columns.
    const download = page.waitForEvent("download");
    await page.getByRole("main").getByRole("button", { name: c.export.button }).click();
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(await (await download).path());
    const sheet = workbook.getWorksheet(c.export.sheetName);
    if (!sheet) throw new Error("response sheet missing");
    const header = (sheet.getRow(1).values as unknown[]).slice(1);
    const at = (key: keyof Messages["export"]["headers"]) => header.indexOf(c.export.headers[key]);
    for (const key of ["workPackage", "assignee", "dueOn", "dueSource", "followUp"] as const)
      expect(at(key), key).toBeGreaterThanOrEqual(0);
    const rowOf = (text: string) => {
      for (let i = 2; i <= sheet.rowCount; i++) {
        const values = (sheet.getRow(i).values as unknown[]).slice(1);
        if (values[at("comment")] === text) return values;
      }
      throw new Error(`no row for ${text}`);
    };
    const one = rowOf(FIRST);
    expect(one[at("workPackage")]).toBe("CVC");
    expect(one[at("assignee")]).toBe(owner.email);
    expect(one[at("followUp")]).toBe(c.followUp.status.closed);
    expect(one[at("followUpRecorded")]).toBe(
      t("followUp.exportRecorded", {
        who: owner.email,
        date: new Date().toISOString().slice(0, 10),
        source: `${c.followUp.sources.review_code}, VSO`,
      }),
    );
    const two = rowOf(SECOND);
    expect(two[at("workPackage")]).toBe("DES");
    expect(two[at("dueOn")]).toBe("2026-04-30");
    expect(two[at("dueSource")]).toBe(c.followUp.dueSource.manual);
    // No status recorded: the sheet says so rather than "open".
    expect(two[at("followUp")]).toBe(c.followUp.exportNotRecorded);
  });
}
