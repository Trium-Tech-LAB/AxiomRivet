// 1.3 (R50, R51): a power balance and a link of the cable sizing chain on an electrical deliverable, from the requirement to the displayed
// result, in both languages. Fabricated values only: loads in kW, a transformer in kVA.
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
  test.describe(`Electrical power checks (${locale})`, () => {
    test("a power balance in kVA against loads in kW, proved and shown as indicative", async ({
      page,
    }) => {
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

      // 1. A power reserve of at least 20 %, decided by a person.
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
      await decision.getByLabel(t("requirements.fields.text")).fill("Transformer reserve");
      await decision.getByLabel(t("requirements.fields.kind")).selectOption("ratio");
      await decision.getByLabel(t("requirements.fields.comparator")).selectOption("ge");
      await decision.getByLabel(t("requirements.fields.threshold")).fill("20");
      await decision.getByLabel(t("requirements.fields.unit")).fill("%");
      await decision.getByRole("button", { name: t("requirements.validate") }).click();
      await expect(page.getByTestId("count-validated")).toHaveText("1");

      // 2. The power balance check, under its own group.
      await page.goBack();
      await expandMenu(page, { name: t("checks.open") });
      await page.getByRole("link", { name: t("checks.open") }).click();
      const title = `Power balance ${randomUUID().slice(0, 8)}`;
      await page.getByLabel(t("checks.deliverableTitle")).fill(title);
      await page.getByRole("button", { name: t("checks.addDeliverable") }).click();
      const section = page.getByRole("region", { name: title });
      await expect(
        section.locator(`optgroup[label="${t("checks.ruleGroups.electrical_power")}"] option`),
      ).toHaveText([
        t("checks.rules.power_balance"),
        t("checks.rules.device_rating_vs_design_current"),
        t("checks.rules.permissible_current_vs_device"),
        t("checks.rules.voltage_drop"),
        t("checks.rules.breaking_capacity_vs_short_circuit"),
        t("checks.rules.breaking_capacity_vs_impedance"),
        t("checks.rules.emergency_illuminance"),
        t("checks.rules.cumulated_voltage_drop"),
        t("checks.rules.conductor_thermal_withstand"),
        t("checks.rules.conductor_section_vs_table"),
      ]);
      const select = section.getByLabel(t("checks.requirement"));
      const option = select.locator("option").filter({ hasText: "Transformer reserve" });
      await select.selectOption((await option.first().getAttribute("value")) ?? "");
      await section
        .getByLabel(t("checks.rule"))
        .selectOption({ label: t("checks.rules.power_balance") });
      await section.getByLabel(t("checks.object")).fill("TGBT");
      await section.getByRole("button", { name: t("checks.addCheck") }).click();
      const card = section.getByRole("article", { name: "TGBT" });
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
      // 200 kW x 0,8 x 0,9 = 144 kW; / 0,8 = 180 kVA; x 1,2 = 216 kVA <= 250 kVA.
      await enter(card, "source.1", "250", "kVA");
      await enter(card, "consumer.1.power", "200", "kW");
      await enter(card, "consumer.1.utilisation", "0,8", "1");
      await enter(card, "consumer.1.simultaneity", "0,9", "1");
      await enter(card, "power_factor", "0,8", "1");
      await card.getByRole("button", { name: t("checks.run"), exact: true }).click();
      await expect(card.getByTestId("check-state")).toHaveText(t("checks.states.satisfied"), {
        timeout: 60_000,
      });
      await expect(card.getByTestId("check-assurance")).toContainText(
        t("checks.assurance.formal_proof"),
      );
      await expect(card.getByTestId("check-validation")).toHaveText(t("validation.ruleIndicative"));
      await expect(card.getByRole("button", { name: t("feedback.button") })).toBeVisible();
      await expect(section.getByTestId("fire-safety")).toHaveCount(0);

      // 3. The first link of the cable sizing chain (R51), on the same 20 % reserve:
      //    52 A x 1,2 = 62,4 A <= 63 A.
      await select.selectOption((await option.first().getAttribute("value")) ?? "");
      await section
        .getByLabel(t("checks.rule"))
        .selectOption({ label: t("checks.rules.device_rating_vs_design_current") });
      await section.getByLabel(t("checks.object")).fill("Circuit C1");
      await section.getByRole("button", { name: t("checks.addCheck") }).click();
      const circuit = section.getByRole("article", { name: "Circuit C1" });
      await expect(circuit).toBeVisible();
      await enter(circuit, "device_rating", "63", "A");
      await enter(circuit, "design_current", "52", "A");
      await circuit.getByRole("button", { name: t("checks.run"), exact: true }).click();
      await expect(circuit.getByTestId("check-state")).toHaveText(t("checks.states.satisfied"), {
        timeout: 60_000,
      });
      await expect(circuit.getByTestId("check-assurance")).toContainText(
        t("checks.assurance.formal_proof"),
      );

      // 4. The voltage drop, version 2 (audit of 1.7): one reference voltage named by its nature,
      //    the two shown as one of the two and never as optional, no bare "voltage" asked. A
      //    maximum of 1,7 %, decided by a person.
      await expandMenu(page, { name: t("requirements.open") });
      await page.getByRole("link", { name: t("requirements.open") }).click();
      await proposals.getByRole("button").nth(1).click();
      await decision.getByLabel(t("requirements.fields.text")).fill("Feeder voltage drop");
      await decision.getByLabel(t("requirements.fields.kind")).selectOption("ratio");
      await decision.getByLabel(t("requirements.fields.comparator")).selectOption("le");
      await decision.getByLabel(t("requirements.fields.threshold")).fill("1,7");
      await decision.getByLabel(t("requirements.fields.unit")).fill("%");
      await decision.getByRole("button", { name: t("requirements.validate") }).click();
      await expect(page.getByTestId("count-validated")).toHaveText("2");
      await expandMenu(page, { name: t("checks.open") });
      await page.getByRole("link", { name: t("checks.open") }).click();
      const drop = select.locator("option").filter({ hasText: "Feeder voltage drop" });
      await select.selectOption((await drop.first().getAttribute("value")) ?? "");
      await section
        .getByLabel(t("checks.rule"))
        .selectOption({ label: t("checks.rules.voltage_drop") });
      await section.getByLabel(t("checks.object")).fill("Feeder F1");
      await section.getByRole("button", { name: t("checks.addCheck") }).click();
      const feeder = section.getByRole("article", { name: "Feeder F1" });
      await expect(feeder).toBeVisible();
      for (const name of ["phase_to_neutral_voltage", "line_voltage"]) {
        const row = feeder.getByTestId(`input-${name}`);
        await expect(row).toContainText(inputLabel(t, name));
        await expect(row).toContainText(`(${t("checks.oneOf")})`);
      }
      await expect(feeder.getByTestId("input-voltage")).toHaveCount(0);
      // 100 A over 50 m of 25 mm2, three-phase, between phases: 1,732 x 3,84 V = 6,651 V, 1,663 %
      // of 400 V. Version 1 showed 0,96 % for the same entries.
      await enter(feeder, "phase_factor", "1", "1");
      await enter(feeder, "current", "100", "A");
      await enter(feeder, "length", "50", "m");
      await enter(feeder, "cross_section", "25", "mm2");
      await enter(feeder, "resistivity", "0,0225", "ohm.mm2/m");
      await enter(feeder, "reactance", "0,08", "mohm/m");
      await enter(feeder, "power_factor", "0,8", "1");
      await enter(feeder, "line_voltage", "400", "V");
      await feeder.getByRole("button", { name: t("checks.run"), exact: true }).click();
      await expect(feeder.getByTestId("check-state")).toHaveText(t("checks.states.satisfied"), {
        timeout: 60_000,
      });
      await expect(feeder.getByTestId("check-assurance")).toContainText(
        t("checks.assurance.formal_proof"),
      );
      await expect(feeder).toContainText("0.01663");
    });
  });
}
