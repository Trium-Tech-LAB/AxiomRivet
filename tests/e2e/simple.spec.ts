import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { type Locale, translate } from "../../src/i18n";
import { expandMenu } from "./menu";
import { passSecondFactor } from "./second-factor";

// The simple interface (docs/UI-SIMPLE.md) on the demonstration project: a person switches to it
// in their settings, finds the four entries and the "To do" cards of their roles, passes an
// accessibility check on a desktop and on a phone, and switches back to the complete interface.

const root = fileURLToPath(new URL("../../", import.meta.url));

/** Loads the demonstration project into a new account; returns the password printed once. */
function loadDemo(email: string) {
  const out = execFileSync("pnpm", ["exec", "tsx", "scripts/demo-load.ts", "--email", email], {
    cwd: root,
    encoding: "utf8",
    env: { ...process.env, LLM_PROVIDER: "simulated" },
  });
  const password = out.trim().split("\n").at(-1);
  if (!password || password.length < 24) throw new Error("demo-load printed no password");
  return password;
}

async function signIn(page: Page, locale: Locale, email: string, password: string) {
  const t = (key: Parameters<typeof translate>[1]) => translate(locale, key);
  await page.goto("/login");
  const language = page.getByLabel(translate("en", "language.label"));
  await expect(language).toBeEnabled();
  await language.selectOption(locale);
  await expect(page.locator("html")).toHaveAttribute("lang", locale);
  await page.getByLabel(t("auth.email")).fill(email);
  await page.getByLabel(t("auth.password")).fill(password);
  await page.getByRole("button", { name: t("auth.signIn"), exact: true }).click();
  await passSecondFactor(page, locale);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("projects.title"));
}

/** WCAG 2.1 A and AA rules on the whole page: no violation. */
async function expectAccessible(page: Page) {
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(" ")}`)).toEqual([]);
}

test.skip(process.env.E2E_BASE_URL !== undefined, "loads the demonstration project locally");

test("the simple interface, switched on and off in the settings (fr)", async ({ page }) => {
  test.setTimeout(300_000);
  const locale = "fr";
  const t = (key: Parameters<typeof translate>[1], vars?: Record<string, string | number>) =>
    translate(locale, key, vars);
  const email = `e2e-${randomUUID()}@example.test`;
  await signIn(page, locale, email, loadDemo(email));

  // The suite's deployment opens on the complete interface (AXR_DEFAULT_INTERFACE=full).
  await expandMenu(page, { name: t("nav.appearance") });
  await page.getByRole("link", { name: t("nav.appearance") }).click();
  await page.getByRole("radio", { name: t("appearance.uis.simple") }).check();
  await expect(page.locator("[data-interface=simple]")).toBeVisible();
  await expect(page.getByRole("radio", { name: t("appearance.uis.simple") })).toBeChecked();

  // The project opens on "To do": two entries, the add button, and the cards of the owner.
  await page.getByLabel(t("simple.account"), { exact: true }).click();
  await page.getByRole("link", { name: t("simple.nav.projects"), exact: true }).click();
  await page.getByRole("main").getByRole("link").first().click();
  await page.getByRole("navigation", { name: t("simple.nav.label") }).waitFor();
  const nav = page.getByRole("navigation", { name: t("simple.nav.label") });
  await nav.getByRole("link", { name: t("simple.nav.today") }).click();
  await expect(page).toHaveURL(/\/today$/);
  await expect(nav.getByRole("link", { name: t("simple.nav.today") })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(nav.getByRole("link")).toHaveCount(3);
  await expect(nav.getByRole("link", { name: t("simple.nav.documents") })).toBeVisible();
  // The assistant has its own entry, not only a button under the search box.
  await expect(nav.getByRole("link", { name: t("simple.nav.assistant") })).toHaveAttribute(
    "href",
    /\/assistant$/,
  );
  await expect(page.getByRole("link", { name: t("simple.nav.add") })).toBeVisible();
  await expect(page.getByTestId("simple-count")).toBeVisible();
  // The demonstration's remarks are imported and not sorted yet.
  await expect(page.getByTestId("simple-card-sort")).toBeVisible();
  // No side menu and no tabs.
  await expect(page.locator("#side-menu")).toHaveCount(0);
  await expect(page.locator("[data-section-tabs]")).toHaveCount(0);
  await expectAccessible(page);

  // A card opens its screen.
  await page.getByTestId("simple-card-sort").getByRole("link").click();
  await expect(page).toHaveURL(/\/review/);

  // On a phone: the entries move to a bar at the bottom.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goBack();
  await expect(page).toHaveURL(/\/today$/);
  const bar = page.getByRole("navigation", { name: t("simple.nav.phone") });
  await expect(bar).toBeVisible();
  await expect(nav).toBeHidden();
  await expectAccessible(page);
  await bar.getByRole("link", { name: t("simple.nav.assistant") }).click();
  await expect(page).toHaveURL(/\/assistant$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("assistant.title"));
  await bar.getByRole("link", { name: t("simple.nav.documents") }).click();
  await expect(page).toHaveURL(/\/register/);

  // Back to the complete interface from the account menu: the side menu returns.
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.getByLabel(t("simple.account"), { exact: true }).click();
  await page.getByTestId("simple-to-full").click();
  await expect(page.locator("[data-interface=simple]")).toHaveCount(0);
  await expect(page.locator("#side-menu")).toBeAttached();
});
