import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { translate } from "../../src/i18n";
import { OVERRIDE_TASKS } from "../../src/lib/model-settings/tasks";
import { expandMenu } from "./menu";
import { passSecondFactor } from "./second-factor";

const DB_URL =
  process.env.SUPABASE_DB_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
const t = (key: Parameters<typeof translate>[1], vars?: Record<string, string | number>) =>
  translate("en", key, vars);

/** The operator names a deployment administrator, as the database owner (R1a). */
function grantAdmin(email: string) {
  if (!/^e2e-[0-9a-f-]{36}@example\.test$/.test(email)) throw new Error("unexpected e-mail");
  execFileSync("psql", [
    DB_URL,
    "-v",
    "ON_ERROR_STOP=1",
    "-Atc",
    `insert into public.deployment_admin_grant (user_id, action, display_name, granted_by_name)
     select id, 'grant', 'E2E Admin', 'E2E operator' from auth.users where email = '${email}'`,
  ]);
}

test("model settings: administrators only, save, test connection, back to the environment", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const email = `e2e-${randomUUID()}@example.test`;
  await page.context().clearCookies();
  await page.goto("/login");
  await expect(page.getByLabel(t("language.label"))).toBeEnabled();
  await page.getByLabel(t("auth.email")).fill(email);
  await page.getByLabel(t("auth.password")).fill(`pw-${randomUUID()}`);
  await page.getByRole("button", { name: t("auth.signUp") }).click();
  await passSecondFactor(page, "en");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("projects.title"));

  // Not an administrator: no link, and the screen refuses.
  await expandMenu(page);
  await expect(page.getByRole("link", { name: t("nav.modelSettings") })).toHaveCount(0);
  await page.goto("/settings/model");
  await expect(page.getByText(t("modelSettings.forbidden"))).toBeVisible();
  await expect(page.getByLabel(t("modelSettings.baseUrl"))).toHaveCount(0);

  grantAdmin(email);
  await page.goto("/projects");
  await expandMenu(page, { name: t("nav.modelSettings") });
  await page.getByRole("link", { name: t("nav.modelSettings") }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("modelSettings.title"));
  // A value typed before hydration is lost: wait for the page to be interactive.
  await expect(page.getByLabel(t("language.label"))).toBeEnabled();
  // The provider differences sit behind the "?".
  await expect(page.getByText(t("modelSettings.differences"))).toBeHidden();
  await page.getByRole("main").getByLabel(t("help")).click();
  await expect(page.getByText(t("modelSettings.differences"))).toBeVisible();

  await page.getByLabel(t("modelSettings.baseUrl")).fill("http://127.0.0.1:9/v1");
  await page.getByLabel(t("modelSettings.model"), { exact: true }).fill("e2e-default");
  // One model for everything; a different one per function is folded away until asked for.
  await expect(page.getByLabel(t("modelSettings.tasks.assistant"))).toBeHidden();
  await page.getByText(t("modelSettings.models")).click();
  await page.getByLabel(t("modelSettings.tasks.assistant")).fill("e2e-assistant");
  // Every task that calls the model has its own override (audit of 1.2: only three had one).
  for (const task of OVERRIDE_TASKS)
    await expect(page.getByLabel(t(`modelSettings.tasks.${task}`), { exact: true })).toBeVisible();
  await page.getByLabel(t("modelSettings.tasks.note_inventory")).fill("e2e-notes");
  await page.getByLabel(t("modelSettings.cap")).fill("1000");
  await page.getByRole("button", { name: t("modelSettings.save") }).click();
  await expect(
    page.getByRole("status").filter({ hasText: t("modelSettings.saved") }),
  ).toBeVisible();
  await expect(page.getByTestId("model-source")).toHaveText(t("modelSettings.sourceSaved"));
  await expect(page.getByTestId("key-state")).toHaveText(t("modelSettings.keyNotSet"));
  await expect(page.getByText(t("modelSettings.capLine", { cap: 1000 }))).toBeVisible();

  // The server under test runs with LLM_PROVIDER=simulated: the test makes no provider call.
  await page.getByRole("button", { name: t("modelSettings.test") }).click();
  await expect(page.getByTestId("test-result")).toHaveText(/simulated/);

  // Audit of 1.7 (J5): the price a review quote reads is recorded here, a comma accepted.
  const priced = `e2e-priced-${randomUUID().slice(0, 8)}`;
  await page.getByLabel(t("modelSettings.prices.model")).fill(priced);
  await page.getByLabel(t("modelSettings.prices.input")).fill("0,25");
  await page.getByLabel(t("modelSettings.prices.output")).fill("1.5");
  await page.getByRole("button", { name: t("modelSettings.prices.record") }).click();
  await expect(
    page.getByRole("status").filter({ hasText: t("modelSettings.prices.recorded") }),
  ).toBeVisible();
  await expect(
    page.getByTestId("model-prices").getByRole("row").filter({ hasText: priced }),
  ).toContainText(/0\.25.*1\.5.*USD/);

  // The shared database keeps every row: leave it with no cap, on the environment variables.
  await page.getByLabel(t("modelSettings.cap")).fill("");
  await page.getByRole("button", { name: t("modelSettings.save") }).click();
  await expect(page.getByText(t("modelSettings.noCap"))).toBeVisible();
  await page.getByRole("button", { name: t("modelSettings.useEnvironment") }).click();
  await expect(page.getByTestId("model-source")).toHaveText(t("modelSettings.sourceEnvironment"));
});
