import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { expect, type Page, test } from "@playwright/test";
import { type Locale, translate, translatePlural } from "../../src/i18n";
import { passSecondFactor } from "./second-factor";

// R32: the first review cycle guide on the demonstration project of R33, in both languages. The
// project is loaded by the same script as `axr demo`, into a new account of this run.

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

const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

async function signIn(page: Page, locale: Locale, email: string, password: string) {
  const t = (key: Parameters<typeof translate>[1]) => translate(locale, key);
  await page.context().clearCookies();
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

test.skip(process.env.E2E_BASE_URL !== undefined, "loads the demonstration project locally");

for (const locale of ["en", "fr"] as const) {
  const t = (key: Parameters<typeof translate>[1], vars?: Record<string, string | number>) =>
    translate(locale, key, vars);

  test(`first review cycle guide on the demonstration project (${locale})`, async ({ page }) => {
    test.setTimeout(300_000);
    const email = `e2e-${randomUUID()}@example.test`;
    await signIn(page, locale, email, loadDemo(email));

    // The account holds the demonstration project only: open it.
    await page.getByRole("main").getByRole("link").first().click();
    const guide = page.getByRole("region", { name: t("guide.title") });
    await expect(guide).toBeVisible();

    // The pieces and the review sheet are already imported: the guide starts at step 3.
    await expect(guide).toContainText(t("guide.stepOf", { step: 3, total: 5 }));
    await expect(guide.getByRole("heading", { level: 3 })).toHaveText(
      t("guide.steps.proposals.title"),
    );
    await guide.getByText(t("guide.allSteps")).click();
    const steps = guide.getByRole("listitem");
    await expect(steps).toHaveCount(5);
    for (const index of [0, 1]) await expect(steps.nth(index)).toContainText(t("guide.done"));
    await expect(steps.nth(2)).toHaveAttribute("aria-current", "step");

    // Step 2 opens the review sheet import, where the mapping is.
    await steps.nth(1).getByRole("link").click();
    await expect(page.getByRole("heading", { level: 2, name: t("comments.title") })).toBeVisible();

    // Step 3: the guide's action opens the comments screen, where replies are drafted.
    await guide.getByRole("link", { name: t("guide.steps.proposals.action") }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("review.title"));
    const draft = new RegExp(
      escapeRegex(translatePlural(locale, "review.assess", 7)).replace("7", "\\d+"),
    );
    await page.getByRole("button", { name: draft }).click();
    await expect(guide).toContainText(t("guide.stepOf", { step: 4, total: 5 }), {
      timeout: 180_000,
    });
    await expect(guide.getByRole("heading", { level: 3 })).toHaveText(
      t("guide.steps.decisions.title"),
    );

    // Step 4: sort the first comment and validate its reply, as drafted.
    await page.getByRole("button", { name: t("review.validate"), exact: true }).click();
    await expect(guide).toContainText(t("guide.stepOf", { step: 5, total: 5 }));

    // Step 5: export from the guide, then finish it.
    const download = page.waitForEvent("download");
    await guide.getByRole("button", { name: t("export.button") }).click();
    expect((await download).suggestedFilename()).toMatch(/\.xlsx$/);
    await guide.getByRole("button", { name: t("guide.finish") }).click();
    await expect(guide).toHaveCount(0);

    // Hidden for this person on every screen and after a reload; shown again from the header.
    await page.reload();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("review.title"));
    await expect(guide).toHaveCount(0);
    await page.getByRole("button", { name: t("guide.show"), exact: true }).click();
    await expect(guide).toContainText(t("guide.stepOf", { step: 5, total: 5 }));
    // Focus follows: to the guide's title when it is shown again.
    await expect(guide.getByRole("heading", { name: t("guide.title") })).toBeFocused();

    // Hidden with the keyboard: the control is reachable and named.
    const hide = guide.getByRole("button", { name: t("guide.hide") });
    await hide.focus();
    await page.keyboard.press("Enter");
    await expect(guide).toHaveCount(0);
    // ... and to the button that brings it back when it is hidden.
    await expect(page.getByRole("button", { name: t("guide.show"), exact: true })).toBeFocused();
  });
}
