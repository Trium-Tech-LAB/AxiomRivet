import { randomUUID } from "node:crypto";
import { type Browser, expect, type Page, test } from "@playwright/test";
import { translate } from "../../src/i18n";
import { ACCENT_TOKENS } from "../../src/lib/appearance";
import { expandMenu } from "./menu";
import { passSecondFactor } from "./second-factor";

// R32: the theme and the accent are each person's own. They survive a new session of the same
// person, and another person's screens keep their own (the defaults here), even on the same device.

const t = (key: Parameters<typeof translate>[1]) => translate("en", key);

const rgb = (hex: string) =>
  `rgb(${[1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16)).join(", ")})`;

type Account = { email: string; password: string; secret?: string };

/** Signs up (no secret yet) or signs in, in English; returns the account with its factor key. */
async function enter(page: Page, account: Account, signUp: boolean): Promise<Account> {
  await page.goto("/login");
  await expect(page.getByLabel(t("language.label"))).toBeEnabled();
  await page.getByLabel(t("auth.email")).fill(account.email);
  await page.getByLabel(t("auth.password")).fill(account.password);
  await page
    .getByRole("button", { name: t(signUp ? "auth.signUp" : "auth.signIn"), exact: true })
    .click();
  const secret = await passSecondFactor(page, "en", account.secret);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("projects.title"));
  return { ...account, secret };
}

const fresh = (): Account => ({
  email: `e2e-${randomUUID()}@example.test`,
  password: `pw-${randomUUID()}`,
});

async function newPage(browser: Browser, baseURL: string) {
  const context = await browser.newContext({ baseURL, locale: "en-GB" });
  return { context, page: await context.newPage() };
}

/** The theme and accent on the root element, and the colour the logo's roof is painted in. */
async function expectAppearance(page: Page, theme: "light" | "dark", accent: "blue" | "sage") {
  const html = page.locator("html");
  if (theme === "dark") await expect(html).toHaveClass(/\bdark\b/);
  else await expect(html).not.toHaveClass(/\bdark\b/);
  await expect(html).toHaveAttribute("data-accent", accent);
  const roof = page.locator('svg path[data-part="roof"]').first();
  await expect(roof).toHaveCSS("fill", rgb(ACCENT_TOKENS[accent][theme].fill));
  await expect(page.locator("body")).toHaveCSS(
    "background-color",
    rgb(theme === "dark" ? "#111827" : "#f1f5f9"),
  );
}

test("theme and accent per person, across sessions and devices", async ({ browser }, info) => {
  test.setTimeout(240_000);
  const baseURL = String(info.project.use.baseURL);

  // A chooses the dark theme and Sage.
  const one = await newPage(browser, baseURL);
  const a = await enter(one.page, fresh(), true);
  await expectAppearance(one.page, "light", "blue");
  await expandMenu(one.page);
  await one.page.getByRole("link", { name: t("nav.appearance") }).click();
  await expect(one.page.getByRole("heading", { level: 1 })).toHaveText(t("appearance.title"));
  await one.page.getByRole("radio", { name: t("appearance.themes.dark") }).check();
  await expect(one.page.locator("html")).toHaveClass(/\bdark\b/);
  // The radio itself is visually hidden behind its swatch: the person clicks the label.
  await one.page.locator("label", { hasText: t("appearance.accents.sage") }).click();
  await expectAppearance(one.page, "dark", "sage");
  await expect(one.page.getByRole("radio", { name: t("appearance.accents.sage") })).toBeChecked();

  // A new session of A, in a browser that never saw A: the same choice.
  const two = await newPage(browser, baseURL);
  await enter(two.page, a, false);
  await expectAppearance(two.page, "dark", "sage");

  // B, elsewhere, keeps the defaults.
  const three = await newPage(browser, baseURL);
  await enter(three.page, fresh(), true);
  await expectAppearance(three.page, "light", "blue");

  // B on A's device: the sign-in screen shows the device's last choice, B's screens their own.
  await two.page.getByRole("button", { name: t("auth.signOut") }).click();
  await expect(two.page.getByRole("heading", { level: 1 })).toHaveText(t("auth.title"));
  await expect(two.page.locator("html")).toHaveAttribute("data-accent", "sage");
  await enter(two.page, fresh(), true);
  await expectAppearance(two.page, "light", "blue");

  // A's first browser is unchanged by B.
  await one.page.reload();
  await expectAppearance(one.page, "dark", "sage");

  for (const { context } of [one, two, three]) await context.close();
});
