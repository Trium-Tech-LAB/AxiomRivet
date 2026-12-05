import { randomUUID } from "node:crypto";
import { expect, type Page } from "@playwright/test";
import { type Locale, translate } from "../../src/i18n";
import { passSecondFactor } from "./second-factor";

/**
 * Opens an invitation link (R31) in a browser with no session: a password, the second factor,
 * then the acceptance, which lands on the project. Returns the factor's key and the password.
 */
export async function join(page: Page, locale: Locale, link: string) {
  const t = (key: Parameters<typeof translate>[1]) => translate(locale, key);
  await page.context().clearCookies();
  await page.goto(link);
  await page.getByLabel(translate("en", "language.label")).selectOption(locale);
  await expect(page.locator("html")).toHaveAttribute("lang", locale);
  await expect(page.getByRole("heading", { level: 1, name: t("auth.join.title") })).toBeVisible();
  const password = `pw-${randomUUID()}`;
  await page.getByLabel(t("auth.join.password")).fill(password);
  await page.getByRole("button", { name: t("auth.join.open") }).click();
  const secret = await passSecondFactor(page, locale);
  await page.getByRole("button", { name: t("auth.join.accept") }).click();
  await expect(page).toHaveURL(/\/projects\/[0-9a-f-]{36}/);
  return { secret, password };
}
