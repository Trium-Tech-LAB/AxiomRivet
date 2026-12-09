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
  test.describe(`feedback journey (${locale})`, () => {
    test("report a model proposal and a bug, triage, record the regression test", async ({
      page,
    }) => {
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

      // 1. A model proposal carries its label and a feedback button.
      await expandMenu(page, { name: t("requirements.open") });
      await page.getByRole("link", { name: t("requirements.open") }).click();
      await page.getByRole("button", { name: t("requirements.propose") }).click();
      const proposals = page.getByRole("navigation", { name: t("requirements.list") });
      await expect(proposals.getByRole("button").first()).toBeVisible({ timeout: 60_000 });
      await proposals.getByRole("button").filter({ hasText: "gaines principales" }).first().click();
      await expect(page.getByTestId("requirement-indicative")).toContainText(
        t("validation.featureIndicative"),
      );
      await page.getByRole("button", { name: t("feedback.button") }).click();
      const form = page.getByRole("form", { name: t("feedback.title") });
      await form.getByLabel(t("feedback.categories.wrong")).check();
      await form.getByLabel(t("feedback.comment")).fill("Fabricated: wrong threshold");
      await form.getByRole("button", { name: t("feedback.send") }).click();
      await expect(page.getByRole("status").filter({ hasText: t("feedback.sent") })).toBeVisible();

      // 2. A bug report from the same screen.
      await page.getByRole("button", { name: t("bug.button") }).click();
      await page.getByLabel(t("bug.action")).fill("Proposing requirements");
      await page.getByLabel(t("bug.comment")).fill("Fabricated: the list jumped");
      await page.getByRole("button", { name: t("bug.send") }).click();
      await expect(page.getByRole("status").filter({ hasText: t("bug.sent") })).toBeVisible();

      // 3. The administrator (the project's creator) triages it on the feedback screen.
      await page.goBack();
      // Exact: in French the late returns' link also begins with "Retours" (R95).
      await expandMenu(page, { name: t("feedbackAdmin.open"), exact: true });
      await page.getByRole("link", { name: t("feedbackAdmin.open"), exact: true }).click();
      await expect(
        page.getByRole("heading", { level: 1, name: t("feedbackAdmin.title") }),
      ).toBeVisible();
      const report = page.getByRole("article", {
        name: `${t("feedbackAdmin.kinds.requirement_version")} · ${t("feedback.categories.wrong")}`,
      });
      await expect(report).toContainText("Fabricated: wrong threshold");
      await expect(report.getByTestId("triage-decision")).toHaveText(t("feedbackAdmin.untriaged"));
      await expect(report.getByTestId("feedback-subject")).toContainText(
        t("feedbackAdmin.subject"),
      );
      await expect(page.getByRole("region", { name: t("feedbackAdmin.bugs") })).toContainText(
        "Fabricated: the list jumped",
      );

      await report.getByLabel(t("feedbackAdmin.decision")).selectOption("confirmed");
      await report
        .getByLabel(t("feedbackAdmin.regressionTest"))
        .fill("tests/unit/requirements.test.ts");
      await report.getByLabel(t("feedbackAdmin.commentReviewed")).check();
      await report.getByRole("button", { name: t("feedbackAdmin.record") }).click();
      await expect(report.getByTestId("triage-decision")).toHaveText(
        t("feedbackAdmin.decisions.confirmed"),
      );
      await expect(report.getByTestId("regression-test")).toContainText(
        "tests/unit/requirements.test.ts",
      );
      await expect(report).toContainText(t("feedbackAdmin.reviewed"));
      await expect(page.getByTestId("feedback-counts")).toContainText(
        t("feedbackAdmin.decisions.confirmed"),
      );
    });
  });
}
