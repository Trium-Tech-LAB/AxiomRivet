import { expect, type Page, test } from "@playwright/test";
import { type Locale, translate } from "../../src/i18n";
import { suggestionsProject } from "../db/suggestions-setup";
import { passSecondFactor } from "./second-factor";

// R22a: on the "Linked documents" screen, a person sees the links suggested for a note with their
// evidence, switches the tag source off and on, confirms one (it becomes a link) and rejects one
// (it is gone); nothing is linked before that.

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
  test(`suggested links: evidence, tag source, confirm and reject (${locale})`, async ({
    page,
  }) => {
    test.setTimeout(240_000);
    const t = (key: Parameters<typeof translate>[1], values?: Record<string, string | number>) =>
      translate(locale, key, values);
    const project = await suggestionsProject();

    await signIn(page, locale, project.owner);
    await page.goto(`/projects/${project.projectId}/links?entry=${project.entries["note-cvc"]}`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("links.title"));
    const panel = page.getByTestId("link-suggestions");
    await expect(panel.getByTestId("suggestions-indicative")).toHaveText(
      t("links.suggestions.indicative"),
    );
    await expect(panel.getByTestId("tag-source")).toContainText(
      t("links.suggestions.tags.on", { withTags: 2, drawings: 3 }),
    );
    const items = panel.getByTestId("link-suggestion");
    await expect(items).toHaveCount(3);
    const drawing = items.filter({ hasText: "PLN-CVC-101" });
    await expect(drawing).toContainText(t("links.kinds.sizes"));
    await expect(drawing.getByTestId("suggestion-evidence")).toHaveCount(3);
    await expect(drawing).toContainText(t("links.suggestions.sources.tag"));
    await expect(page.getByTestId("entry-link")).toHaveCount(0);

    // The person switches the tag source off: the drawing keeps only its reference.
    await panel.getByRole("link", { name: t("links.suggestions.tags.switchOff") }).click();
    // The suggestions are computed again on the server: slower on a shared CI runner.
    await expect(panel.getByTestId("tag-source")).toContainText(
      t("links.suggestions.tags.switchedOff"),
      { timeout: 20_000 },
    );
    await expect(drawing.getByTestId("suggestion-evidence")).toHaveCount(1);
    await panel.getByRole("link", { name: t("links.suggestions.tags.switchOn") }).click();
    await expect(drawing.getByTestId("suggestion-evidence")).toHaveCount(3);

    // Confirmed: it becomes a link from a suggestion. Rejected: it is gone, and no link is made.
    await drawing.getByRole("button", { name: t("links.suggestions.confirm") }).click();
    const link = page.getByTestId("entry-link");
    await expect(link).toHaveCount(1);
    await expect(link).toContainText("PLN-CVC-101");
    await expect(link).toContainText(t("links.origins.suggestion"));
    await expect(items).toHaveCount(2);
    await items
      .filter({ hasText: "LST-CVC-501" })
      .getByRole("button", { name: t("links.suggestions.reject") })
      .click();
    await expect(items).toHaveCount(1);
    await expect(link).toHaveCount(1);
    await page.reload();
    await expect(page.getByTestId("link-suggestion")).toHaveCount(1);
  });
}
