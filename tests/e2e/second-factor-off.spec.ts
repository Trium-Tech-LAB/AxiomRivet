import { execFileSync } from "node:child_process";
import { expect, test } from "@playwright/test";
import { translate } from "../../src/i18n";
import { newUser } from "../db/helpers";

// The operator's switch (`axr second-factor off|on`): with the factor off, a password opens the
// application at once; turned on again, the next request asks for the factor. The e2e run is
// serial (one worker) and the setting is turned on again whatever happens.

const DB_URL =
  process.env.SUPABASE_DB_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres";

const setRequired = (required: boolean) =>
  execFileSync("psql", [
    DB_URL,
    "-v",
    "ON_ERROR_STOP=1",
    "-Atc",
    `insert into public.second_factor_setting (required, note) values (${required}, 'e2e')`,
  ]);

test.skip(process.env.E2E_BASE_URL !== undefined, "turns a deployment setting: local stack only");

test("with the second factor off, a password is enough until it is turned on again", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const t = (key: Parameters<typeof translate>[1]) => translate("en", key);
  const user = await newUser();
  setRequired(false);
  try {
    // The application reads the setting again after a few seconds (second-factor.server.ts).
    await page.waitForTimeout(6_000);
    await page.goto("/login");
    await expect(page.getByLabel(t("language.label"))).toBeEnabled();
    await page.getByLabel(t("auth.email")).fill(user.email);
    await page.getByLabel(t("auth.password")).fill(user.password);
    await page.getByRole("button", { name: t("auth.signIn"), exact: true }).click();
    await expect(page).toHaveURL(/\/projects/);
    await expect(page.getByRole("heading", { level: 1 })).not.toHaveText(t("secondFactor.title"));
  } finally {
    setRequired(true);
  }
  await page.waitForTimeout(6_000);
  await page.goto("/projects");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("secondFactor.title"));
});
