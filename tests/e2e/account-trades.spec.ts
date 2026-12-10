import { expect, type Page, test } from "@playwright/test";
import { type Locale, translate } from "../../src/i18n";
import { newUser, ownerSql } from "../db/helpers";
import { lightingProject } from "../db/lighting-setup";
import { must } from "../db/register-setup";
import { expandMenu } from "./menu";
import { passSecondFactor } from "./second-factor";

// Trades per account (maintainer, 2026-12-07): a deployment administrator ticks an account's
// trades on the accounts screen; that account's menu then shows the screens of its trades only.
// The side menu's groups are disclosures, opened from the keyboard.

type Who = { email: string; password: string; secret: string };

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

for (const locale of ["en", "fr"] as const) {
  test(`an account's trades narrow its menu (${locale})`, async ({ page }) => {
    test.setTimeout(240_000);
    const t = (key: Parameters<typeof translate>[1], values?: Record<string, string>) =>
      translate(locale, key, values);
    const project = await lightingProject();
    const member = await newUser();
    const internal = await must(
      project.owner.db
        .from("party")
        .select("id")
        .eq("project_id", project.projectId)
        .eq("kind", "internal")
        .single(),
    );
    await must(
      project.owner.db.rpc("add_party_member", { p_party_id: internal.id, p_email: member.email }),
    );
    ownerSql(`insert into public.deployment_admin_grant (user_id, action, display_name,
      granted_by_name) values ('${project.owner.userId}', 'grant', 'Admin', 'Operator')`);

    // Before: every trade of the project.
    await signIn(page, locale, member);
    await page.goto(`/projects/${project.projectId}/today`);
    await expect(page.getByLabel(t("language.label"))).toBeEnabled();
    // The screens beyond the everyday ones sit in one disclosure: Enter on its button opens it
    // and says so.
    const group = page.getByRole("button", { name: t("nav.groups.more") });
    await expect(group).toHaveAttribute("aria-expanded", "false");
    await expect(page.getByRole("link", { name: t("smoke.open") })).toBeHidden();
    await group.focus();
    await page.keyboard.press("Enter");
    await expect(group).toHaveAttribute("aria-expanded", "true");
    await expect(page.getByRole("link", { name: t("smoke.open") })).toBeVisible();
    await expect(page.getByRole("link", { name: t("lighting.open") })).toBeVisible();

    // The administrator ticks HVAC and smoke control.
    await signIn(page, locale, project.owner);
    await page.goto("/settings/accounts");
    // Every account of the shared test database is listed: hydration takes longer than a page.
    await expect(page.getByLabel(t("language.label"))).toBeEnabled({ timeout: 60_000 });
    const row = page.getByTestId("account-row").filter({ hasText: member.email });
    const trades = row.getByRole("group", {
      name: t("accounts.domains.legend", { email: member.email }),
    });
    await expect(row.getByTestId("account-domains")).toHaveText(t("accounts.domains.all"));
    const cvcd = trades.getByLabel(t("accounts.domains.names.hvac_smoke_control"));
    await expect(cvcd).toBeEnabled();
    await cvcd.check();
    await row.getByRole("button", { name: t("accounts.domains.save") }).click();
    await expect(row.getByTestId("account-domains-outcome")).toHaveText(t("accounts.done"));
    await expect(row.getByTestId("account-domains")).toHaveText(t("accounts.domains.only"));
    await expect(trades.getByLabel(t("accounts.domains.names.hvac_smoke_control"))).toBeChecked();

    // After: smoke zones stay, emergency lighting goes.
    await signIn(page, locale, member);
    await page.goto(`/projects/${project.projectId}/today`);
    await expect(page.getByLabel(t("language.label"))).toBeEnabled();
    await expandMenu(page, { name: t("smoke.open") });
    await expect(page.getByRole("link", { name: t("smoke.open") })).toBeVisible();
    await expect(page.getByRole("link", { name: t("lighting.open") })).toHaveCount(0);
  });
}
