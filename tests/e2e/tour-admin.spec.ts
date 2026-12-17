import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { type Locale, translate } from "../../src/i18n";
import { type Db, newUser, ownerSql } from "../db/helpers";
import { passSecondFactor } from "./second-factor";
import { unexplained } from "./tour-help";

// The guided tours of the server administrator's home (docs/UI-SIMPLE.md, "Guided tours"): the
// welcome offered once on the list of projects, its bubbles on the server's actions and settings,
// and the help mode explaining every control there, for the administrator and for a member.

test.skip(process.env.E2E_BASE_URL !== undefined, "seeds accounts and reads the local database");

type Who = { email: string; password: string; secret: string; db: Db; userId: string };
type Key = Parameters<typeof translate>[1];
type Vars = Record<string, string | number>;

async function signIn(page: Page, locale: Locale, who: Who, heading: string | RegExp) {
  const t = (key: Key) => translate(locale, key);
  await page.context().clearCookies();
  await page.goto("/login");
  const language = page.getByLabel(translate("en", "language.label"));
  // Disabled until the page hydrates, which can take longer on the first visit of a run.
  await expect(language).toBeEnabled({ timeout: 30_000 });
  await language.selectOption(locale);
  await expect(page.locator("html")).toHaveAttribute("lang", locale);
  await page.getByLabel(t("auth.email")).fill(who.email);
  await page.getByLabel(t("auth.password")).fill(who.password);
  await page.getByRole("button", { name: t("auth.signIn"), exact: true }).click();
  await passSecondFactor(page, locale, who.secret);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(heading);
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
    .upsert({ ui_mode: "simple", tours_off: false }, { onConflict: "user_id" });
  if (error) throw new Error(error.message);
}

test("the server administrator's home explains itself (fr)", async ({ page }) => {
  test.setTimeout(150_000);
  const locale = "fr";
  const t = (key: Key, vars?: Vars) => translate(locale, key, vars);
  const [admin, member] = await Promise.all([newUser(), newUser()]);
  await Promise.all([simple(admin), simple(member)]);
  ownerSql(`insert into public.deployment_admin_grant (user_id, action, display_name,
    granted_by_name) values ('${admin.userId}', 'grant', 'Admin', 'Operator')`);
  try {
    await signIn(page, locale, admin, new RegExp(`^${t("simple.admin.heading")}`));
    await expect(page.getByTestId("simple-admin")).toHaveAttribute("aria-busy", "false");

    // The welcome is offered once, on the list of projects; no step waits on a click.
    const offer = page.getByTestId("tour-offer");
    await expect(offer).toContainText(
      t("tour.offer.title", { roles: t("tour.audience.serverAdmin") }),
    );
    await expectAccessible(page);
    await page.getByTestId("tour-start").click();
    const bubble = page.getByTestId("tour-bubble");
    // No project yet: the step on the list is left out.
    await expect(bubble).toContainText(t("tour.counter", { step: 1, total: 3 }));
    await expect(bubble).toContainText(t("tour.welcome.cardAdmin"));
    await page.getByTestId("tour-next").click();
    await expect(bubble).toContainText(t("tour.welcome.settingsAdmin"));
    await expectAccessible(page);
    await page.getByTestId("tour-next").click();
    await expect(bubble).toContainText(t("tour.welcome.help"));
    await expect(page.getByTestId("tour-next")).toHaveText(t("tour.done"));
    await page.getByTestId("tour-next").click();
    await expect(bubble).toHaveCount(0);
    // Seen once saved: never offered again, not even after a reload.
    await expect
      .poll(async () => (await admin.db.from("person_preference").select("tours_seen")).data)
      .toEqual([{ tours_seen: ["welcome:serverAdmin"] }]);
    await page.reload();
    await expect(page.getByTestId("simple-admin")).toHaveAttribute("aria-busy", "false");
    await expect(offer).toHaveCount(0);

    // Every control of the page is explained; touching a tile opens nothing.
    await page.getByTestId("tour-help-button").click();
    await page.getByTestId("tour-explain").click();
    expect(await unexplained(page)).toEqual([]);
    await page.getByTestId("simple-admin-tile-accounts").click();
    await expect(page).toHaveURL(/\/projects\/?$/);
    await expect(bubble).toContainText(t("tour.help.adminSettings"));
    await page.getByTestId("tour-help-close").click();
    await page.getByLabel(t("projects.name")).click();
    await expect(bubble).toContainText(t("tour.help.projectsCreate"));
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("tour-help-banner")).toHaveCount(0);

    // A member who does not administer the server: no welcome, every control explained.
    await signIn(page, locale, member, t("projects.title"));
    await expect(offer).toHaveCount(0);
    await page.getByTestId("tour-help-button").click();
    await page.getByTestId("tour-explain").click();
    expect(await unexplained(page)).toEqual([]);
  } finally {
    ownerSql(`insert into public.deployment_admin_grant (user_id, action, display_name,
      granted_by_name) values ('${admin.userId}', 'revoke', 'Admin', 'Operator')`);
  }
});
