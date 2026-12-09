import { expect, test } from "@playwright/test";
import { en } from "../../src/i18n/en";
import { fr } from "../../src/i18n/fr";

for (const [locale, m] of [
  ["en", en],
  ["fr", fr],
] as const) {
  test(`the simple public page tells the story of the video (${locale})`, async ({
    page,
    baseURL,
  }) => {
    await page.context().clearCookies();
    await page.context().addCookies([{ name: "locale", value: locale, url: baseURL }]);
    await page.goto("/");

    await expect(page.getByTestId("research-preview")).toBeVisible();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(m.home.title);
    await expect(page.getByText(m.home.simple.intro)).toBeVisible();
    const views = page.getByRole("navigation", { name: m.home.view.label });
    await expect(views.getByRole("link", { name: m.home.view.simple })).toHaveAttribute(
      "aria-current",
      "page",
    );

    // The sections, in the order of the presentation video, each reachable from the page's menu.
    const menu = page.getByRole("navigation", { name: m.home.nav.label });
    for (const [id, title] of [
      ["problem", m.home.simple.problem.title],
      ["solution", m.home.simple.solution.title],
      ["how", m.home.simple.how.title],
      ["examples", m.home.simple.examples.title],
      ["benefits", m.home.simple.benefits.title],
      ["trades", m.home.simple.trades.title],
      ["limits", m.home.simple.limits.title],
    ] as const) {
      await expect(page.getByRole("region", { name: title })).toBeVisible();
      await expect(menu.getByRole("link", { name: m.home.simple.nav[id] })).toHaveAttribute(
        "href",
        `#${id}`,
      );
    }
    // No technical word on the simple page: the expert version holds the model, Rust and Lean.
    await expect(page.getByText(/\b(Rust|Lean|LLM)\b/)).toHaveCount(0);
    await expect(page.getByText(m.home.simple.trades.fire)).toBeVisible();
    await expect(page.getByText(m.home.simple.examples.note.gap)).toBeVisible();

    // The video is the deployment's own file (docs/DEPLOY.md, "Presentation video"), named for
    // the dev server by playwright.config.ts; a deployed server may have none. When there is one,
    // nothing of it loads before the visitor presses play.
    const video = page.getByLabel(m.home.simple.video.label);
    if (!process.env.E2E_BASE_URL) {
      await expect(video).toHaveCount(1);
      await expect(video.locator("source")).toHaveAttribute("src", "/media/presentation-test.mp4");
    }
    if ((await video.count()) > 0) {
      await expect(video).toHaveAttribute("preload", "none");
      await expect(video.locator("source")).toHaveAttribute("type", "video/mp4");
    }

    // The expert version is one button away, and the way back too.
    await page.getByRole("main").getByRole("link", { name: m.home.view.expert }).first().click();
    await expect(page).toHaveURL(/[?&]view=expert/);
    await expect(page.getByRole("region", { name: m.home.how.title })).toBeVisible();
    await expect(views.getByRole("link", { name: m.home.view.expert })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(page.locator('a[aria-current="page"]')).toHaveCount(1);
    await views.getByRole("link", { name: m.home.view.simple }).click();
    await expect(page.getByRole("region", { name: m.home.simple.problem.title })).toBeVisible();
  });

  test(`the expert public page explains the tool and its limits (${locale})`, async ({
    page,
    baseURL,
  }) => {
    await page.context().clearCookies();
    await page.context().addCookies([{ name: "locale", value: locale, url: baseURL }]);
    await page.goto("/?view=expert");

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

for (const path of ["/", "/?view=expert"])
  test(`the public page fits a phone screen (${path})`, async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBe(0);
  });
