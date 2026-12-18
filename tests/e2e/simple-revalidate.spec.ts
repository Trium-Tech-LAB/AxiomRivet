import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { type Locale, translate, translatePlural } from "../../src/i18n";
import { runCheck } from "../../src/lib/checks/run.server";
import { done, ductCheck, enterValidated, ok, projectWithAirVelocity } from "../db/checks-setup";
import { newUser, serviceClient } from "../db/helpers";
import { passSecondFactor } from "./second-factor";
import { unexplained } from "./tour-help";

// Checks to review again in the simple interface (docs/UI-SIMPLE.md): the To do card opens the
// check whose result no longer holds, beside its requirement; the person decides the value
// proposed since, has the engine compute it again, and sees the new result. A member without the
// contributor roles reads it and acts on nothing. Fabricated values only.

test.skip(process.env.E2E_BASE_URL !== undefined, "seeds accounts and reads the local database");

type Who = { email: string; password: string; secret: string };
type Key = Parameters<typeof translate>[1];

async function signIn(page: Page, locale: Locale, who: Who) {
  const t = (key: Key) => translate(locale, key);
  await page.context().clearCookies();
  await page.goto("/login");
  const language = page.getByLabel(translate("en", "language.label"));
  // Enabled once hydrated; the first run after a server start can take a while.
  await expect(language).toBeEnabled({ timeout: 30_000 });
  await language.selectOption(locale);
  await expect(page.locator("html")).toHaveAttribute("lang", locale);
  await page.getByLabel(t("auth.email")).fill(who.email);
  await page.getByLabel(t("auth.password")).fill(who.password);
  await page.getByRole("button", { name: t("auth.signIn"), exact: true }).click();
  await passSecondFactor(page, locale, who.secret);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("projects.title"));
}

/** WCAG 2.1 A and AA rules on the whole page, on a desktop and on a phone: no violation. */
async function expectAccessible(page: Page) {
  // Colours are checked as they settle, not mid-fade.
  await page.addStyleTag({
    content: "*, *::before, *::after { transition: none !important; animation: none !important; }",
  });
  for (const size of [
    { width: 390, height: 844 },
    { width: 1280, height: 800 },
  ]) {
    await page.setViewportSize(size);
    const { violations } = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();
    expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(" ")}`)).toEqual([]);
  }
}

/**
 * A duct check computed once, then its area replaced (the result no longer holds) and a new flow
 * proposed that nobody decided yet.
 */
async function checkToReview() {
  const owner = await newUser();
  const { projectId, requirementId } = await projectWithAirVelocity(owner.db);
  const { checkId } = await ductCheck(owner.db, projectId, requirementId);
  await runCheck(owner.db, serviceClient(), owner.userId, checkId);
  await enterValidated(owner.db, checkId, "area", "0,25", "m2");
  ok(
    await owner.db.rpc("enter_check_input", {
      p_check_id: checkId,
      p_name: "flow",
      p_value: "2400",
      p_unit: "m3/h",
      p_source: "manual",
      p_note: "Fabricated design note, index B",
    }),
  );
  const pref = await owner.db
    .from("person_preference")
    .upsert({ ui_mode: "simple" }, { onConflict: "user_id" });
  if (pref.error) throw new Error(pref.error.message);
  return { owner, projectId, checkId };
}

test("a person reviews a check whose values changed, and has it computed again (fr)", async ({
  page,
}) => {
  test.setTimeout(240_000);
  const locale = "fr" as const;
  const t = (key: Key, values?: Record<string, string | number>) => translate(locale, key, values);
  const { owner, projectId } = await checkToReview();
  await signIn(page, locale, owner);

  // To do: one check to review opens it, beside its requirement.
  await page.goto(`/projects/${projectId}/today`);
  const card = page.getByTestId("simple-card-revalidate");
  await expect(card).toContainText(translatePlural(locale, "simple.today.revalidate.title", 1));
  await card.getByRole("link", { name: t("simple.today.revalidate.action") }).click();
  const screen = page.getByTestId("simple-revalidate");
  await expect(screen).toBeVisible();
  await expect(screen.getByTestId("simple-queue-position")).toHaveText(
    t("simple.queue.position", { index: 1, total: 1 }),
  );
  await expect(screen.getByRole("heading", { level: 1 })).toContainText("Duct G3");
  await expect(screen.getByTestId("simple-revalidate-reason")).toContainText("0,25");
  await expect(screen.getByTestId("simple-revalidate-input-flow")).toContainText("2400");
  await expect(screen.getByTestId("simple-revalidate-input-flow")).toContainText(
    t("checks.status.proposed"),
  );
  await expect(screen.getByTestId("simple-revalidate-input-area")).toContainText(
    t("checks.status.validated"),
  );
  await expect(screen.getByRole("heading", { name: t("simple.revalidate.before") })).toBeVisible();
  await page.waitForLoadState("networkidle");
  expect(await unexplained(page)).toEqual([]);
  await expectAccessible(page);

  // Not applicable asks for a reason first, and Cancel records nothing.
  await screen.getByRole("button", { name: t("checks.notApplicable"), exact: true }).click();
  await expect(screen.getByTestId("simple-revalidate-not-applicable")).toBeDisabled();
  expect(await unexplained(page)).toEqual([]);
  await screen.getByRole("button", { name: t("simple.queue.cancel") }).click();
  await expect(screen.getByTestId("simple-revalidate-not-applicable")).toHaveCount(0);

  // The run refuses a value nobody decided: nothing is computed.
  await screen.getByTestId("simple-revalidate-compute").click();
  await expect(screen.getByRole("alert")).toBeVisible();
  await expect(screen.getByTestId("simple-revalidate-settled")).toHaveCount(0);

  // The person validates the new flow, then the engine computes again.
  await screen
    .getByRole("button", {
      name: `${t("checks.validate")} ${t("checks.inputs.flow")}`,
      exact: true,
    })
    .click();
  await expect(screen.getByTestId("simple-revalidate-input-flow")).toContainText(
    t("checks.status.validated"),
  );
  await screen.getByTestId("simple-revalidate-compute").click();
  const settled = page.getByTestId("simple-revalidate-settled");
  await expect(settled).toBeVisible({ timeout: 60_000 });
  await expect(settled).toContainText("Duct G3");
  await expect(settled.getByTestId("simple-revalidate-state")).not.toHaveText("");
  await expect(page.getByTestId("simple-queue-done")).toContainText(t("simple.revalidate.none"));
  await page.waitForLoadState("networkidle");
  expect(await unexplained(page)).toEqual([]);
  await expectAccessible(page);

  // Nothing waits any more on To do; the complete screen stays one link away.
  await page.goto(`/projects/${projectId}/today`);
  await expect(page.getByTestId("simple-card-revalidate")).toHaveCount(0);
  await page.goto(`/projects/${projectId}/checks`);
  await page.getByRole("link", { name: t("simple.revalidate.full") }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("checks.title"));
  await expect(page.getByRole("article", { name: "Duct G3" })).toBeVisible();
});

test("an approver reads the check to review and acts on nothing (en)", async ({ page }) => {
  test.setTimeout(240_000);
  const locale = "en" as const;
  const t = (key: Key) => translate(locale, key);
  const { owner, projectId } = await checkToReview();
  const approver = await newUser();
  done(
    await owner.db.rpc("grant_role", {
      p_project_id: projectId,
      p_email: approver.email,
      p_role: "approver",
    }),
  );
  const pref = await approver.db
    .from("person_preference")
    .upsert({ ui_mode: "simple" }, { onConflict: "user_id" });
  if (pref.error) throw new Error(pref.error.message);
  await signIn(page, locale, approver);

  // No card on To do: reviewing a check is not an approver's.
  await page.goto(`/projects/${projectId}/today`);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByTestId("simple-card-revalidate")).toHaveCount(0);
  await page.goto(`/projects/${projectId}/checks`);
  const screen = page.getByTestId("simple-revalidate");
  await expect(screen).toBeVisible();
  await expect(screen.getByTestId("simple-revalidate-read-only")).toHaveText(
    t("simple.revalidate.readOnly"),
  );
  await expect(screen.getByTestId("simple-revalidate-compute")).toHaveCount(0);
  await expect(screen.getByRole("button", { name: t("checks.notApplicable") })).toHaveCount(0);
  await expect(
    screen.getByRole("button", { name: `${t("checks.validate")} ${t("checks.inputs.flow")}` }),
  ).toHaveCount(0);
  await page.waitForLoadState("networkidle");
  expect(await unexplained(page)).toEqual([]);
});
