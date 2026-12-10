import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { type Browser, expect, type Page, test } from "@playwright/test";
import { type Locale, translate, translatePlural } from "../../src/i18n";
import { VISA_XLSX } from "../fixtures/expected";
import { CCTP_QUANTIFIED_DOCX } from "../fixtures/requirements";
import { expandMenu } from "./menu";
import { passSecondFactor } from "./second-factor";

// Step 27 of docs/PLAN-v2.md: one scenario through the whole v2 chain, with three accounts.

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

// Em dash of the catalog labels, written as a code point to keep this file ASCII.
const DASH = String.fromCharCode(0x2014);

type Key = Parameters<typeof translate>[1];
type Vars = Record<string, string | number>;
type Credentials = { email: string; password: string; totpSecret?: string };

// Against a deployed server (E2E_BASE_URL, see playwright.config.ts), which refuses sign-up: three
// accounts created by `axr user-add`, as a JSON array of { email, password, totpSecret } in
// E2E_ACCOUNTS. totpSecret is the key the second-factor screen showed at enrolment; an account
// not yet enrolled is enrolled by the run.
const remote = process.env.E2E_BASE_URL !== undefined;
const existing: Credentials[] | undefined = process.env.E2E_ACCOUNTS
  ? JSON.parse(process.env.E2E_ACCOUNTS)
  : undefined;
if (remote && existing?.length !== 3) {
  throw new Error("E2E_BASE_URL needs E2E_ACCOUNTS: a JSON array of three { email, password }");
}

/** Signs in with the given account, or signs up with a fresh e-mail. */
async function signIn(page: Page, locale: Locale, credentials?: Credentials) {
  const t = (key: Key) => translate(locale, key);
  await page.context().clearCookies();
  await page.goto("/login");
  // The language select is enabled once the page is hydrated; before that, a change would be lost.
  const language = page.getByLabel(translate("en", "language.label"));
  await expect(language).toBeEnabled();
  await language.selectOption(locale);
  await expect(page.locator("html")).toHaveAttribute("lang", locale);
  const email = credentials?.email ?? `e2e-${randomUUID()}@example.test`;
  await page.getByLabel(t("auth.email")).fill(email);
  await page.getByLabel(t("auth.password")).fill(credentials?.password ?? `pw-${randomUUID()}`);
  await page
    .getByRole("button", { name: t(credentials ? "auth.signIn" : "auth.signUp"), exact: true })
    .click();
  await passSecondFactor(page, locale, credentials?.totpSecret);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("projects.title"));
  return email;
}

/** An account in its own browser context. */
async function account(browser: Browser, baseURL: string, locale: Locale, index: number) {
  const context = await browser.newContext({ baseURL, ignoreHTTPSErrors: remote });
  const page = await context.newPage();
  const email = await signIn(page, locale, existing?.[index]);
  return { context, page, email };
}

/** Loads a URL and waits for hydration, so that no form is submitted natively. */
async function open(page: Page, url: string, locale: Locale) {
  await page.goto(url);
  await expect(page.getByLabel(translate(locale, "language.label"))).toBeEnabled();
}

for (const locale of ["en", "fr"] as const) {
  test.describe(`demonstrator (${locale})`, () => {
    test("requirements, checks, workflow, change impact, as-of reading, audit chain", async ({
      browser,
    }, testInfo) => {
      test.setTimeout(300_000);
      const t = (key: Key, vars?: Vars) => translate(locale, key, vars);
      const baseURL = String(testInfo.project.use.baseURL);

      // Three accounts: A owns the project, B checks, C approves. B and C sign up first.
      const a = await account(browser, baseURL, locale, 0);
      const b = await account(browser, baseURL, locale, 1);
      const c = await account(browser, baseURL, locale, 2);
      try {
        const page = a.page;

        // 1. A creates a project and imports the quantified specification.
        await page
          .getByLabel(t("projects.name"))
          .fill(`E2E demonstrator ${randomUUID().slice(0, 8)}`);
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

        // A proposes requirements and validates the one on the main ducts (3 m/s).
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
        const requirementsUrl = `${projectUrl}/requirements`;
        const requirementButton = () =>
          page
            .getByRole("navigation", { name: t("requirements.list") })
            .getByRole("button")
            .filter({ hasText: "gaines principales" })
            .first();
        const requirementForm = page.getByRole("form", { name: t("requirements.fields.text") });
        await requirementButton().click();
        await expect(page.getByTestId("count-validated")).toHaveText("0");
        await requirementForm
          .getByRole("button", { name: t("requirements.validate"), exact: true })
          .click();
        await expect(page.getByTestId("count-validated")).toHaveText(/^[1-9]/);
        await expect(requirementButton()).toContainText(t("requirements.version", { version: 1 }));

        // A grants the checker role to B and the approver role to C in the project's settings.
        await open(page, `${projectUrl}/settings`, locale);
        const members = page.getByRole("region", { name: t("workflow.members") });
        const grant = async (email: string, role: "checker" | "approver") => {
          await members.getByLabel(t("workflow.email")).fill(email);
          await members
            .getByLabel(t("workflow.role"))
            .selectOption({ label: t(`workflow.roles.${role}`) });
          await members.getByRole("button", { name: t("workflow.grant"), exact: true }).click();
          await expect(members.getByRole("listitem").filter({ hasText: email })).toContainText(
            t(`workflow.roles.${role}`),
          );
        };
        await grant(b.email, "checker");
        await grant(c.email, "approver");

        // 2. A opens Checks, adds a deliverable and a check on the validated requirement.
        await expandMenu(page, { name: t("checks.open") });
        await page.getByRole("link", { name: t("checks.open") }).click();
        await expect(
          page.getByRole("heading", { level: 1, name: t("checks.title") }),
        ).toBeVisible();
        const checksUrl = `${projectUrl}/checks`;
        const deliverable = "Air note";
        await page.getByLabel(t("checks.deliverableTitle")).fill(deliverable);
        await page.getByRole("button", { name: t("checks.addDeliverable") }).click();
        const sectionOf = (p: Page) => p.getByRole("region", { name: deliverable, exact: true });
        const section = sectionOf(page);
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

        const enter = async (name: "flow" | "area", value: string, unit: string) => {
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
        };
        const validate = async (name: "flow" | "area") => {
          await check
            .getByRole("button", {
              name: `${t("checks.validate")} ${t(`checks.inputs.${name}`)}`,
              exact: true,
            })
            .click();
          await expect(
            check.getByTestId(`input-${name}`).getByText(t("checks.status.validated")),
          ).toBeVisible();
        };
        const run = () => check.getByRole("button", { name: t("checks.run"), exact: true }).click();

        // 2000 m3/h through 0.18 m2 is above 3 m/s: violated, with a refuted proof.
        await enter("flow", "2000", "m3/h");
        await enter("area", "0,18", "m2");
        await validate("flow");
        await validate("area");
        await run();
        await expect(check.getByTestId("check-state")).toHaveText(t("checks.states.violated"), {
          timeout: 60_000,
        });
        await expect(check.getByTestId("check-assurance")).toContainText(
          t("checks.assurance.formal_proof"),
        );
        await expect(check.getByTestId("check-proof")).toContainText("refuted");

        // A submits revision A.
        const workflowOf = (p: Page) =>
          sectionOf(p).getByRole("region", { name: t("workflow.title") });
        const revisionOf = (p: Page, label: string) =>
          workflowOf(p).locator(`li[aria-label="${t("workflow.revision")} ${label}"]`);
        const submit = async (label: string) => {
          await workflowOf(page).getByLabel(t("workflow.revisionLabel")).fill(label);
          await workflowOf(page)
            .getByRole("button", { name: t("workflow.submit") })
            .click();
          await expect(revisionOf(page, label).getByTestId("revision-stage")).toHaveText(
            t("workflow.stages.checking"),
          );
        };
        await submit("A");

        // 3. B reads the same page: revision A awaits the check; B returns it with a reason.
        await open(b.page, checksUrl, locale);
        const revisionA = revisionOf(b.page, "A");
        await expect(revisionA.getByTestId("revision-stage")).toHaveText(
          t("workflow.stages.checking"),
        );
        await revisionA
          .getByRole("textbox", { name: t("workflow.reason") })
          .fill("Air velocity is above the bound: correct the duct section.");
        await revisionA.getByRole("button", { name: t("workflow.return"), exact: true }).click();
        await expect(revisionA.getByTestId("revision-stage")).toHaveText(
          t("workflow.stages.returned"),
        );

        // 4. A corrects the section to 0.20 m2, validates it and runs again: 25/9 m/s, proved.
        await open(page, checksUrl, locale);
        await expect(revisionOf(page, "A").getByTestId("revision-stage")).toHaveText(
          t("workflow.stages.returned"),
        );
        await enter("area", "0,20", "m2");
        await validate("area");
        await run();
        await expect(check.getByTestId("check-state")).toHaveText(t("checks.states.satisfied"), {
          timeout: 60_000,
        });
        await expect(check.getByTestId("check-assurance")).toContainText(
          t("checks.assurance.formal_proof"),
        );
        await expect(check.getByTestId("check-value")).toContainText("25/9");
        await expect(check.getByTestId("check-proof")).toContainText("proved");
        await submit("B");

        // 5. B validates revision B, C approves it.
        await b.page.reload();
        await expect(b.page.getByLabel(t("language.label"))).toBeEnabled();
        const revisionBByB = revisionOf(b.page, "B");
        await expect(revisionBByB.getByTestId("revision-stage")).toHaveText(
          t("workflow.stages.checking"),
        );
        await revisionBByB
          .getByRole("textbox", { name: t("workflow.reason") })
          .fill("Result and inputs read: the section was corrected.");
        await revisionBByB
          .getByRole("button", { name: t("workflow.validate"), exact: true })
          .click();
        await expect(revisionBByB.getByTestId("revision-stage")).toHaveText(
          t("workflow.stages.approval"),
        );

        await open(c.page, checksUrl, locale);
        const revisionBByC = revisionOf(c.page, "B");
        await expect(revisionBByC.getByTestId("revision-stage")).toHaveText(
          t("workflow.stages.approval"),
        );
        await revisionBByC
          .getByRole("textbox", { name: t("workflow.reason") })
          .fill("Approved on the checked result.");
        await revisionBByC
          .getByRole("button", { name: t("workflow.approve"), exact: true })
          .click();
        await expect(revisionBByC.getByTestId("revision-stage")).toHaveText(
          t("workflow.stages.approved"),
        );
        const approvedAt = new Date().toISOString();
        await page.waitForTimeout(1_500);

        // 6. A imports the client review sheet and runs the assessment.
        await open(page, projectUrl, locale);
        await page.getByLabel(t("comments.file")).setInputFiles(fixture(VISA_XLSX.file));
        await expect(page.getByLabel(t("comments.sheet"), { exact: true })).toHaveValue(
          VISA_XLSX.commentSheet,
        );
        await page.getByRole("button", { name: t("comments.import") }).click();
        await expect(page.getByRole("heading", { level: 3, name: VISA_XLSX.file })).toBeVisible();
        await expandMenu(page, { name: t("review.open"), exact: true });
        await page.getByRole("link", { name: t("review.open"), exact: true }).click();
        await expect(
          page.getByRole("heading", { level: 1, name: t("review.title") }),
        ).toBeVisible();
        const comments = page.getByRole("navigation", { name: t("review.listLabel") });
        const total = VISA_XLSX.commentCount;
        await expect(comments.getByRole("listitem")).toHaveCount(total);
        await page
          .getByRole("button", {
            name: translatePlural(locale, "review.assess", total),
            exact: true,
          })
          .click();
        await expect(comments.getByText(t("review.status.notAssessed"))).not.toHaveCount(total);

        // 7. A changes the requirement threshold to 2.5: the check is to revalidate.
        await open(page, requirementsUrl, locale);
        await requirementButton().click();
        await requirementForm.getByLabel(t("requirements.fields.threshold")).fill("2,5");
        await requirementForm
          .getByRole("button", { name: t("requirements.validate"), exact: true })
          .click();
        await expect(requirementButton()).toContainText(t("requirements.version", { version: 2 }));
        await open(page, checksUrl, locale);
        await expect(
          sectionOf(page).getByRole("article", { name: "Duct G3" }).getByTestId("check-revalidate"),
        ).toBeVisible();

        // 8. The dashboard counts one item to revalidate and lists it.
        await open(page, `${projectUrl}/dashboard`, locale);
        const figure = page.getByTestId("figure-to_revalidate-check");
        await expect(figure.locator("span").last()).toHaveText("1");
        await figure.click();
        await expect(page.getByTestId("dashboard-list")).toContainText("Duct G3");

        // 9. Reading as of the approval: the check was satisfied and revision B approved.
        await open(page, `${checksUrl}?asOf=${encodeURIComponent(approvedAt)}`, locale);
        await expect(page.getByTestId("as-of-checks")).toContainText(
          `Duct G3: ${t("checks.states.satisfied")}`,
        );
        await expect(page.getByTestId("as-of-decisions")).toContainText(
          `${t("workflow.revision")} B: ${t("workflow.stages.approved")}`,
        );

        // 10. The audit chain verifies. Locally only: `pnpm audit:verify` reads the local database;
        // a deployed server's chain is checked after the run with `pnpm audit:pull` (docs/DEPLOY.md).
        if (remote) return;
        const stdout = execFileSync("pnpm", ["-s", "audit:verify"], {
          env: { ...process.env },
          encoding: "utf8",
        });
        expect(stdout).toContain("audit chain verified");
      } finally {
        await Promise.all([a.context.close(), b.context.close(), c.context.close()]);
      }
    });
  });
}
