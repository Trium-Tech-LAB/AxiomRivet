import { expect, type Page, test } from "@playwright/test";
import { type Locale, translate } from "../../src/i18n";
import { tagsProject } from "../db/tags-setup";
import { TAGS_FIXTURE } from "../fixtures/tags";
import { passSecondFactor } from "./second-factor";

// R21: a person sets the tag pattern, reads the fabricated drawing (its scanned page by the local
// OCR), and sees each planted tag listed with its page and the counts; never a verdict.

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
  test(`the tags of a drawing are read and reconciled (${locale})`, async ({ page }) => {
    test.setTimeout(240_000);
    const t = (key: Parameters<typeof translate>[1], values?: Record<string, string | number>) =>
      translate(locale, key, values);
    const project = await tagsProject();

    await signIn(page, locale, project.owner);
    await page.goto(`/projects/${project.projectId}/tags`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("tags.title"));
    await expect(page.getByTestId("tags-indicative")).toHaveText(t("tags.indicative"));

    // A person sets the pattern again, with digits written as the fixture's.
    const form = page.getByRole("region", { name: t("tags.pattern.title") });
    await form.getByLabel(t("tags.pattern.prefixes")).fill("CTA, VEX, DSF");
    await form.getByLabel(t("tags.pattern.digitsMax")).fill("2");
    await form.getByRole("checkbox", { name: t("tags.pattern.names.space") }).check();
    await form.getByRole("button", { name: t("tags.pattern.save") }).click();
    await expect(form.getByRole("status")).toHaveText(t("tags.pattern.saved"));
    await expect(page.getByTestId("tag-pattern")).toContainText("CTA, VEX, DSF");

    const drawing = page.getByRole("listitem", { name: "PLN-CVC-101 A" });
    await expect(drawing).toContainText(t("tags.drawings.notRead"));
    await drawing.getByRole("button", { name: t("tags.drawings.read") }).click();
    await expect(drawing).toContainText(t("tags.drawings.modes.auto"), { timeout: 120_000 });

    const e = TAGS_FIXTURE.expected;
    const counts = page.getByTestId("tag-counts");
    await expect(counts).toContainText(
      t("tags.counts.pages", { pages: 3, text: 1, ocr: 1, unreadable: 1 }),
    );
    await expect(counts).toContainText(
      t("tags.counts.occurrences", { occurrences: 7, matched: 5, misplaced: 1, extra: 1 }),
    );
    await expect(counts).toContainText(
      t("tags.counts.equipment", { equipment: 8, found: 6, missing: 2 }),
    );
    for (const { tag, page: on } of e.extra)
      await expect(page.getByTestId("tags-extra").getByTestId(`tag-${tag}`)).toContainText(
        t("tags.page", { page: on }),
      );
    for (const { tag } of e.misplaced)
      await expect(page.getByTestId("tags-misplaced").getByTestId(`tag-${tag}`)).toContainText(
        t("tags.misplaced.listedFor", { packages: "DES" }),
      );
    for (const tag of e.missing) await expect(page.getByTestId("tags-missing")).toContainText(tag);
    await expect(page.getByTestId("tags-unreadable")).toContainText(
      t("tags.unreadable.reasons.no_text"),
    );

    // The source viewer opens the extra tag at its page.
    await page
      .getByTestId("tags-extra")
      .getByRole("button", { name: t("source.open") })
      .click();
    await expect(page.getByTestId("source-pages")).toContainText("3");
  });
}
