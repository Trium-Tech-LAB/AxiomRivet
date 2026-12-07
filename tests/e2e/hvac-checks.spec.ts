// 0.9: a check with list inputs (supply and extract flows of a zone) and a smoke control check on a
// required class, from the requirement to the displayed result, in both languages. Fabricated
// values only.
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { type Locale, translate, translatePlural } from "../../src/i18n";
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
  test.describe(`HVAC and smoke control checks (${locale})`, () => {
    test("a balance on list inputs, then a smoke control class shown as possible gaps only", async ({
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

      // 1. Two requirements, decided by a person: an overpressure of at least 10 % on one
      //    proposal, a required class on another.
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
      await decision.getByLabel(t("requirements.fields.text")).fill("Zone overpressure");
      await decision.getByLabel(t("requirements.fields.kind")).selectOption("ratio");
      await decision.getByLabel(t("requirements.fields.comparator")).selectOption("ge");
      await decision.getByLabel(t("requirements.fields.threshold")).fill("10");
      await decision.getByLabel(t("requirements.fields.unit")).fill("%");
      await decision.getByRole("button", { name: t("requirements.validate") }).click();
      await expect(page.getByTestId("count-validated")).toHaveText("1");

      await proposals.getByRole("button").nth(1).click();
      await page
        .getByRole("form", { name: t("requirements.fields.text") })
        .getByLabel(t("requirements.fields.text"))
        .fill("Smoke fan class");
      const classForm = page.getByRole("form", { name: t("requirements.classTitle") });
      await classForm.getByLabel(t("requirements.classRequired")).fill("F300");
      await classForm.getByLabel(t("requirements.classScale")).fill("F200, F300, F400");
      await classForm.getByRole("button", { name: t("requirements.classValidate") }).click();
      await expect(page.getByTestId("requirement-class")).toHaveText(
        t("requirements.classShown", { required: "F300" }),
      );
      await expect(page.getByTestId("count-validated")).toHaveText("2");

      // 2. A balance check: one supply and one extract flow, each added as a list item.
      await page.goBack();
      await expandMenu(page, { name: t("checks.open") });
      await page.getByRole("link", { name: t("checks.open") }).click();
      const title = `Note ${randomUUID().slice(0, 8)}`;
      await page.getByLabel(t("checks.deliverableTitle")).fill(title);
      await page.getByRole("button", { name: t("checks.addDeliverable") }).click();
      const section = page.getByRole("region", { name: title });
      const addCheck = async (requirement: string, rule: string, object: string) => {
        const select = section.getByLabel(t("checks.requirement"));
        const option = select.locator("option").filter({ hasText: requirement });
        await select.selectOption((await option.first().getAttribute("value")) ?? "");
        await section.getByLabel(t("checks.rule")).selectOption({ label: rule });
        await section.getByLabel(t("checks.object")).fill(object);
        await section.getByRole("button", { name: t("checks.addCheck") }).click();
        const card = section.getByRole("article", { name: object });
        await expect(card).toBeVisible();
        return card;
      };
      const enter = async (card: Locator, name: string, label: string, value: string[]) => {
        const row = card.getByTestId(`input-${name}`);
        if (value.length === 1)
          await row
            .getByLabel(`${label} — ${t("checks.label")}`, { exact: true })
            .fill(value[0] ?? "");
        else {
          await row
            .getByLabel(`${label} — ${t("checks.value")}`, { exact: true })
            .fill(value[0] ?? "");
          await row
            .getByLabel(`${label} — ${t("checks.unit")}`, { exact: true })
            .fill(value[1] ?? "");
        }
        await row.getByRole("button", { name: new RegExp(`— ${escapeRegex(label)}$`) }).click();
        await expect(row.getByText(t("checks.status.proposed"))).toBeVisible();
        await card
          .getByRole("button", { name: `${t("checks.validate")} ${label}`, exact: true })
          .click();
        await expect(row.getByText(t("checks.status.validated"))).toBeVisible();
      };
      const item = (name: Parameters<typeof translate>[1], n: number) =>
        t("checks.item", { name: t(name), n });

      const balance = await addCheck(
        "Zone overpressure",
        t("checks.rules.supply_extract_overpressure"),
        "Zone Z1",
      );
      await enter(balance, "supply.1", item("checks.inputs.supply", 1), ["1100", "m3/h"]);
      await enter(balance, "extract.1", item("checks.inputs.extract", 1), ["1000", "m3/h"]);
      // After an item is entered, the next one is offered.
      await expect(balance.getByTestId("input-supply.2")).toBeVisible();
      await balance.getByRole("button", { name: t("checks.run"), exact: true }).click();
      await expect(balance.getByTestId("check-state")).toHaveText(t("checks.states.satisfied"), {
        timeout: 60_000,
      });
      await expect(balance.getByTestId("check-assurance")).toContainText(
        t("checks.assurance.formal_proof"),
      );
      await expect(balance.getByTestId("check-validation")).toHaveText(
        t("validation.ruleIndicative"),
      );
      // A ventilation check alone brings no fire safety statement.
      await expect(section.getByTestId("fire-safety")).toHaveCount(0);

      // 3. Smoke control: the statement on screen, the full text one action away, a class below
      //    the required one shown as a possible gap, one above it never shown.
      const below = await addCheck(
        "Smoke fan class",
        t("checks.rules.smoke_class_match"),
        "Fan F-1",
      );
      const bar = section.getByTestId("fire-safety");
      await expect(bar).toContainText(t("checks.fireSafetyLine"));
      await expect(bar.getByText(t("validation.fireSafety"))).toBeHidden();
      await bar.getByText(t("checks.fireSafetyMore")).click();
      await expect(bar.getByText(t("validation.fireSafety"))).toBeVisible();
      await expect(below.getByTestId("required-class")).toContainText("F300");
      const component = item("checks.inputs.stated_class", 1);
      await enter(below, "stated_class.1", component, ["F200"]);
      await below.getByRole("button", { name: t("checks.run"), exact: true }).click();
      await expect(below.getByTestId("check-state")).toHaveText(t("checks.states.possible_gap"), {
        timeout: 60_000,
      });
      await expect(below.getByTestId("check-validation")).toHaveText(
        t("validation.ruleIndicative"),
      );
      await expect(below.getByRole("button", { name: t("feedback.button") })).toBeVisible();

      const above = await addCheck(
        "Smoke fan class",
        t("checks.rules.smoke_class_match"),
        "Fan F-2",
      );
      await enter(above, "stated_class.1", component, ["F400"]);
      await above.getByRole("button", { name: t("checks.run"), exact: true }).click();
      await expect(above.getByTestId("check-state")).toHaveText(
        t("checks.states.not_shown_fire_safety"),
        { timeout: 60_000 },
      );
      await expect(above.getByTestId("check-value")).toHaveCount(0);
      await expect(section.getByTestId("fire-safety-counts")).toContainText(
        t("checks.possibleGaps", { count: 1 }),
      );
      await expect(section.getByTestId("fire-safety-counts")).toContainText(
        t("checks.notShown", { count: 1 }),
      );
    });
  });
}
