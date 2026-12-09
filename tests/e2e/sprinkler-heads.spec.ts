// R111 (calculation models after the 1.7 audit): the sprinkler demand from the heads in operation,
// from the requirement to the displayed result, in both languages. Fabricated values only. A fire
// safety rule not validated: a demand the design flow covers is never shown, one it does not cover
// is a possible gap.
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { type Locale, translate, translatePlural } from "../../src/i18n";
import { inputLabel } from "../../src/lib/checks/rules";
import { CCTP_QUANTIFIED_DOCX } from "../fixtures/requirements";
import { expandMenu } from "./menu";
import { passSecondFactor } from "./second-factor";

const fixture = (name: string) =>
  fileURLToPath(new URL(`../fixtures/files/${name}`, import.meta.url));

const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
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
  test.describe(`Sprinkler demand from its heads (${locale})`, () => {
    test("covered heads never shown, uncovered heads a possible gap", async ({ page }) => {
      test.setTimeout(300_000);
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

      // 1. The design flow covers the heads in operation, decided by a person.
      await expandMenu(page, { name: t("requirements.open") });
      await page.getByRole("link", { name: t("requirements.open") }).click();
      await page.getByRole("button", { name: t("requirements.propose") }).click();
      await expect(
        page
          .getByRole("status")
          .filter({ hasText: messagePattern(t("requirements.proposalResult")) }),
      ).toBeVisible({ timeout: 60_000 });
      const proposals = page.getByRole("navigation", { name: t("requirements.list") });
      await proposals.getByRole("button").nth(0).click();
      const decision = page.getByRole("form", { name: t("requirements.fields.text") });
      await decision.getByLabel(t("requirements.fields.text")).fill("Heads demand");
      await decision.getByLabel(t("requirements.fields.kind")).selectOption("volume_flow");
      await decision.getByLabel(t("requirements.fields.comparator")).selectOption("ge");
      await decision.getByLabel(t("requirements.fields.threshold")).fill("0");
      await decision.getByLabel(t("requirements.fields.unit")).fill("l/min");
      await decision.getByRole("button", { name: t("requirements.validate") }).click();
      await expect(page.getByTestId("count-validated")).toHaveText("1");

      // 2. Two checks of the rule, under the sprinkler group.
      await page.goBack();
      await expandMenu(page, { name: t("checks.open") });
      await page.getByRole("link", { name: t("checks.open") }).click();
      const title = `Heads ${randomUUID().slice(0, 8)}`;
      await page.getByLabel(t("checks.deliverableTitle")).fill(title);
      await page.getByRole("button", { name: t("checks.addDeliverable") }).click();
      const section = page.getByRole("region", { name: title });
      await expect(
        section.locator(`optgroup[label="${t("checks.ruleGroups.sprinkler")}"] option`).last(),
      ).toHaveText(t("checks.rules.sprinkler_heads_flow"));
      const addCheck = async (object: string) => {
        const select = section.getByLabel(t("checks.requirement"));
        const option = select.locator("option").filter({ hasText: "Heads demand" });
        await select.selectOption((await option.first().getAttribute("value")) ?? "");
        await section
          .getByLabel(t("checks.rule"))
          .selectOption({ label: t("checks.rules.sprinkler_heads_flow") });
        await section.getByLabel(t("checks.object")).fill(object);
        await section.getByRole("button", { name: t("checks.addCheck") }).click();
        const card = section.getByRole("article", { name: object });
        await expect(card).toBeVisible();
        return card;
      };
      const enter = async (target: Locator, name: string, value: string, unit: string) => {
        const label = inputLabel(t, name);
        const row = target.getByTestId(`input-${name}`);
        await row.getByLabel(`${label} — ${t("checks.value")}`, { exact: true }).fill(value);
        await row.getByLabel(`${label} — ${t("checks.unit")}`, { exact: true }).fill(unit);
        await row.getByRole("button", { name: new RegExp(`— ${escapeRegex(label)}$`) }).click();
        await expect(row.getByText(t("checks.status.proposed"))).toBeVisible();
        await target
          .getByRole("button", { name: `${t("checks.validate")} ${label}`, exact: true })
          .click();
        await expect(row.getByText(t("checks.status.validated"))).toBeVisible();
      };
      // 12 heads x 80 l/min + 200 l/min = 1160 l/min <= 1200 l/min; with 14 heads, 1320 l/min.
      const heads = async (card: Locator, count: string) => {
        await enter(card, "design_flow", "1200", "l/min");
        await enter(card, "head_group.1.flow", "80", "l/min");
        await enter(card, "head_group.1.heads", count, "u");
        await enter(card, "allowance.1", "200", "l/min");
        await card.getByRole("button", { name: t("checks.run"), exact: true }).click();
      };
      const covered = await addCheck("Valve set A");
      await heads(covered, "12");
      await expect(covered.getByTestId("check-state")).toHaveText(
        t("checks.states.not_shown_fire_safety"),
        { timeout: 60_000 },
      );
      await expect(covered.getByTestId("check-value")).toHaveCount(0);
      const short = await addCheck("Valve set B");
      await heads(short, "14");
      await expect(short.getByTestId("check-state")).toHaveText(t("checks.states.possible_gap"), {
        timeout: 60_000,
      });
      await expect(short.getByTestId("check-validation")).toHaveText(
        t("validation.ruleIndicative"),
      );
      await expect(short.getByRole("button", { name: t("feedback.button") })).toBeVisible();
      await expect(section.getByTestId("fire-safety")).toContainText(t("checks.fireSafetyLine"));
    });
  });
}
