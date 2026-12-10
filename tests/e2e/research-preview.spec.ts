import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { expect, type Page, test } from "@playwright/test";
import { type Locale, translate } from "../../src/i18n";
import { expandMenu } from "./menu";
import { passSecondFactor } from "./second-factor";

// R33: "research preview" on every screen, the sign-in screen included, from the catalogs in both
// languages, and no layout hides it; the status page, for a deployment administrator only.

const DB_URL =
  process.env.SUPABASE_DB_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres";

function grantAdmin(email: string) {
  if (!/^e2e-[0-9a-f-]{36}@example\.test$/.test(email)) throw new Error("unexpected e-mail");
  execFileSync("psql", [
    DB_URL,
    "-v",
    "ON_ERROR_STOP=1",
    "-Atc",
    `insert into public.deployment_admin_grant (user_id, action, display_name, granted_by_name)
     select id, 'grant', 'E2E Admin', 'E2E operator' from auth.users where email = '${email}'`,
  ]);
}

/** The label is shown, in this locale, and is the topmost element where it stands. */
async function expectLabel(page: Page, locale: Locale) {
  const label = page.getByTestId("research-preview");
  await expect(label).toBeVisible();
  await expect(label).toContainText(translate(locale, "preview.label"));
  await expect(label).toBeInViewport();
  const covered = await label.evaluate((element) => {
    const box = element.getBoundingClientRect();
    const y = box.top + box.height / 2;
    return [0.1, 0.5, 0.9].some((fraction) => {
      const top = document.elementFromPoint(box.left + box.width * fraction, y);
      return !top || !element.contains(top);
    });
  });
  expect(covered).toBe(false);
}

for (const locale of ["en", "fr"] as const) {
  const t = (key: Parameters<typeof translate>[1]) => translate(locale, key);

  test(`research preview on every screen, and the status page (${locale})`, async ({ page }) => {
    test.setTimeout(180_000);
    await page.context().clearCookies();
    await page.goto("/login");
    const language = page.getByLabel(translate("en", "language.label"));
    await expect(language).toBeEnabled();
    await language.selectOption(locale);
    await expect(page.locator("html")).toHaveAttribute("lang", locale);
    await expectLabel(page, locale);

    // Second-factor screen, then the projects.
    const email = `e2e-${randomUUID()}@example.test`;
    await page.getByLabel(t("auth.email")).fill(email);
    await page.getByLabel(t("auth.password")).fill(`pw-${randomUUID()}`);
    await page.getByRole("button", { name: t("auth.signUp"), exact: true }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("secondFactor.title"));
    await expectLabel(page, locale);
    await passSecondFactor(page, locale);
    await expect(page).toHaveURL(/\/projects$/);
    await expectLabel(page, locale);

    // Still there after scrolling a long screen, above the sticky sidebar.
    await page.setViewportSize({ width: 1280, height: 400 });
    await page.mouse.wheel(0, 2000);
    await expectLabel(page, locale);
    await page.setViewportSize({ width: 1280, height: 720 });

    // The status page: refused to an account without deployment rights.
    await page.goto("/settings/status");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("status.title"));
    await expect(page.getByText(t("status.forbidden"))).toBeVisible();
    await expectLabel(page, locale);

    // A deployment administrator sees every part, each with its state.
    grantAdmin(email);
    await page.reload();
    await expandMenu(page, { name: translate(locale, "nav.status") });
    await expect(page.getByRole("link", { name: translate(locale, "nav.status") })).toBeVisible();
    for (const part of [
      "application",
      "database",
      "auth",
      "storage",
      "qdrant",
      "model",
      "sandbox",
      "engine",
      "lean",
      "mail",
    ] as const)
      await expect(page.locator(`tr[data-part="${part}"]`)).toContainText(
        translate(locale, `status.parts.${part}`),
      );
    // R97: whether e-mail is on, said in the person's words (the server's own setting).
    await expect(page.locator('tr[data-part="mail"]')).toContainText(
      new RegExp(
        [translate(locale, "status.mail.on"), translate(locale, "status.mail.off")]
          .map((text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
          .join("|"),
      ),
    );
    await expectLabel(page, locale);

    // A phone: the label stays one line at the top.
    await page.setViewportSize({ width: 390, height: 700 });
    await expectLabel(page, locale);
  });
}
