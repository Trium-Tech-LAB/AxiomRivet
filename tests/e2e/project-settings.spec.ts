import { randomUUID } from "node:crypto";
import { expect, type Page, test } from "@playwright/test";
import { type Locale, translate } from "../../src/i18n";
import { newUser } from "../db/helpers";
import { must } from "../db/register-setup";
import { passSecondFactor } from "./second-factor";

// R105: a project created with settings taken from an earlier one the person administers, each
// chosen; what was taken is shown, a setting the earlier project does not hold is said so. In
// English and French. Fabricated settings.

async function signIn(
  page: Page,
  locale: Locale,
  who: { email: string; password: string; secret: string },
) {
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
  test(`a new project takes settings of an earlier one (${locale})`, async ({ page }) => {
    test.setTimeout(180_000);
    const t = (key: Parameters<typeof translate>[1], values?: Record<string, string | number>) =>
      translate(locale, key, values);
    const owner = await newUser();
    const earlier = `Earlier ${randomUUID().slice(0, 8)}`;
    const { id: source } = await must(
      owner.db.from("project").insert({ name: earlier }).select("id").single(),
    );
    await must(
      owner.db.rpc("set_steering_setting", {
        p_project_id: source,
        p_due_soon_days: 9,
        p_out_of_scope_days: 40,
      }),
    );

    await signIn(page, locale, owner);
    const name = `Next ${randomUUID().slice(0, 8)}`;
    await page.getByLabel(t("projects.name")).fill(name);
    const from = page.getByLabel(t("projects.settingsFrom.source"));
    await expect(from).toBeEnabled();
    await from.selectOption({ label: earlier });
    await page.getByLabel(t("projects.settingsFrom.settings.steering_windows")).check();
    await page.getByLabel(t("projects.settingsFrom.settings.tag_pattern")).check();
    await page.getByRole("button", { name: t("projects.create"), exact: true }).click();

    const status = page.getByRole("status");
    await expect(status).toContainText(t("projects.settingsFrom.taken", { name }));
    await expect(status).toContainText(
      `${t("projects.settingsFrom.settings.steering_windows")}${t("projects.settingsFrom.separator")}${t("projects.settingsFrom.rows", { count: 1 })}`,
    );
    await expect(status).toContainText(
      `${t("projects.settingsFrom.settings.tag_pattern")}${t("projects.settingsFrom.separator")}${t("projects.settingsFrom.notSet")}`,
    );
    await status.getByRole("link", { name: t("projects.settingsFrom.open") }).click();
    await expect(page).toHaveURL(/\/projects\/[0-9a-f-]{36}/);
    const target = /\/projects\/([0-9a-f-]{36})/.exec(page.url())?.[1] ?? "";
    expect(target).not.toBe(source);
    const windows = await must(
      owner.db
        .from("steering_setting")
        .select("due_soon_days, out_of_scope_days")
        .eq("project_id", target),
    );
    expect(windows).toEqual([{ due_soon_days: 9, out_of_scope_days: 40 }]);
  });
}
