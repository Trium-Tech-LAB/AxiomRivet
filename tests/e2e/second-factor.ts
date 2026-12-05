import { expect, type Page } from "@playwright/test";
import { type Locale, translate } from "../../src/i18n";
import { totp } from "../totp";

const lastStep = new Map<string, number>();

/**
 * Passes the second-factor screen that follows a sign-in or a sign-up: enrols with the key the
 * screen shows, or verifies with `secret`. Returns the factor's key. A code is accepted once, so a
 * second sign-in of the same account within 30 seconds waits for the next code.
 */
export async function passSecondFactor(page: Page, locale: Locale, secret?: string) {
  const t = (key: Parameters<typeof translate>[1]) => translate(locale, key);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("secondFactor.title"));
  const shown = page.getByTestId("totp-secret");
  const code = page.getByLabel(t("secondFactor.code"));
  await expect(shown.or(code).first()).toBeVisible();
  const key = (await shown.count()) ? await shown.textContent() : secret;
  if (!key) throw new Error("this account has a second factor: give its key (totpSecret)");
  await code.fill(await freshCode(page, key));
  await page.getByRole("button", { name: t("secondFactor.verify") }).click();
  await expect(page.getByRole("heading", { level: 1 })).not.toHaveText(t("secondFactor.title"));
  return key;
}

/** A code of `key` that no earlier step of this run used: waits for the next one if needed. */
export async function freshCode(page: Page, key: string) {
  let step = Math.floor(Date.now() / 30_000);
  while (step <= (lastStep.get(key) ?? -1)) {
    await page.waitForTimeout(1_000);
    step = Math.floor(Date.now() / 30_000);
  }
  lastStep.set(key, step);
  return totp(key, step * 30_000);
}
