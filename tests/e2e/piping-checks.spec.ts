// 1.6 (R73): the pump's pressure against a network on a piping deliverable, from the requirement to
// the displayed result, in both languages. Fabricated values only: a pump in metres of water column,
// a section, a plain pressure. Piping is not fire safety: the result carries the indicative label.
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
  test.describe(`Piping checks (${locale})`, () => {
    test("a pump in mCE against a network, proved and shown as indicative", async ({ page }) => {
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

      // 1. A reserve of at least 10 kPa of the pump over the network, decided by a person.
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
      await decision.getByLabel(t("requirements.fields.text")).fill("Pump reserve");
      await decision.getByLabel(t("requirements.fields.kind")).selectOption("pressure");
      await decision.getByLabel(t("requirements.fields.comparator")).selectOption("ge");
      await decision.getByLabel(t("requirements.fields.threshold")).fill("10");
      await decision.getByLabel(t("requirements.fields.unit")).fill("kPa");
      await decision.getByRole("button", { name: t("requirements.validate") }).click();
      await expect(page.getByTestId("count-validated")).toHaveText("1");

      // 2. The pump check, under the piping group.
      await page.goBack();
      await expandMenu(page, { name: t("checks.open") });
      await page.getByRole("link", { name: t("checks.open") }).click();
      const title = `Pump ${randomUUID().slice(0, 8)}`;
      await page.getByLabel(t("checks.deliverableTitle")).fill(title);
      await page.getByRole("button", { name: t("checks.addDeliverable") }).click();
      const section = page.getByRole("region", { name: title });
      await expect(
        section.locator(`optgroup[label="${t("checks.ruleGroups.piping")}"] option`),
      ).toHaveText([
        t("checks.rules.transported_power_vs_emitters"),
        t("checks.rules.pump_pressure_vs_network"),
        t("checks.rules.expansion_vessel"),
        t("checks.rules.domestic_simultaneity"),
        t("checks.rules.gravity_flow"),
        t("checks.rules.insulation_heat_loss_consistency"),
        t("checks.rules.valve_pressure_drop_consistency"),
      ]);
      const select = section.getByLabel(t("checks.requirement"));
      const option = select.locator("option").filter({ hasText: "Pump reserve" });
      await select.selectOption((await option.first().getAttribute("value")) ?? "");
      await section
        .getByLabel(t("checks.rule"))
        .selectOption({ label: t("checks.rules.pump_pressure_vs_network") });
      await section.getByLabel(t("checks.object")).fill("Pump P1");
      await section.getByRole("button", { name: t("checks.addCheck") }).click();
      const card = section.getByRole("article", { name: "Pump P1" });
      await expect(card).toBeVisible();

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
      // Network: 180 m x 220 Pa/m = 39 600 Pa and a component of 25 kPa, 64 600 Pa; plus the reserve
      // of 10 kPa, 74 600 Pa <= 8 mCE = 78 453,2 Pa.
      await enter(card, "pump_available", "8", "mCE");
      await enter(card, "section.1.loss_per_m", "220", "Pa/m");
      await enter(card, "section.1.length", "180", "m");
      await enter(card, "component.1", "25", "kPa");
      await card.getByRole("button", { name: t("checks.run"), exact: true }).click();
      await expect(card.getByTestId("check-state")).toHaveText(t("checks.states.satisfied"), {
        timeout: 60_000,
      });
      await expect(card.getByTestId("check-assurance")).toContainText(
        t("checks.assurance.formal_proof"),
      );
      await expect(card.getByTestId("check-validation")).toHaveText(t("validation.ruleIndicative"));
      await expect(card.getByRole("button", { name: t("feedback.button") })).toBeVisible();
      // Piping is not fire safety: no fire safety statement.
      await expect(section.getByTestId("fire-safety")).toHaveCount(0);
    });
  });
}
