import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { expect, type Page, test } from "@playwright/test";
import { type Locale, translate } from "../../src/i18n";
import { TECHNICAL_NOTE_DOCX } from "../fixtures/english";
import { expandMenu } from "./menu";
import { passSecondFactor } from "./second-factor";

// R16 (step 62): a piece in English is detected as such at import, shown with its language,
// found by the search screen with English terms, and its language is corrected by a person.

const fixture = (name: string) =>
  fileURLToPath(new URL(`../fixtures/files/${name}`, import.meta.url));

async function signUp(page: Page, locale: Locale) {
  await page.context().clearCookies();
  await page.goto("/login");
  const t = (key: Parameters<typeof translate>[1]) => translate(locale, key);
  const language = page.getByLabel(translate("en", "language.label"));
  await expect(language).toBeEnabled();
  await language.selectOption(locale);
  await expect(page.locator("html")).toHaveAttribute("lang", locale);
  await page.getByLabel(t("auth.email")).fill(`e2e-${randomUUID()}@example.test`);
  await page.getByLabel(t("auth.password")).fill(`pw-${randomUUID()}`);
  await page.getByRole("button", { name: t("auth.signUp") }).click();
  await passSecondFactor(page, locale);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("projects.title"));
}

for (const locale of ["en", "fr"] as const) {
  test(`a technical note in English (${locale})`, async ({ page }) => {
    test.setTimeout(180_000);
    const t = (key: Parameters<typeof translate>[1], values?: Record<string, string | number>) =>
      translate(locale, key, values);
    await signUp(page, locale);
    await page.getByLabel(t("projects.name")).fill(`E2E ${randomUUID().slice(0, 8)}`);
    await page.getByRole("button", { name: t("projects.create") }).click();
    const panel = page.getByRole("region", { name: t("specification.title") });
    await expect(panel).toBeVisible();
    const project = page.url();
    await panel
      .getByLabel(t("specification.file"))
      .setInputFiles(fixture(TECHNICAL_NOTE_DOCX.file));
    await panel.getByLabel(t("specification.kind")).selectOption("technical_note");
    await panel.getByRole("button", { name: t("specification.import"), exact: true }).click();
    await expect(
      panel.getByRole("heading", { level: 3, name: TECHNICAL_NOTE_DOCX.file }),
    ).toContainText(t("documentLanguages.english"));

    // Found with English terms, through English stemming.
    await expandMenu(page, { name: t("search.open") });
    await page.getByRole("link", { name: t("search.open") }).click();
    const box = page.getByRole("searchbox", { name: t("search.query") });
    await box.fill("fan rate");
    await box.press("Enter");
    const hits = page.getByRole("list", { name: t("search.title") }).getByRole("listitem");
    // In hybrid mode (CI runs the suite again with SEARCH_MODE=hybrid) the vector index adds the
    // nearest fragments after the full-text hit.
    if (process.env.SEARCH_MODE === "hybrid")
      await expect.poll(() => hits.count()).toBeGreaterThanOrEqual(1);
    else await expect(hits).toHaveCount(1);
    await expect(hits.first()).toContainText(TECHNICAL_NOTE_DOCX.passage);

    // A person corrects the language on the contract screen.
    await page.goto(project);
    await expandMenu(page, { name: t("contract.open") });
    await page.getByRole("link", { name: t("contract.open") }).click();
    const select = page.getByLabel(t("contract.languageOf", { file: TECHNICAL_NOTE_DOCX.file }));
    await expect(select).toHaveValue("english");
    const piece = page.getByRole("row", { name: new RegExp(TECHNICAL_NOTE_DOCX.file) });
    const save = piece.getByRole("button", { name: t("contract.save") });
    // A choice made before the page is hydrated is lost: choose again until the button shows.
    await expect(async () => {
      await select.selectOption("english");
      await select.selectOption("french");
      await expect(save).toBeVisible({ timeout: 2_000 });
    }).toPass();
    await save.click();
    await expect(piece.getByRole("button", { name: t("contract.save") })).toHaveCount(0);
    await page.reload();
    await expect(select).toHaveValue("french");
  });
}
