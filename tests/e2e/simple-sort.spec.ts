import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import ExcelJS from "exceljs";
import { type Locale, translate, translatePlural } from "../../src/i18n";
import { piece } from "../db/access-setup";
import { newUser } from "../db/helpers";
import { importReturn, must } from "../db/register-setup";
import { issuedLink, join } from "./join";
import { passSecondFactor } from "./second-factor";
import { unexplained } from "./tour-help";

// The client's remarks sorted one at a time in the simple interface (docs/UI-SIMPLE.md): the
// To do card opens the first remark, the model proposes replies on request, a person corrects
// one, meets the verdict-word refusal, rejects one, validates the last, then exports the response
// sheet from the end of the list. Fabricated texts only; the simulated model cites the CCTP.

test.skip(process.env.E2E_BASE_URL !== undefined, "seeds accounts and reads the local database");

type Who = { email: string; password: string; secret: string };
type Key = Parameters<typeof translate>[1];

const CCTP =
  "Ventilation du batiment.\nLe debit d'air neuf de la centrale de traitement d'air est de 3000 m3/h en occupation.";
const REMARKS = [
  "Preciser le debit d'air neuf de la centrale de traitement d'air en occupation.",
  "Indiquer le debit d'air neuf de la centrale pour le batiment B.",
  "Joindre la fiche du debit d'air neuf de la centrale de traitement d'air.",
];
const CORRECTED = "Le debit d'air neuf est fixe par l'article 1 du CCTP a 3000 m3/h.";

async function signIn(page: Page, locale: Locale, who: Who) {
  const t = (key: Key) => translate(locale, key);
  await page.context().clearCookies();
  await page.goto("/login");
  const language = page.getByLabel(translate("en", "language.label"));
  // Enabled once hydrated; the first run after a server start can take a while.
  await expect(language).toBeEnabled({ timeout: 30_000 });
  await language.selectOption(locale);
  await expect(page.locator("html")).toHaveAttribute("lang", locale);
  await page.getByLabel(t("auth.email")).fill(who.email);
  await page.getByLabel(t("auth.password")).fill(who.password);
  await page.getByRole("button", { name: t("auth.signIn"), exact: true }).click();
  await passSecondFactor(page, locale, who.secret);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("projects.title"));
}

/** WCAG 2.1 A and AA rules on the whole page, on a desktop and on a phone: no violation. */
async function expectAccessible(page: Page) {
  // Colours are checked as they settle: a button just enabled fades in from half opacity, and a
  // check that lands mid-fade reads a contrast nobody sees.
  await page.addStyleTag({
    content: "*, *::before, *::after { transition: none !important; animation: none !important; }",
  });
  for (const size of [
    { width: 390, height: 844 },
    { width: 1280, height: 800 },
  ]) {
    await page.setViewportSize(size);
    const { violations } = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();
    expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(" ")}`)).toEqual([]);
  }
}

test("a person sorts the client's remarks one at a time and exports the sheet (fr)", async ({
  page,
}) => {
  test.setTimeout(300_000);
  const locale = "fr" as const;
  const t = (key: Key, values?: Record<string, string | number>) => translate(locale, key, values);
  const owner = await newUser();
  const { id: projectId } = await must(
    owner.db
      .from("project")
      .insert({ name: `E2E ${randomUUID().slice(0, 8)}` })
      .select("id")
      .single(),
  );
  await piece(owner.db, projectId, "cctp", [], CCTP);
  await importReturn(owner.db, projectId, "NDC-SORT-01", "A", null, REMARKS);
  const pref = await owner.db
    .from("person_preference")
    .upsert({ ui_mode: "simple" }, { onConflict: "user_id" });
  if (pref.error) throw new Error(pref.error.message);
  await signIn(page, locale, owner);

  // To do: the remarks to sort open the first one, without a proposal yet.
  await page.goto(`/projects/${projectId}/today`);
  const card = page.getByTestId("simple-card-sort");
  await expect(card).toContainText(translatePlural(locale, "simple.today.sort.title", 3));
  await card.getByRole("link", { name: t("simple.today.sort.action") }).click();
  const sort = page.getByTestId("simple-sort");
  await expect(sort).toBeVisible();
  await expect(sort.getByTestId("simple-queue-position")).toHaveText(
    t("simple.queue.position", { index: 1, total: 3 }),
  );
  await expect(sort.getByTestId("simple-sort-remark")).toHaveText(REMARKS[0] as string);
  await expect(sort).toContainText(t("simple.sort.noProposal"));
  await expect(sort).toContainText(translatePlural(locale, "simple.sort.toAssess", 3));
  await page.waitForLoadState("networkidle");
  expect(await unexplained(page)).toEqual([]);

  // The model proposes; nothing is decided by it.
  await sort.getByTestId("simple-sort-assess").click();
  const validate = sort.getByTestId("simple-sort-validate");
  await expect(validate).toBeVisible({ timeout: 60_000 });
  await expect(sort.getByTestId("simple-sort-assess")).toHaveCount(0);
  await expect(validate).toHaveText(t("review.validate"));
  await expect(sort.getByTestId("simple-indicative")).toBeVisible();
  // Two answers, never one: each axis is its own group of choices.
  const merit = sort.getByRole("group", { name: t("review.technicalMerit") });
  const contract = sort.getByRole("group", { name: t("review.contractStatus") });
  await expect(
    merit.getByRole("radio", { name: t("assessment.technicalMerit.justified"), exact: true }),
  ).toBeChecked();
  await expect(
    contract.getByRole("radio", { name: t("assessment.contractStatus.in_scope"), exact: true }),
  ).toBeChecked();
  await page.waitForLoadState("networkidle");
  expect(await unexplained(page)).toEqual([]);
  await expectAccessible(page);

  // Reporting a problem on the proposal decides nothing: the remark stays where it was.
  await sort.getByRole("button", { name: t("feedback.button") }).click();
  const report = sort.getByRole("form", { name: t("feedback.title") });
  await report.getByRole("radio").first().check();
  await report.getByRole("button", { name: t("feedback.send") }).click();
  await expect(report).toHaveCount(0);
  await expect(sort.getByTestId("simple-queue-position")).toHaveText(
    t("simple.queue.position", { index: 1, total: 3 }),
  );
  await expect(sort.getByTestId("simple-recorded")).toHaveText("");

  // A reply that states a verdict is refused: nothing recorded, the text stays as typed.
  const reply = sort.getByTestId("simple-sort-reply");
  await reply.fill("Le debit est conforme au CCTP.");
  await expect(validate).toHaveText(t("review.correctAndValidate"));
  await validate.click();
  await expect(sort.getByTestId("verdict-words")).toBeVisible();
  await expect(reply).toHaveValue("Le debit est conforme au CCTP.");
  await expect(sort.getByTestId("simple-queue-position")).toHaveText(
    t("simple.queue.position", { index: 1, total: 3 }),
  );

  // Corrected on both an axis and the reply, then validated: the next remark takes its place.
  await contract
    .getByRole("radio", {
      name: t("assessment.contractStatus.potentially_out_of_scope"),
      exact: true,
    })
    .check();
  await reply.fill(CORRECTED);
  await validate.click();
  await expect(sort.getByTestId("simple-recorded")).toHaveText(t("simple.queue.recorded"));
  await expect(sort.getByTestId("simple-queue-position")).toHaveText(
    t("simple.queue.position", { index: 1, total: 2 }),
  );
  await expect(sort.getByTestId("simple-sort-remark")).toHaveText(REMARKS[1] as string);
  // The next remark starts from its own proposal, never from the text typed for the last one.
  await expect(reply).not.toHaveValue(CORRECTED);

  // Rejected, then the last one validated as proposed.
  await sort.getByTestId("simple-sort-reject").click();
  await expect(sort.getByTestId("simple-queue-position")).toHaveText(
    t("simple.queue.position", { index: 1, total: 1 }),
  );
  await expect(sort.getByTestId("simple-sort-remark")).toHaveText(REMARKS[2] as string);
  await sort.getByTestId("simple-sort-validate").click();

  // The end of the list: the response sheet is exported from here.
  const done = page.getByTestId("simple-queue-done");
  await expect(done).toContainText(t("simple.sort.none"));
  await page.waitForLoadState("networkidle");
  expect(await unexplained(page)).toEqual([]);
  await expectAccessible(page);
  const download = page.waitForEvent("download");
  await done.getByRole("button", { name: t("export.button") }).click();
  const file = await (await download).path();
  const book = new ExcelJS.Workbook();
  await book.xlsx.load((await readFile(file)) as unknown as ArrayBuffer);
  const cells: string[] = [];
  book.eachSheet((sheet) =>
    sheet.eachRow((row) =>
      row.eachCell((cell) => {
        cells.push(String(cell.value ?? ""));
      }),
    ),
  );
  expect(cells.some((c) => c.includes(CORRECTED))).toBe(true);

  // To do has no remark left to sort, and links to the remarks for the next export.
  await page.goto(`/projects/${projectId}/today`);
  await expect(page.getByTestId("simple-card-sort")).toHaveCount(0);
  await page
    .getByTestId("simple-project-links")
    .getByRole("link", { name: t("simple.today.project.remarks") })
    .click();
  await expect(page.getByTestId("simple-queue-done")).toBeVisible();

  // The complete screen stays one link away.
  await page.getByRole("link", { name: t("simple.sort.full") }).click();
  await expect(page.getByRole("heading", { level: 1, name: t("review.title") })).toBeVisible();
});

test("a reader reads the remarks and decides nothing (fr)", async ({ page }) => {
  test.setTimeout(300_000);
  const locale = "fr" as const;
  const t = (key: Key, values?: Record<string, string | number>) => translate(locale, key, values);
  const owner = await newUser();
  const { id: projectId } = await must(
    owner.db
      .from("project")
      .insert({ name: `E2E ${randomUUID().slice(0, 8)}` })
      .select("id")
      .single(),
  );
  await piece(owner.db, projectId, "cctp", [], CCTP);
  await importReturn(owner.db, projectId, "NDC-SORT-02", "A", null, REMARKS.slice(0, 1));
  const pref = await owner.db
    .from("person_preference")
    .upsert({ ui_mode: "simple" }, { onConflict: "user_id" });
  if (pref.error) throw new Error(pref.error.message);
  await signIn(page, locale, owner);

  // The lead invites a reader from the team screen.
  await page.goto(`/projects/${projectId}/parties`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("simple.team.title"));
  // Typed once the page is hydrated: before that, the form would be sent natively.
  await page.waitForLoadState("networkidle");
  const invite = page.getByTestId("simple-team-invite");
  const reader = `e2e-${randomUUID()}@example.test`;
  await invite.getByLabel(t("parties.email")).fill(reader);
  await invite.getByRole("radio", { name: t("workflow.readerOption") }).check();
  await invite.getByRole("button", { name: t("simple.team.send") }).click();
  const { link } = await issuedLink(invite, locale, reader);

  // The reader joins and switches to the simple interface.
  await join(page, locale, link);
  await page.goto("/settings/appearance");
  await page.getByRole("radio", { name: t("appearance.uis.simple") }).check();
  await expect(page.locator("[data-interface=simple]")).toBeVisible();

  // No remark to sort in To do, and on the remarks' address: the remark, read-only.
  await page.goto(`/projects/${projectId}/today`);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByTestId("simple-card-sort")).toHaveCount(0);
  await page.goto(`/projects/${projectId}/review`);
  const sort = page.getByTestId("simple-sort");
  await expect(sort.getByTestId("simple-sort-remark")).toHaveText(REMARKS[0] as string);
  await expect(sort.getByTestId("simple-sort-read-only")).toHaveText(t("simple.sort.readOnly"));
  await expect(sort.getByTestId("simple-sort-validate")).toHaveCount(0);
  await expect(sort.getByTestId("simple-sort-assess")).toHaveCount(0);
  await expect(sort.getByTestId("simple-sort-export")).toHaveCount(0);
  await expect(sort).not.toContainText(t("simple.sort.noProposal"));
  await page.waitForLoadState("networkidle");
  expect(await unexplained(page)).toEqual([]);
});
