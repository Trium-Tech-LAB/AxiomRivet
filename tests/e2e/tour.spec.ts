import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { type Locale, translate } from "../../src/i18n";
import { expandMenu } from "./menu";
import { passSecondFactor } from "./second-factor";
import { unexplained } from "./tour-help";

// The guided tours of the simple interface (docs/UI-SIMPLE.md, "Guided tours"), on the
// demonstration project: the welcome offered once to the owner (project lead and contributor),
// its bubbles on the real controls, the help mode that explains every control of To do without
// running it, the person's guides and the switch of offers, on a desktop and on a phone, each with
// an accessibility check. The suite's deployment offers no tour by itself (AXR_TOUR_OFFERS=off):
// the person turns the offers on first.

const root = fileURLToPath(new URL("../../", import.meta.url));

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

async function expectAccessible(page: Page) {
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(" ")}`)).toEqual([]);
}

test.skip(process.env.E2E_BASE_URL !== undefined, "loads the demonstration project locally");

test("guided tours of the simple interface (fr)", async ({ page }) => {
  test.setTimeout(300_000);
  const locale = "fr";
  const t = (key: Parameters<typeof translate>[1], vars?: Record<string, string | number>) =>
    translate(locale, key, vars);
  const email = `e2e-${randomUUID()}@example.test`;
  await signIn(page, locale, email, loadDemo(email));

  // The person chooses the simple interface and turns the offers of tours on.
  await expandMenu(page, { name: t("nav.appearance") });
  await page.getByRole("link", { name: t("nav.appearance") }).click();
  await page.getByRole("radio", { name: t("appearance.uis.simple") }).check();
  await expect(page.locator("[data-interface=simple]")).toBeVisible();
  const setting = page.getByTestId("tour-setting");
  await expect(setting).not.toBeChecked();
  await setting.check();
  await expect(setting).toBeChecked();

  await page.getByLabel(t("simple.account"), { exact: true }).click();
  await page.getByRole("link", { name: t("simple.nav.projects"), exact: true }).click();
  await page.getByRole("main").getByRole("link").first().click();
  const nav = page.getByRole("navigation", { name: t("simple.nav.label") });
  await nav.getByRole("link", { name: t("simple.nav.today") }).click();
  await expect(page).toHaveURL(/\/today$/);

  // To do offers the welcome once: the owner holds all three roles.
  const offer = page.getByTestId("tour-offer");
  await expect(offer).toBeVisible();
  await expect(offer).toContainText(
    t("tour.offer.title", { roles: "responsable du projet, contributeur et approbateur" }),
  );
  await expectAccessible(page);
  await page.getByTestId("tour-start").click();

  // Five bubbles at most, each one sentence, on the real control, the screen dimmed around it.
  const bubble = page.getByTestId("tour-bubble");
  await expect(bubble).toContainText(t("tour.counter", { step: 1, total: 5 }));
  await expect(bubble).toContainText(t("tour.welcome.today"));
  await expect(page.getByTestId("tour-spotlight")).toBeVisible();
  await expect(page.getByTestId("tour-next")).toBeFocused();
  await expectAccessible(page);
  await page.getByTestId("tour-next").click();
  await expect(bubble).toContainText(t("tour.welcome.add"));
  await page.getByTestId("tour-back").click();
  await expect(bubble).toContainText(t("tour.welcome.today"));
  for (const text of ["add", "documents", "help"] as const) {
    await page.getByTestId("tour-next").click();
    await expect(bubble).toContainText(t(`tour.welcome.${text}`));
  }
  // The last step waits for the person's own click on a card, which opens it as usual.
  await page.getByTestId("tour-next").click();
  await expect(bubble).toContainText(t("tour.welcome.cardLead"));
  await expect(bubble).toContainText(t("tour.yourTurn"));
  await page.locator("[data-tour=todoCard]").first().getByRole("link").click();
  await expect(page).not.toHaveURL(/\/today$/);
  await expect(bubble).toHaveCount(0);

  // Seen: never offered again, not even after a reload.
  await nav.getByRole("link", { name: t("simple.nav.today") }).click();
  await expect(page).toHaveURL(/\/today$/);
  await page.reload();
  await expect(page.getByTestId("simple-count")).toBeVisible();
  await expect(page.getByTestId("tour-offer")).toHaveCount(0);

  // The help mode explains any control and runs none of them.
  await page.getByTestId("tour-help-button").click();
  await page.getByTestId("tour-explain").click();
  await expect(page.getByTestId("tour-help-banner")).toBeVisible();
  expect(await unexplained(page)).toEqual([]);
  await page.locator("header [data-tour=add]").click();
  await expect(page).toHaveURL(/\/today$/);
  await expect(bubble).toContainText(t("tour.help.add"));
  await expectAccessible(page);
  await page.getByTestId("tour-help-close").click();
  // The keyboard too: Enter on a control explains it and runs nothing; Close gives the focus back.
  const card = page.locator("[data-tour=todoCard]").first().getByRole("link");
  await card.focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/today$/);
  await expect(bubble).toContainText(t("tour.help.todoCard"));
  await page.getByTestId("tour-help-close").click();
  await expect(card).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(bubble).toContainText(t("tour.help.todoCard"));
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("tour-help-banner")).toHaveCount(0);
  await expect(bubble).toHaveCount(0);

  // On a phone: the bubble sits above the bar of shortcuts; the bar is explained too.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByTestId("tour-help-button").click();
  await page.getByTestId("tour-replay").click();
  await expect(bubble).toContainText(t("tour.counter", { step: 1, total: 5 }));
  const box = await bubble.boundingBox();
  expect(box && box.y + box.height).toBeLessThanOrEqual(844 - 80);
  await expectAccessible(page);
  await page.getByTestId("tour-skip").click();
  await expect(bubble).toHaveCount(0);
  await page.getByTestId("tour-help-button").click();
  await page.getByTestId("tour-explain").click();
  expect(await unexplained(page)).toEqual([]);
  // The bar's own button is explained above the bar, which stays reachable.
  await page.locator("nav [data-tour=add]").last().click();
  await expect(bubble).toContainText(t("tour.help.add"));
  await page.getByTestId("tour-help-quit").click();
  await expect(bubble).toHaveCount(0);

  // My guides: the welcome, seen, replayable; the offers switched off from there.
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.getByTestId("tour-help-button").click();
  await page.getByTestId("tour-mine-open").click();
  const mine = page.getByTestId("tour-mine");
  await expect(mine).toBeVisible();
  await expect(mine).toContainText(t("tour.titles.welcome"));
  await expect(page.getByTestId("tour-mine-welcome").getByRole("button")).toHaveText(
    t("tour.mine.replay"),
  );
  await expectAccessible(page);
  await page.getByTestId("tour-offer-setting").uncheck();
  await page.keyboard.press("Escape");
  await expect(mine).toHaveCount(0);
  await page.getByLabel(t("simple.account"), { exact: true }).click();
  await page.getByRole("link", { name: t("simple.settings") }).click();
  await expect(page.getByTestId("tour-setting")).not.toBeChecked();
});

test("two skipped offers stop the offers, the switch brings them back (fr)", async ({ page }) => {
  test.setTimeout(240_000);
  const locale = "fr";
  const t = (key: Parameters<typeof translate>[1], vars?: Record<string, string | number>) =>
    translate(locale, key, vars);
  const email = `e2e-${randomUUID()}@example.test`;
  await signIn(page, locale, email, loadDemo(email));
  await expandMenu(page, { name: t("nav.appearance") });
  await page.getByRole("link", { name: t("nav.appearance") }).click();
  await page.getByRole("radio", { name: t("appearance.uis.simple") }).check();
  await expect(page.locator("[data-interface=simple]")).toBeVisible();
  await page.getByTestId("tour-setting").check();
  await expect(page.getByTestId("tour-setting")).toBeChecked();
  await page.getByLabel(t("simple.account"), { exact: true }).click();
  await page.getByRole("link", { name: t("simple.nav.projects"), exact: true }).click();
  await page.getByRole("main").getByRole("link").first().click();
  const nav = page.getByRole("navigation", { name: t("simple.nav.label") });
  await nav.getByRole("link", { name: t("simple.nav.today") }).click();
  await expect(page).toHaveURL(/\/today$/);

  // One skip of an offered tour counts once, whatever the page does with its state.
  const offer = page.getByTestId("tour-offer");
  await page.getByTestId("tour-start").click();
  await page.getByTestId("tour-skip").click();
  await expect(page.getByTestId("tour-bubble")).toHaveCount(0);
  await expect(page.getByTestId("tour-help-button")).toBeFocused();
  await page.reload();
  await expect(page.getByTestId("simple-count")).toBeVisible();
  await expect(offer).toHaveCount(0);

  // So the next screen still offers its tour; "Later" is the second skip in a row.
  await page.locator("header [data-tour=add]").click();
  await expect(offer).toContainText(t("tour.offer.screenTitle"));
  await page.getByTestId("tour-later").click();
  await expect(offer).toHaveCount(0);

  // No screen offers anything now, and the switch says so.
  await nav.getByRole("link", { name: t("simple.nav.documents") }).click();
  await expect(page.locator("[data-tour=find]")).toBeVisible();
  await page.reload();
  await expect(page.locator("[data-tour=find]")).toBeVisible();
  await page.waitForTimeout(1000);
  await expect(offer).toHaveCount(0);

  // The help mode lets no key through to the screen: typing in the search box types nothing.
  await page.getByTestId("tour-help-button").click();
  await page.getByTestId("tour-explain").click();
  const box = page.locator("[data-tour=find] input").first();
  await box.focus();
  await page.keyboard.type("gaine");
  await expect(box).toHaveValue("");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("tour-help-banner")).toHaveCount(0);

  await page.getByTestId("tour-help-button").click();
  await page.getByTestId("tour-mine-open").click();
  const setting = page.getByTestId("tour-offer-setting");
  await expect(setting).not.toBeChecked();
  await setting.check();
  await expect(setting).toBeChecked();
  await page.keyboard.press("Escape");
  await expect(offer).toContainText(t("tour.offer.screenTitle"));
});
