import { expect, type Page, test } from "@playwright/test";
import { type Locale, locales, translate } from "../../src/i18n";
import { newUser } from "../db/helpers";
import { waitForMessage } from "../mail";
import { passSecondFactor } from "./second-factor";

// Sign-in with a code e-mailed by the server. With e-mail on (AXR_SMTP_URL towards the local mail
// catcher), the code arrives and the second factor follows, as after a password; with e-mail off,
// the sign-in page offers no code and the code page sends the person to their password.

async function openIn(page: Page, locale: Locale, path: string) {
  await page.goto(path);
  // The page may already speak the locale chosen on an earlier page (cookie): match any label.
  // A label's text runs on into its select's options ("LanguageEnglish"): anchor the start only.
  const labels = locales.map((each) => translate(each, "language.label")).join("|");
  const language = page.getByLabel(new RegExp(`^(${labels})`));
  await expect(language).toBeEnabled();
  await language.selectOption(locale);
  await expect(page.locator("html")).toHaveAttribute("lang", locale);
}

for (const locale of ["en", "fr"] as const) {
  test(`signs in with a code sent by e-mail, then the second factor (${locale})`, async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const t = (key: Parameters<typeof translate>[1], values?: Record<string, string | number>) =>
      translate(locale, key, values);
    const user = await newUser();

    await openIn(page, locale, "/login");
    const offered = page.getByRole("link", { name: t("auth.withCode") });
    if (!(await offered.isVisible())) {
      await openIn(page, locale, "/sign-in-code");
      await page.getByLabel(t("auth.email")).fill(user.email);
      await page.getByRole("button", { name: t("auth.code.send") }).click();
      await expect(page.getByText(t("auth.code.off"))).toBeVisible();
      return;
    }
    await offered.click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("auth.code.title"));
    await page.getByLabel(t("auth.email")).fill(user.email);
    await page.getByRole("button", { name: t("auth.code.send") }).click();
    await expect(page.getByText(t("auth.code.sent", { minutes: 10 }))).toBeVisible();

    const message = await waitForMessage(user.email);
    expect(message.Subject).toBe(t("mail.signInCode.subject"));
    const code = message.Text.match(/: ([0-9]{6,10})\s/)?.[1] ?? "";
    expect(code).not.toBe("");

    // A wrong code first: refused, the right one still accepted.
    await page.getByLabel(t("auth.code.code")).fill(code === "99999999" ? "11111111" : "99999999");
    await page.getByRole("button", { name: t("auth.code.signIn"), exact: true }).click();
    await expect(page.getByText(t("auth.errors.codeInvalid"))).toBeVisible();
    await page.getByLabel(t("auth.code.code")).fill(code);
    await page.getByRole("button", { name: t("auth.code.signIn"), exact: true }).click();
    await passSecondFactor(page, locale, user.secret);
    await expect(page).toHaveURL(/\/projects/);
  });
}
