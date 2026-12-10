// Audit of 1.7, third lot: a person marks a requirement as a fire safety one, its result is no
// longer shown and is to run again, and at approval one signed acknowledgement covers the checks
// on which the tool states nothing. Three accounts, both languages, fabricated values only.
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { type Browser, expect, type Page, test } from "@playwright/test";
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

// Em dash of the catalog labels, written as a code point to keep this file ASCII.
const DASH = String.fromCharCode(0x2014);

type Key = Parameters<typeof translate>[1];

/** A new account in its own browser context. */
async function account(browser: Browser, baseURL: string, locale: Locale) {
  const context = await browser.newContext({ baseURL });
  const page = await context.newPage();
  const t = (key: Key) => translate(locale, key);
  await page.goto("/login");
  const language = page.getByLabel(translate("en", "language.label"));
  await expect(language).toBeEnabled();
  await language.selectOption(locale);
  await expect(page.locator("html")).toHaveAttribute("lang", locale);
  const email = `e2e-${randomUUID()}@example.test`;
  await page.getByLabel(t("auth.email")).fill(email);
  await page.getByLabel(t("auth.password")).fill(`pw-${randomUUID()}`);
  await page.getByRole("button", { name: t("auth.signUp"), exact: true }).click();
  await passSecondFactor(page, locale);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("projects.title"));
  return { context, page, email };
}

/** Loads a URL and waits for hydration, so that no form is submitted natively. */
async function open(page: Page, url: string, locale: Locale) {
  await page.goto(url);
  await expect(page.getByLabel(translate(locale, "language.label"))).toBeEnabled();
}

for (const locale of ["en", "fr"] as const) {
  test.describe(`fire safety by requirement (${locale})`, () => {
    test("a marked requirement hides its result, and one signature acknowledges it at approval", async ({
      browser,
    }, testInfo) => {
      test.setTimeout(300_000);
      const t = (key: Key, vars?: Record<string, string | number>) => translate(locale, key, vars);
      const baseURL = String(testInfo.project.use.baseURL);
      const a = await account(browser, baseURL, locale);
      const b = await account(browser, baseURL, locale);
      const c = await account(browser, baseURL, locale);
      try {
        const page = a.page;
        await page.getByLabel(t("projects.name")).fill(`E2E ${randomUUID().slice(0, 8)}`);
        await page.getByRole("button", { name: t("projects.create") }).click();
        await expect(
          page.getByRole("heading", { level: 2, name: t("specification.title") }),
        ).toBeVisible();
        const projectUrl = new URL(page.url()).pathname;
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

        // 1. A validates the requirement on the main ducts (3 m/s): nothing in it names fire.
        await expandMenu(page, { name: t("requirements.open") });
        await page.getByRole("link", { name: t("requirements.open") }).click();
        await page.getByRole("button", { name: t("requirements.propose") }).click();
        await expect(
          page
            .getByRole("status")
            .filter({ hasText: messagePattern(t("requirements.proposalResult")) }),
        ).toBeVisible({ timeout: 60_000 });
        await page
          .getByRole("navigation", { name: t("requirements.list") })
          .getByRole("button")
          .filter({ hasText: "gaines principales" })
          .first()
          .click();
        await page
          .getByRole("form", { name: t("requirements.fields.text") })
          .getByRole("button", { name: t("requirements.validate"), exact: true })
          .click();
        await expect(page.getByTestId("count-validated")).toHaveText(/^[1-9]/);

        // B checks, C approves: roles granted in the project's settings.
        await open(page, `${projectUrl}/settings`, locale);
        const members = page.getByRole("region", { name: t("workflow.members") });
        for (const [email, role] of [
          [b.email, "checker"],
          [c.email, "approver"],
        ] as const) {
          await members.getByLabel(t("workflow.email")).fill(email);
          await members
            .getByLabel(t("workflow.role"))
            .selectOption({ label: t(`workflow.roles.${role}`) });
          await members.getByRole("button", { name: t("workflow.grant"), exact: true }).click();
          await expect(members.getByRole("listitem").filter({ hasText: email })).toContainText(
            t(`workflow.roles.${role}`),
          );
        }

        // 2. A check on it, run: 25/9 m/s under 3 m/s, shown as it is.
        await expandMenu(page, { name: t("checks.open") });
        await page.getByRole("link", { name: t("checks.open") }).click();
        const checksUrl = `${projectUrl}/checks`;
        const deliverable = "Air note";
        await page.getByLabel(t("checks.deliverableTitle")).fill(deliverable);
        await page.getByRole("button", { name: t("checks.addDeliverable") }).click();
        const sectionOf = (p: Page) => p.getByRole("region", { name: deliverable, exact: true });
        const section = sectionOf(page);
        const requirement = section.getByLabel(t("checks.requirement"));
        const option = requirement.locator("option").filter({ hasText: "gaines principales" });
        await requirement.selectOption((await option.first().getAttribute("value")) ?? "");
        await section
          .getByLabel(t("checks.rule"))
          .selectOption({ label: t("checks.rules.duct_air_velocity_max") });
        await section.getByLabel(t("checks.object")).fill("Duct G3");
        await section.getByRole("button", { name: t("checks.addCheck") }).click();
        const check = section.getByRole("article", { name: "Duct G3" });
        await expect(check).toBeVisible();
        for (const [name, value, unit] of [
          ["flow", "2000", "m3/h"],
          ["area", "0,20", "m2"],
        ] as const) {
          const label = t(`checks.inputs.${name}`);
          const row = check.getByTestId(`input-${name}`);
          await row
            .getByLabel(`${label} ${DASH} ${t("checks.value")}`, { exact: true })
            .fill(value);
          await row.getByLabel(`${label} ${DASH} ${t("checks.unit")}`, { exact: true }).fill(unit);
          await row
            .getByLabel(`${label} ${DASH} ${t("checks.source")}`, { exact: true })
            .selectOption("manual");
          await row.getByRole("button", { name: `${t("checks.enter")} ${DASH} ${label}` }).click();
          await expect(row.getByText(t("checks.status.proposed"))).toBeVisible();
          await check
            .getByRole("button", { name: `${t("checks.validate")} ${label}`, exact: true })
            .click();
          await expect(row.getByText(t("checks.status.validated"))).toBeVisible();
        }
        const run = () => check.getByRole("button", { name: t("checks.run"), exact: true }).click();
        await run();
        await expect(check.getByTestId("check-state")).toHaveText(t("checks.states.satisfied"), {
          timeout: 60_000,
        });
        await expect(check.getByTestId("check-value")).toContainText("25/9");

        // 3. A person says the requirement is a fire safety one: the result recorded before is
        //    to run again and no longer says that it found no gap.
        const mark = check.getByTestId("requirement-fire-safety");
        await mark.getByRole("combobox").selectOption("yes");
        await expect(check.getByTestId("requirement-fire-safety-reason")).toHaveText(
          t("checks.requirementFireSafety.reasons.person"),
        );
        await expect(check.getByTestId("check-state")).toHaveText(
          t("checks.states.not_shown_fire_safety"),
        );
        await expect(check.getByTestId("check-revalidate")).toBeVisible();
        await expect(check).not.toContainText("25/9");
        // Run again: recorded under the fire safety version of its rule, which nobody validated.
        await run();
        // The state reads the same before and after: the run is over when the mark is gone.
        await expect(check.getByTestId("check-revalidate")).toHaveCount(0, { timeout: 60_000 });
        await expect(check.getByTestId("check-state")).toHaveText(
          t("checks.states.not_shown_fire_safety"),
        );
        await expect(check).not.toContainText("25/9");

        // 4. A submits, B validates the check.
        const workflowOf = (p: Page) =>
          sectionOf(p).getByRole("region", { name: t("workflow.title") });
        const revisionOf = (p: Page) =>
          workflowOf(p).locator(`li[aria-label="${t("workflow.revision")} A"]`);
        await workflowOf(page).getByLabel(t("workflow.revisionLabel")).fill("A");
        await workflowOf(page)
          .getByRole("button", { name: t("workflow.submit") })
          .click();
        await expect(revisionOf(page).getByTestId("revision-stage")).toHaveText(
          t("workflow.stages.checking"),
        );
        await open(b.page, checksUrl, locale);
        await revisionOf(b.page)
          .getByRole("textbox", { name: t("workflow.reason") })
          .fill("Inputs read against the note.");
        await revisionOf(b.page)
          .getByRole("button", { name: t("workflow.validate"), exact: true })
          .click();
        await expect(revisionOf(b.page).getByTestId("revision-stage")).toHaveText(
          t("workflow.stages.approval"),
        );
        // The checker is offered no acknowledgement.
        await expect(b.page.getByTestId("fire-safety-acknowledgement")).toHaveCount(0);

        // 5. C cannot approve before signing the list; one signature, then the approval.
        await open(c.page, checksUrl, locale);
        const revision = revisionOf(c.page);
        const acknowledgement = revision.getByTestId("fire-safety-acknowledgement");
        await expect(acknowledgement).toContainText(
          translatePlural(locale, "workflow.acknowledgement.intro", 1),
        );
        await expect(acknowledgement.getByRole("listitem")).toHaveText(["Duct G3"]);
        await revision
          .getByRole("textbox", { name: t("workflow.reason") })
          .fill("Approved on the checked note.");
        await revision.getByRole("button", { name: t("workflow.approve"), exact: true }).click();
        await expect(revision.getByRole("alert")).toHaveText(t("workflow.errors.blocking"));
        await expect(revision.getByTestId("revision-stage")).toHaveText(
          t("workflow.stages.approval"),
        );
        await acknowledgement
          .getByRole("button", { name: t("workflow.acknowledgement.sign"), exact: true })
          .click();
        await expect(acknowledgement).toHaveCount(0);
        await expect(revision).toContainText(`${DASH} ${t("workflow.acknowledged")}`);
        // Nothing of the result is shown to the approver either.
        await expect(revision).toContainText(t("checks.states.not_shown_fire_safety"));
        await expect(revision).not.toContainText(t("checks.states.satisfied"));
        await revision.getByRole("button", { name: t("workflow.approve"), exact: true }).click();
        await expect(revision.getByTestId("revision-stage")).toHaveText(
          t("workflow.stages.approved"),
        );
      } finally {
        await Promise.all([a.context.close(), b.context.close(), c.context.close()]);
      }
    });
  });
}
