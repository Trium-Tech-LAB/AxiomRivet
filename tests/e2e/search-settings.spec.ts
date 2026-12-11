import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { translate } from "../../src/i18n";
import { expandMenu } from "./menu";
import { passSecondFactor } from "./second-factor";

// R115: the search settings of a deployment administrator. The switches are the whole
// deployment's: this test reads them and never changes them, so the other tests' searches stay
// as they are; it adds a pair of invented words to the glossary and retires it.

const DB_URL =
  process.env.SUPABASE_DB_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
const t = (key: Parameters<typeof translate>[1], vars?: Record<string, string | number>) =>
  translate("en", key, vars);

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

test("search settings: administrators only, the glossary arm off, a pair added and retired", async ({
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

  await expandMenu(page);
  await expect(page.getByRole("link", { name: t("nav.searchSettings") })).toHaveCount(0);
  await page.goto("/settings/search");
  await expect(page.getByText(t("searchSettings.forbidden"))).toBeVisible();

  grantAdmin(email);
  await page.goto("/projects");
  await expandMenu(page, { name: t("nav.searchSettings") });
  await page.getByRole("link", { name: t("nav.searchSettings") }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("searchSettings.title"));
  await expect(page.getByLabel(t("language.label"))).toBeEnabled();
  await expect(page.getByLabel(t("searchSettings.arms.glossary.label"))).toBeVisible();
  // Seeded generic pairs are listed.
  await expect(page.getByRole("cell", { name: "CTA", exact: true })).toBeVisible();

  const term = `zq${randomUUID().slice(0, 8)}`;
  await page.getByLabel(t("searchSettings.glossary.term")).fill(term);
  await page.getByLabel(t("searchSettings.glossary.equivalent")).fill("bouche de reprise");
  await page.getByRole("button", { name: t("searchSettings.glossary.add") }).click();
  await expect(
    page.getByRole("status").filter({ hasText: t("searchSettings.glossary.added") }),
  ).toBeVisible();
  await expect(page.getByRole("cell", { name: term, exact: true })).toBeVisible();

  await page
    .getByRole("button", { name: t("searchSettings.glossary.retireTerm", { term }) })
    .click();
  await expect(
    page.getByRole("status").filter({ hasText: t("searchSettings.glossary.retired") }),
  ).toBeVisible();
  await expect(page.getByRole("cell", { name: term, exact: true })).toHaveCount(0);
});
