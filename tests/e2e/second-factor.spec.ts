import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { expect, type Page, test } from "@playwright/test";
import { type Locale, translate } from "../../src/i18n";
import { totp } from "../totp";
import { expandMenu } from "./menu";
import { passSecondFactor } from "./second-factor";

const DB_URL =
  process.env.SUPABASE_DB_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres";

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

async function submitLogin(
  page: Page,
  locale: Locale,
  email: string,
  password: string,
  signUp = false,
) {
  const t = (key: Parameters<typeof translate>[1]) => translate(locale, key);
  await page.context().clearCookies();
  await page.goto("/login");
  const language = page.getByLabel(translate("en", "language.label"));
  await expect(language).toBeEnabled();
  await language.selectOption(locale);
  await expect(page.locator("html")).toHaveAttribute("lang", locale);
  await page.getByLabel(t("auth.email")).fill(email);
  await page.getByLabel(t("auth.password")).fill(password);
  await page
    .getByRole("button", { name: t(signUp ? "auth.signUp" : "auth.signIn"), exact: true })
    .click();
}

for (const locale of ["en", "fr"] as const) {
  const t = (key: Parameters<typeof translate>[1], vars?: Record<string, string>) =>
    translate(locale, key, vars);

  test(`second factor: enrolment, verification, reset and disable (${locale})`, async ({
    page,
  }) => {
    test.setTimeout(180_000);
    page.on("dialog", (dialog) => void dialog.accept());
    const fresh = () => ({
      email: `e2e-${randomUUID()}@example.test`,
      password: `pw-${randomUUID()}`,
    });
    const [admin, user] = [fresh(), fresh()];

    // Enrolment at the first sign-in: no screen of the application before it.
    await submitLogin(page, locale, user.email, user.password, true);
    await expect(page.getByTestId("totp-secret")).toBeVisible();
    await page.goto("/projects");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("secondFactor.title"));
    const secret = await passSecondFactor(page, locale);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("projects.title"));

    // Verification at every later sign-in; a wrong code is refused.
    await submitLogin(page, locale, user.email, user.password);
    await expect(page.getByText(t("secondFactor.verifyIntro"))).toBeVisible();
    const wrong = String((Number(totp(secret)) + 500_000) % 1_000_000).padStart(6, "0");
    await page.getByLabel(t("secondFactor.code")).fill(wrong);
    await page.getByRole("button", { name: t("secondFactor.verify") }).click();
    await expect(page.getByText(t("secondFactor.errors.invalidCode"))).toBeVisible();
    await passSecondFactor(page, locale, secret);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("projects.title"));

    // A deployment administrator resets the factor, then disables the account.
    await submitLogin(page, locale, admin.email, admin.password, true);
    await passSecondFactor(page, locale);
    grantAdmin(admin.email);
    await page.goto("/projects");
    await expandMenu(page, { name: t("nav.accounts") });
    await page.getByRole("link", { name: t("nav.accounts") }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("accounts.title"));
    const row = page.getByTestId("account-row").filter({ hasText: user.email });
    await expect(row.getByTestId("account-status")).toHaveText(t("accounts.active"));
    await row.getByRole("button", { name: t("accounts.resetFactor") }).click();
    await expect(page.getByRole("status")).toHaveText(t("accounts.done"));
    await row.getByRole("button", { name: t("accounts.disable") }).click();
    await expect(row.getByTestId("account-status")).toHaveText(t("accounts.disabled"));

    // The disabled account is refused at sign-in.
    await submitLogin(page, locale, user.email, user.password);
    await expect(page.getByText(t("auth.errors.invalidCredentials"))).toBeVisible();
  });
}
