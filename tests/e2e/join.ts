import { randomUUID } from "node:crypto";
import { expect, type Locator, type Page } from "@playwright/test";
import { type Locale, translate } from "../../src/i18n";
import { waitForMessage } from "../mail";
import { passSecondFactor } from "./second-factor";

/**
 * Opens an invitation link (R31) in a browser with no session: a password, the second factor,
 * then the acceptance, which lands on the project. Returns the factor's key and the password.
 */
export async function join(page: Page, locale: Locale, link: string) {
  const t = (key: Parameters<typeof translate>[1]) => translate(locale, key);
  await page.context().clearCookies();
  await page.goto(link);
  // Enabled once the page is hydrated; a value typed before that would be lost.
  await expect(page.getByLabel(translate("en", "language.label"))).toBeEnabled();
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

/**
 * The invitation link just issued on a party card, as a path: copied from the card when the
 * server sends no e-mail, read from the local mail catcher when it does (R31). `mail` says which.
 */
export async function issuedLink(card: Locator, locale: Locale, email: string) {
  const sent = card.getByText(translate(locale, "parties.link.sent", { email }));
  const copied = card.getByLabel(translate(locale, "parties.link.title"));
  await expect(sent.or(copied)).toBeVisible();
  const mail = await sent.isVisible();
  const url = mail
    ? ((await waitForMessage(email)).Text.match(
        /https?:\/\/\S+\/join\?token=[A-Za-z0-9_-]{43}/,
      )?.[0] ?? "")
    : await copied.inputValue();
  const link = url.replace(/^https?:\/\/[^/]+/, "");
  expect(link).toMatch(/^\/join\?token=[A-Za-z0-9_-]{43}$/);
  return { link, mail };
}
