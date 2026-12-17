import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { expect, type Page, test } from "@playwright/test";
import { en } from "../../src/i18n/en";
import { fr } from "../../src/i18n/fr";
import { expandMenu } from "./menu";
import { passSecondFactor } from "./second-factor";

// Gaps of the independent audit of 1.2 (2026-12-06) that are not blocking bugs, on the
// demonstration project, in French as the audit ran them: the "Today" screen of the mockup, the
// demonstration's register, a requirement entered by hand, and actions a role holds back said so
// instead of hidden.

const c = fr;
const root = fileURLToPath(new URL("../../", import.meta.url));

/** Loads the demonstration project into a new account; returns the password printed once. */
function loadDemo(email: string) {
  const out = execFileSync("pnpm", ["exec", "tsx", "scripts/demo-load.ts", "--email", email], {
    cwd: root,
    encoding: "utf8",
    env: { ...process.env, LLM_PROVIDER: "simulated" },
  });
  const password = out.trim().split("\n").at(-1);
  if (!password || password.length < 24) throw new Error("demo-load printed no password");
  return password;
}

async function signIn(page: Page, email: string, password: string) {
  await page.context().clearCookies();
  await page.goto("/login");
  await expect(page.getByLabel(en.language.label)).toBeEnabled();
  await page.getByLabel(en.language.label).selectOption("fr");
  await expect(page.getByLabel(c.language.label)).toBeEnabled();
  await page.getByLabel(c.auth.email).fill(email);
  await page.getByLabel(c.auth.password).fill(password);
  await page.getByRole("button", { name: c.auth.signIn, exact: true }).click();
  await passSecondFactor(page, "fr");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(c.projects.title);
}

/** A click before hydration would be lost: the language select is enabled once hydrated. */
const hydrated = (page: Page) => expect(page.getByLabel(c.language.label).first()).toBeEnabled();

test.skip(process.env.E2E_BASE_URL !== undefined, "loads the demonstration project locally");

test("the demonstration opens on today's work, and held-back actions say which role they need", async ({
  page,
}) => {
  test.setTimeout(300_000);
  const email = `e2e-${randomUUID()}@example.test`;
  await signIn(page, email, loadDemo(email));

  // The demonstration project carries a French name, and its register is filled.
  const project = page.getByRole("main").getByRole("link").first();
  await expect(project).toContainText("Résidence des Tilleuls");
  await project.click();

  // A project opens on "Aujourd'hui".
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(c.today.title);
  await hydrated(page);

  // The project's settings say that nobody grants a role to themself.
  await page
    .getByRole("navigation", { name: c.nav.main })
    .getByRole("link", { name: c.nav.projectSettings, exact: true })
    .click();
  await expect(page.getByTestId("no-self-grant")).toHaveText(c.workflow.noSelfGrant);

  // "Aujourd'hui": one late entry, the ventilation drawing planned three days ago.
  await expandMenu(page, { name: c.today.open, exact: true });
  await page.getByRole("link", { name: c.today.open, exact: true }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(c.today.title);
  await expect(page.getByTestId("today-late")).toContainText("1");
  const todo = page.getByRole("region", { name: c.today.todo });
  await expect(todo.getByText("Note de calcul ventilation", { exact: false })).toBeVisible();
  // The client's remarks that no person decided yet are a line of the list, not a hidden counter.
  await expect(todo.getByTestId("today-to-sort")).toBeVisible();
  // Each entry says what to do next: the ventilation note waits for its check.
  await expect(todo.getByRole("link", { name: c.today.actions.verification })).toBeVisible();

  // Each figure opens the register list it counts.
  await page.getByTestId("today-late").click();
  await expect(page).toHaveURL(/status=late/);
  await expect(page.getByTestId("entry-PLN-CVC-101")).toBeVisible();
  await expect(page.locator('[data-testid^="entry-"]')).toHaveCount(1);

  // Index A of the ventilation note waits for a check. The owner holds the three roles (fewer
  // roles, 2026-12-16): the register offers the check instead of naming the role it waits for.
  await page.goto(page.url().replace(/\?.*$/, ""));
  await hydrated(page);
  const note = page.getByTestId("entry-NDC-CVC-001");
  await expect(note.getByRole("button", { name: c.register.actions.verify })).toBeVisible();
  await expect(note.getByTestId("awaited-role")).toHaveCount(0);

  // Nothing to check yet: the checks screen opens on its first steps, each a link.
  await page.goto(page.url().replace(/\/register.*$/, "/checks"));
  await hydrated(page);
  const firstSteps = page.getByTestId("checks-first-steps");
  await expect(firstSteps.getByRole("link")).toHaveCount(2);
  await page.goBack();
  await hydrated(page);

  // A requirement the model missed, entered by hand on a fragment of the CCTP: it is proposed,
  // and cites the fragment's text.
  await expandMenu(page, { name: c.requirements.open, exact: true });
  await page.getByRole("link", { name: c.requirements.open, exact: true }).click();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  const statement = `Exigence saisie ${randomUUID().slice(0, 6)}`;
  await page.getByRole("button", { name: c.requirements.manual.open }).first().click();
  const form = page.getByRole("form", { name: c.requirements.manual.open });
  await form.getByLabel(c.requirements.manual.text).fill(statement);
  await form.getByRole("button", { name: c.requirements.manual.add }).click();
  await expect(form).toHaveCount(0);
  await expect(page.getByRole("button", { name: new RegExp(statement) })).toBeVisible();
});
