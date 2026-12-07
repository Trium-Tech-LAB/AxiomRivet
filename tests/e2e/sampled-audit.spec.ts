import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { expect, type Page, test } from "@playwright/test";
import { type Locale, translate, translatePlural } from "../../src/i18n";
import { CCTP_QUANTIFIED_DOCX } from "../fixtures/requirements";
import { expandMenu } from "./menu";
import { passSecondFactor } from "./second-factor";

const fixture = (name: string) =>
  fileURLToPath(new URL(`../fixtures/files/${name}`, import.meta.url));

const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** A catalog message turned into a regular expression, each `{name}` placeholder matching a number. */
const messagePattern = (text: string) =>
  new RegExp(
    text
      .split(/\{\w+\}/)
      .map(escapeRegex)
      .join("\\d+"),
  );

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
  test.describe(`sampled audit (${locale})`, () => {
    test("draw a sample of model proposals and record a verdict on each item", async ({ page }) => {
      test.setTimeout(240_000);
      const t = (key: Parameters<typeof translate>[1], vars?: Record<string, string | number>) =>
        translate(locale, key, vars);

      await signUp(page, locale);
      await page.getByLabel(t("projects.name")).fill(`E2E ${randomUUID().slice(0, 8)}`);
      await page.getByRole("button", { name: t("projects.create") }).click();
      await page
        .getByLabel(t("specification.file"))
        .setInputFiles(fixture(CCTP_QUANTIFIED_DOCX.file));
      await page.getByRole("button", { name: t("specification.import"), exact: true }).click();
      await expect(
        page.getByRole("status").filter({
          hasText: messagePattern(
            translatePlural(locale, "specification.imported", 2).replace("2", "{count}"),
          ),
        }),
      ).toBeVisible();

      // 1. Results to audit: requirement proposals of the simulated model.
      await expandMenu(page, { name: t("requirements.open") });
      await page.getByRole("link", { name: t("requirements.open") }).click();
      await page.getByRole("button", { name: t("requirements.propose") }).click();
      const proposals = page.getByRole("navigation", { name: t("requirements.list") });
      await expect(proposals.getByRole("button").first()).toBeVisible({ timeout: 60_000 });

      // 2. The administrator (the project's creator) draws a sample over today.
      await page.goBack();
      await expandMenu(page, { name: t("sampledAudit.open") });
      await page.getByRole("link", { name: t("sampledAudit.open") }).click();
      await expect(
        page.getByRole("heading", { level: 1, name: t("sampledAudit.title") }),
      ).toBeVisible();
      await expect(page.getByText(t("sampledAudit.none"))).toBeVisible();
      // No seed field: the database draws it. "From" left empty: since the project was created.
      await expect(page.getByLabel(/seed|graine/i)).toHaveCount(0);
      await page.getByRole("button", { name: t("sampledAudit.draw") }).click();
      const campaigns = page.getByRole("navigation", { name: t("sampledAudit.campaigns") });
      await expect(campaigns.getByRole("link")).toHaveCount(1);

      // 3. Each drawn result shows as displayed, with its indicative label, and takes a verdict.
      const items = page
        .getByRole("region", { name: t("sampledAudit.items") })
        .getByRole("article");
      await expect(items.first()).toBeVisible();
      const drawn = await items.count();
      expect(drawn).toBeGreaterThanOrEqual(2);
      // No rate before the review is complete.
      await expect(page.getByTestId("audit-estimate")).toContainText(
        t("sampledAudit.incomplete", { reviewed: 0, drawn }),
      );
      const progress = page.getByTestId("audit-progress");
      const verdicts = ["agreed", "missed", "wrong"] as const;
      for (let n = 0; n < drawn; n++) {
        const item = items.nth(n);
        await expect(item.getByTestId("audit-indicative")).toHaveText(
          t("validation.featureIndicative"),
        );
        await expect(item.getByTestId("audit-verdict")).toHaveText(t("sampledAudit.notReviewed"));
        const verdict = verdicts[n % 3] ?? "agreed";
        await item.getByRole("button", { name: t(`sampledAudit.verdicts.${verdict}`) }).click();
        await expect(item.getByTestId("audit-verdict")).toHaveText(
          t(`sampledAudit.verdicts.${verdict}`),
        );
        await expect(progress).toContainText(
          t("sampledAudit.progress", {
            reviewed: n + 1,
            drawn,
            agreed: Math.ceil((n + 1) / 3),
            wrong: Math.floor((n + 1) / 3),
            missed: Math.floor((n + 2) / 3),
          }),
        );
      }

      // 4. The estimate: every drawn item reviewed, so a false-alarm rate for the feature's
      //    findings, and counts only on its "all" line.
      const estimate = page.getByTestId("audit-estimate");
      await expect(estimate).toContainText("requirement_proposal");
      await expect(estimate).toContainText(t("sampledAudit.strata.finding"));
      await expect(estimate).toContainText(t("sampledAudit.measures.false_alarm"));
      await expect(estimate).not.toContainText(t("sampledAudit.notAvailable"));
    });
  });
}
