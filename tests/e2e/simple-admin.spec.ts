import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { type Locale, translate } from "../../src/i18n";
import { type Db, newUser, ownerSql } from "../db/helpers";
import { passSecondFactor } from "./second-factor";

// The simple interface, part 7 (docs/UI-SIMPLE.md): the server's administrator opens on what the
// server waits for from them, then a tile per server setting; a member who does not administer
// the server sees only their projects.

test.skip(process.env.E2E_BASE_URL !== undefined, "seeds accounts and reads the local database");

type Who = { email: string; password: string; secret: string; db: Db; userId: string };
type Key = Parameters<typeof translate>[1];

async function signIn(page: Page, locale: Locale, who: Who) {
  const t = (key: Key) => translate(locale, key);
  await page.context().clearCookies();
  await page.goto("/login");
  const language = page.getByLabel(translate("en", "language.label"));
  await expect(language).toBeEnabled();
  await language.selectOption(locale);
  await expect(page.locator("html")).toHaveAttribute("lang", locale);
  await page.getByLabel(t("auth.email")).fill(who.email);
  await page.getByLabel(t("auth.password")).fill(who.password);
  await page.getByRole("button", { name: t("auth.signIn"), exact: true }).click();
  await passSecondFactor(page, locale, who.secret);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("projects.title"));
}

async function expectAccessible(page: Page) {
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(" ")}`)).toEqual([]);
}

async function simple(who: Who) {
  const { error } = await who.db
    .from("person_preference")
    .upsert({ ui_mode: "simple" }, { onConflict: "user_id" });
  if (error) throw new Error(error.message);
}

test("the server's administrator opens on the server's actions and settings (fr)", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const locale = "fr";
  const t = (key: Key) => translate(locale, key);
  const [admin, member] = await Promise.all([newUser(), newUser()]);
  await Promise.all([simple(admin), simple(member)]);
  ownerSql(`insert into public.deployment_admin_grant (user_id, action, display_name,
    granted_by_name) values ('${admin.userId}', 'grant', 'Admin', 'Operator')`);
  try {
    await signIn(page, locale, admin);
    const home = page.getByTestId("simple-admin");
    await expect(home).toBeVisible();
    await expect(page.getByLabel(t("language.label"))).toBeEnabled();
    // A tile per server setting, each opening its screen.
    for (const tile of [
      "model",
      "mail",
      "accounts",
      "references",
      "search",
      "classification",
      "api",
      "status",
      "validations",
    ])
      await expect(home.getByTestId(`simple-admin-tile-${tile}`)).toBeVisible();
    // Either the server's actions, each opening its settings screen, or a line saying none waits.
    const actions = home.locator('[data-testid^="simple-admin-"]').filter({
      has: page.getByRole("link"),
      hasNot: page.locator('[data-testid^="simple-admin-tile-"]'),
    });
    if ((await page.getByTestId("simple-admin-none").count()) === 0)
      expect(await actions.count()).toBeGreaterThan(0);
    await expectAccessible(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await expectAccessible(page);
    await page.setViewportSize({ width: 1280, height: 800 });
    await home.getByTestId("simple-admin-tile-accounts").click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("accounts.title"));

    // A member who does not administer the server sees only their projects.
    await signIn(page, locale, member);
    await expect(page.getByTestId("simple-admin")).toHaveCount(0);
  } finally {
    ownerSql(`insert into public.deployment_admin_grant (user_id, action, display_name,
      granted_by_name) values ('${admin.userId}', 'revoke', 'Admin', 'Operator')`);
  }
});
