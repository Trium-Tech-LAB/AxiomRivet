import { expect, test } from "@playwright/test";
import { en } from "../../src/i18n/en";
import { fr } from "../../src/i18n/fr";

test("switching the language changes the page and survives a reload", async ({ page }) => {
  await page.context().clearCookies();
  await page.setExtraHTTPHeaders({ "Accept-Language": "en" });
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(en.home.title);

  await page.getByLabel(en.language.label).selectOption("fr");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(fr.home.title);
  await expect(page.locator("html")).toHaveAttribute("lang", "fr");

  await page.reload();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(fr.home.title);

  await page.getByLabel(fr.language.label).selectOption("en");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(en.home.title);
});
