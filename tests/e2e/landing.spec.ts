import { expect, test } from "@playwright/test";
import { en } from "../../src/i18n/en";
import { fr } from "../../src/i18n/fr";

for (const [locale, m] of [
  ["en", en],
  ["fr", fr],
] as const) {
  test(`the public page explains the tool and its limits (${locale})`, async ({
    page,
    baseURL,
  }) => {
    await page.context().clearCookies();
    await page.context().addCookies([{ name: "locale", value: locale, url: baseURL }]);
    await page.goto("/");

    await expect(page.getByTestId("research-preview")).toBeVisible();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(m.home.title);
    await expect(page.getByRole("figure", { name: m.home.flow.label })).toBeVisible();

    // Each section is a landmark named by its heading, reachable from the page's own menu.
    const menu = page.getByRole("navigation", { name: m.home.nav.label });
    for (const [id, title] of [
      ["how", m.home.how.title],
      ["why", m.home.why.title],
      ["example", m.home.example.title],
      ["coverage", m.home.coverage.title],
      ["limits", m.home.limits.title],
    ] as const) {
      await expect(page.getByRole("region", { name: title })).toBeVisible();
      await expect(menu.getByRole("link", { name: m.home.nav[id] })).toHaveAttribute(
        "href",
        `#${id}`,
      );
    }

    // The six steps, in order, as a list a screen reader reads in order.
    const steps = page.getByRole("region", { name: m.home.how.title }).getByRole("listitem");
    await expect(steps.getByRole("heading", { level: 3 })).toHaveText([
      m.home.how.upload.title,
      m.home.how.read.title,
      m.home.how.validate.title,
      m.home.how.compute.title,
      m.home.how.prove.title,
      m.home.how.decide.title,
    ]);

    // The honesty of the research preview is stated before anyone signs in.
    const limits = page.getByRole("region", { name: m.home.limits.title });
    await expect(limits.getByText(m.home.limits.certify.title)).toBeVisible();
    await expect(limits.getByText(m.home.limits.fire.title)).toBeVisible();
    await expect(page.getByText(m.home.example.status)).toBeVisible();

    await expect(page.getByRole("link", { name: m.home.start })).toHaveCount(2);
  });
}

test("the public page fits a phone screen", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/");
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBe(0);
});
