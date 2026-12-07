import { expect, test } from "@playwright/test";
import { en } from "../../src/i18n/en";
import { fr } from "../../src/i18n/fr";
import { newUser } from "../db/helpers";
import { passSecondFactor } from "./second-factor";

// A hover preloads a screen's shell (locale, person, preferences) for the click that follows; a
// change made on the current screen reads it again, even when the current address was just
// preloaded (a hover on the link to the screen already open).

test.skip(process.env.E2E_BASE_URL !== undefined, "seeds accounts and reads the local database");

test("a language change applies after a hover on the current screen's link", async ({ page }) => {
  test.setTimeout(90_000);
  const me = await newUser();
  await page.goto("/login");
  await expect(page.getByLabel(en.language.label)).toBeEnabled();
  await page.getByLabel(en.auth.email).fill(me.email);
  await page.getByLabel(en.auth.password).fill(me.password);
  await page.getByRole("button", { name: en.auth.signIn, exact: true }).click();
  await passSecondFactor(page, "en", me.secret);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(en.projects.title);
  await expect(page.getByLabel(en.language.label)).toBeEnabled();

  // The side menu's link to the projects, the screen already open: its preload asks for a shell.
  const preload = page.waitForRequest((r) => r.url().includes("/_serverFn/"));
  await page.getByRole("link", { name: en.nav.projects, exact: true }).hover();
  await preload;

  await page.getByLabel(en.language.label).selectOption("fr");
  await expect(page.locator("html")).toHaveAttribute("lang", "fr");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(fr.projects.title);
});
