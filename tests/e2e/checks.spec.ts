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
function messagePattern(text: string) {
  return new RegExp(
    text
      .split(/\{\w+\}/)
      .map(escapeRegex)
      .join("\\d+"),
  );
}

async function signUp(page: Page, locale: Locale) {
  await page.context().clearCookies();
  await page.goto("/login");
  const t = (key: Parameters<typeof translate>[1]) => translate(locale, key);
  // The language select is enabled once the page is hydrated; before that, a change would be lost.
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

async function createProject(page: Page, locale: Locale) {
  await page.getByLabel(translate(locale, "projects.name")).fill(`E2E ${randomUUID().slice(0, 8)}`);
  await page.getByRole("button", { name: translate(locale, "projects.create") }).click();
  await expect(
    page.getByRole("heading", { level: 2, name: translate(locale, "specification.title") }),
  ).toBeVisible();
}

for (const locale of ["en", "fr"] as const) {
  test.describe(`checks journey (${locale})`, () => {
    test("validate a requirement, validate values, run, read the result", async ({ page }) => {
      test.setTimeout(240_000);
      const t = (key: Parameters<typeof translate>[1], vars?: Record<string, string | number>) =>
        translate(locale, key, vars);

      await signUp(page, locale);
      await createProject(page, locale);

      // 1. Import the quantified specification.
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

      // 2. Propose requirements, validate the one of article 2.1 with the keyboard.
      await expandMenu(page, { name: t("requirements.open") });
      await page.getByRole("link", { name: t("requirements.open") }).click();
      await expect(
        page.getByRole("heading", { level: 1, name: t("requirements.title") }),
      ).toBeVisible();
      await page.getByRole("button", { name: t("requirements.propose") }).click();
      await expect(
        page
          .getByRole("status")
          .filter({ hasText: messagePattern(t("requirements.proposalResult")) }),
      ).toBeVisible({ timeout: 60_000 });
      const proposals = page.getByRole("navigation", { name: t("requirements.list") });
      await proposals.getByRole("button").filter({ hasText: "gaines principales" }).first().click();
      await expect(page.getByTestId("count-validated")).toHaveText("0");
      await page.keyboard.press("v");
      await expect(page.getByTestId("count-validated")).toHaveText(/^[1-9]/);

      // 3. Add a deliverable and a check on the validated requirement.
      await page.goBack();
      await expandMenu(page, { name: t("checks.open") });
      await page.getByRole("link", { name: t("checks.open") }).click();
      await expect(page.getByRole("heading", { level: 1, name: t("checks.title") })).toBeVisible();
      const deliverable = `Deliverable ${randomUUID().slice(0, 8)}`;
      await page.getByLabel(t("checks.deliverableTitle")).fill(deliverable);
      await page.getByRole("button", { name: t("checks.addDeliverable") }).click();
      const section = page.getByRole("region", { name: deliverable });
      await expect(section).toBeVisible();
      const requirement = section.getByLabel(t("checks.requirement"));
      const option = requirement.locator("option").filter({ hasText: "gaines principales" });
      await requirement.selectOption((await option.first().getAttribute("value")) ?? "");
      await section.getByLabel(t("checks.rule")).selectOption({
        label: t("checks.rules.duct_air_velocity_max"),
      });
      await section.getByLabel(t("checks.object")).fill("Duct G3");
      await section.getByRole("button", { name: t("checks.addCheck") }).click();
      const check = section.getByRole("article", { name: "Duct G3" });
      await expect(check).toBeVisible();

      // 4. Enter the values; a run on unvalidated values is refused.
      const enter = async (name: "flow" | "area", value: string, unit: string) => {
        const label = t(`checks.inputs.${name}`);
        const row = check.getByTestId(`input-${name}`);
        await row.getByLabel(`${label} — ${t("checks.value")}`, { exact: true }).fill(value);
        await row.getByLabel(`${label} — ${t("checks.unit")}`, { exact: true }).fill(unit);
        await row
          .getByLabel(`${label} — ${t("checks.source")}`, { exact: true })
          .selectOption("manual");
        await row.getByRole("button", { name: `${t("checks.enter")} — ${label}` }).click();
        await expect(row.getByText(t("checks.status.proposed"))).toBeVisible();
      };
      await enter("flow", "2000", "m3/h");
      await enter("area", "0,20", "m2");

      await check.getByRole("button", { name: t("checks.run") }).click();
      await expect(
        check.getByRole("alert").filter({ hasText: t("checks.errors.notValidated") }),
      ).toBeVisible({ timeout: 60_000 });
      await expect(check.getByTestId("check-state")).toHaveCount(0);

      // Validate both values, then run.
      for (const name of ["flow", "area"] as const) {
        await check
          .getByRole("button", {
            name: `${t("checks.validate")} ${t(`checks.inputs.${name}`)}`,
            exact: true,
          })
          .click();
        await expect(
          check.getByTestId(`input-${name}`).getByText(t("checks.status.validated")),
        ).toBeVisible();
      }
      await check.getByRole("button", { name: t("checks.run"), exact: true }).click();

      // 2000 m3/h through 0.20 m2 is 25/9 m/s, at most 3 m/s.
      await expect(check.getByTestId("check-state")).toHaveText(t("checks.states.satisfied"), {
        timeout: 60_000,
      });
      await expect(check.getByTestId("check-assurance")).toContainText(
        t("checks.assurance.formal_proof"),
      );
      // Next to the assurance, the rule's status: not validated, so the result is indicative.
      await expect(check.getByTestId("check-validation")).toHaveText(
        t("validation.ruleIndicative"),
      );
      await expect(check.getByTestId("check-value")).toContainText("25/9");
      await expect(check.getByTestId("check-proof")).toContainText("proved");
    });
  });
}
