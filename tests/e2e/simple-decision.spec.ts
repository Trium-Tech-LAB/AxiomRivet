import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { type Locale, translate } from "../../src/i18n";
import { importExecutionFile } from "../../src/lib/execution/import.server";
import { projectWithAirVelocity } from "../db/checks-setup";
import { type Db, newUser } from "../db/helpers";
import { event, newEntry } from "../db/register-setup";
import { NOTE_PDF } from "../fixtures/calc-notes";
import { passSecondFactor } from "./second-factor";

// The simple interface's decision screens (docs/UI-SIMPLE.md, part 3): a checker opens the
// verification card of "To do", reads the note's values one at a time beside the document,
// verifies the index; the same person cannot approve it (four-eyes rule) and is told who can;
// another approver approves it. Accessibility is checked on a desktop and on a phone.

type Who = { email: string; password: string; secret: string; db: Db };

async function signIn(page: Page, locale: Locale, who: Who) {
  const t = (key: Parameters<typeof translate>[1]) => translate(locale, key);
  await page.context().clearCookies();
  await page.goto("/login");
  const language = page.getByLabel(translate("en", "language.label"));
  await expect(language).toBeEnabled();
  await language.selectOption(locale);
  await expect(page.locator("html")).toHaveAttribute("lang", locale);
  await page.getByLabel(t("auth.email")).fill(who.email);
  await page.getByLabel(t("auth.password")).fill(who.password);
  await page.getByRole("button", { name: t("auth.signIn"), exact: true }).click();
  await passSecondFactor(page, locale, who.secret);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("projects.title"));
}

/** WCAG 2.1 A and AA rules on the whole page: no violation. */
async function expectAccessible(page: Page) {
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(" ")}`)).toEqual([]);
}

async function simple(who: Who) {
  const { error } = await who.db
    .from("person_preference")
    .upsert({ ui_mode: "simple" }, { onConflict: "user_id" });
  if (error) throw new Error(error.message);
}

test("a note verified value by value, then approved by another person (fr)", async ({ page }) => {
  test.setTimeout(300_000);
  const locale = "fr";
  const t = (key: Parameters<typeof translate>[1], values?: Record<string, string | number>) =>
    translate(locale, key, values);

  const [owner, checker, approver] = await Promise.all([newUser(), newUser(), newUser()]);
  const { projectId } = await projectWithAirVelocity(owner.db);
  for (const [who, role] of [
    [checker, "checker"],
    [checker, "approver"],
    [approver, "approver"],
  ] as const) {
    const granted = await owner.db.rpc("grant_role", {
      p_project_id: projectId,
      p_email: who.email,
      p_role: role,
    });
    if (granted.error) throw new Error(granted.error.message);
  }
  const entryId = await newEntry(owner.db, projectId, "NDC-SIMPLE", { kind: "calculation_note" });
  const drafted = await event(owner.db, entryId, "drafted", { index: "A" });
  if (drafted.error) throw new Error(drafted.error.message);
  const bytes = new Uint8Array(
    readFileSync(fileURLToPath(new URL(`../fixtures/files/${NOTE_PDF.file}`, import.meta.url))),
  );
  const imported = await importExecutionFile(
    owner.db,
    projectId,
    { name: NOTE_PDF.file, type: "application/pdf", bytes },
    { entryId, index: "A" },
  );
  if (!imported.ok) throw new Error(imported.error);
  await simple(checker);
  await simple(approver);

  // The checker: "To do" leads straight to the decision, the document beside it.
  await signIn(page, locale, checker);
  await page.goto(`/projects/${projectId}/today`);
  const card = page.getByTestId("simple-card-step-verification");
  await card.getByRole("link", { name: t("simple.today.open") }).click();
  const screen = page.getByTestId("simple-decision");
  await expect(screen).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Note NDC-SIMPLE");
  await expect(page.getByRole("region", { name: t("simple.decision.document") })).toBeVisible();
  await expectAccessible(page);

  // Nothing read yet: the model reads the note, then one value at a time.
  await screen.getByRole("button", { name: t("simple.decision.verify.read") }).click();
  const value = screen.getByTestId("simple-value");
  await expect(value).toBeVisible();
  await expect(
    value.getByText(t("simple.decision.verify.readByModel"), { exact: false }),
  ).toBeVisible();
  await expectAccessible(page);
  let decided = 0;
  while (await value.isVisible()) {
    const before = await value.getByTestId("simple-value-read").textContent();
    const label = await value.getAttribute("aria-label");
    // The first value is corrected, the next ones confirmed as read.
    if (decided === 0) {
      await value.getByRole("button", { name: t("simple.decision.verify.correct") }).click();
      await value.getByLabel(t("notes.value")).fill("7");
      await value.getByRole("button", { name: t("simple.decision.verify.saveCorrection") }).click();
    } else {
      await value.getByRole("button").first().click();
    }
    decided += 1;
    await expect
      .poll(async () =>
        (await value.isVisible())
          ? `${await value.getAttribute("aria-label")}|${await value.getByTestId("simple-value-read").textContent()}`
          : "done",
      )
      .not.toBe(`${label}|${before}`);
    if (decided > 60) throw new Error("the values never ran out");
  }
  expect(decided).toBeGreaterThan(0);

  // Each confirmed value is then computed or settled: the first checked by the person, the rest
  // without object, each with a reason. A contributor also produces, so the engine is offered
  // (or the requirement it would check is named as missing), never refused for want of a role.
  const calc = screen.getByTestId("simple-calc");
  await expect(calc).toBeVisible();
  await expect(
    calc
      .getByRole("button", { name: t("simple.decision.verify.calcEngine") })
      .or(calc.getByText(t("notes.checkNeedsRequirement"))),
  ).toBeVisible();
  await expect(calc.getByText(t("notes.checkNeedsProducer"))).toHaveCount(0);
  await expectAccessible(page);
  let settled = 0;
  while (await calc.isVisible()) {
    const label = await calc.getAttribute("aria-label");
    const position = await calc.locator("p").first().textContent();
    const how = settled === 0 ? "simple.decision.verify.calcByMe" : "notes.notApplicable";
    await calc.getByRole("button", { name: t(how) }).click();
    await calc.getByLabel(t("notes.reason")).fill("Relu sur la note, page du réseau principal.");
    await calc.getByRole("button", { name: t("simple.decision.verify.calcSave") }).click();
    settled += 1;
    await expect
      .poll(async () =>
        (await calc.isVisible())
          ? `${await calc.getAttribute("aria-label")}|${await calc.locator("p").first().textContent()}`
          : "done",
      )
      .not.toBe(`${label}|${position}`);
    if (settled > 60) throw new Error("the calculations never ran out");
  }

  // The checklist of recurring remarks, when the deployment holds some, never blocks: left for later.
  const results = screen.getByTestId("simple-results");
  const checklist = screen.getByTestId("simple-checklist");
  await expect(results.or(checklist)).toBeVisible();
  if (await checklist.isVisible())
    await checklist
      .getByRole("button", { name: t("simple.decision.verify.checklistLater") })
      .click();

  // Every value decided: the results, then the verification itself.
  await expect(results).toBeVisible();
  const verify = screen.getByRole("button", { name: t("simple.decision.verify.verify") });
  await verify.click();
  const reason = screen.getByLabel(t("register.actions.verifyReason"));
  const verified = screen.getByTestId("simple-verified");
  await expect(reason.or(verified)).toBeVisible();
  if (await reason.isVisible()) {
    // Passages with a number the model did not examine: the checker says why it is enough.
    await reason.fill("Les passages restants ne portent aucune valeur de dimensionnement.");
    await verify.click();
  }
  await expect(verified).toBeVisible();

  // The same person cannot approve it: To do leaves it out, and the entry says so and names who
  // can.
  await page.goto(`/projects/${projectId}/today`);
  await expect(page.getByTestId("simple-count")).toBeVisible();
  await expect(page.getByTestId("simple-card-step-approval")).toHaveCount(0);
  await page.goto(`/projects/${projectId}/register?entry=${entryId}`);
  const fourEyes = page.getByTestId("simple-four-eyes");
  await expect(fourEyes).toBeVisible();
  await expect(fourEyes.getByText(approver.email)).toBeVisible();
  await expect(
    page.getByRole("button", { name: t("simple.decision.approve.approve") }),
  ).toHaveCount(0);

  // On a phone: the document above, the decision below, nothing out of reach.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(fourEyes).toBeVisible();
  await expectAccessible(page);
  await page.setViewportSize({ width: 1280, height: 800 });

  // Another approver approves it.
  await signIn(page, locale, approver);
  await page.goto(`/projects/${projectId}/today`);
  await page
    .getByTestId("simple-card-step-approval")
    .getByRole("link", { name: t("simple.today.open") })
    .click();
  await expect(page.getByTestId("simple-checker")).toContainText(checker.email);
  await page.getByRole("button", { name: t("simple.decision.approve.approve") }).click();
  await expect(page.getByTestId("simple-approved")).toBeVisible();
  await expectAccessible(page);

  // The complete screen stays one link away, with the act recorded.
  await page.goto(`/projects/${projectId}/register?entry=${entryId}&full=true`);
  await expect(page.getByTestId("simple-decision")).toHaveCount(0);
});

test("an index given back at the first step, with a cause, a reason and remarks (en)", async ({
  page,
}) => {
  test.setTimeout(180_000);
  const locale = "en";
  const t = (key: Parameters<typeof translate>[1], values?: Record<string, string | number>) =>
    translate(locale, key, values);
  const [owner, checker] = await Promise.all([newUser(), newUser()]);
  const { projectId } = await projectWithAirVelocity(owner.db);
  const granted = await owner.db.rpc("grant_role", {
    p_project_id: projectId,
    p_email: checker.email,
    p_role: "checker",
  });
  if (granted.error) throw new Error(granted.error.message);
  const entryId = await newEntry(owner.db, projectId, "NDC-BACK", { kind: "calculation_note" });
  const drafted = await event(owner.db, entryId, "drafted", { index: "A" });
  if (drafted.error) throw new Error(drafted.error.message);
  const bytes = new Uint8Array(
    readFileSync(fileURLToPath(new URL(`../fixtures/files/${NOTE_PDF.file}`, import.meta.url))),
  );
  const imported = await importExecutionFile(
    owner.db,
    projectId,
    { name: NOTE_PDF.file, type: "application/pdf", bytes },
    { entryId, index: "A" },
  );
  if (!imported.ok) throw new Error(imported.error);
  await simple(checker);

  await signIn(page, locale, checker);
  await page.goto(`/projects/${projectId}/register?entry=${entryId}`);
  const screen = page.getByTestId("simple-decision");
  // Nothing read yet, and the document is already beside the decision (an in-house file).
  await expect(screen.getByTestId("simple-read-note")).toBeVisible();
  await expect(page.getByTestId("simple-no-file")).toHaveCount(0);
  await screen.getByRole("button", { name: t("simple.decision.returnIt") }).click();
  const form = screen.getByTestId("simple-return");
  await form.getByLabel(t("refusals.columns.cause")).selectOption("incomplete");
  await form.getByLabel(t("register.actions.reason")).fill("The pressure drop sheet is missing.");
  await form.getByLabel(t("simple.decision.remarks")).fill("Add the pressure drop sheet.");
  await form.getByRole("button", { name: t("register.actions.returnIt") }).click();
  await expect(screen.getByTestId("simple-returned")).toBeVisible();
  // The entry is back in drafting; the screen still names the step the person decided at.
  await expect(
    screen.getByText(t("simple.decision.verify.titleNote"), { exact: true }),
  ).toBeVisible();
  await expectAccessible(page);
});
