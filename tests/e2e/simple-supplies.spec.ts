import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { type Locale, translate, translatePlural } from "../../src/i18n";
import { newUser } from "../db/helpers";
import { must } from "../db/register-setup";
import { passSecondFactor } from "./second-factor";
import { unexplained } from "./tour-help";

// The long-lead supplies in the simple interface (docs/UI-SIMPLE.md): the To do card opens them,
// the late order first, then the one to order soon, the others followed and the equipment with no
// dates folded; recording the order moves the late one to those followed. Fabricated tags only.

test.skip(process.env.E2E_BASE_URL !== undefined, "seeds accounts and reads the local database");

type Who = { email: string; password: string; secret: string };
type Key = Parameters<typeof translate>[1];

async function signIn(page: Page, locale: Locale, who: Who) {
  const t = (key: Key) => translate(locale, key);
  await page.context().clearCookies();
  await page.goto("/login");
  const language = page.getByLabel(translate("en", "language.label"));
  // Enabled once hydrated; the first run after a server start can take a while.
  await expect(language).toBeEnabled({ timeout: 30_000 });
  await language.selectOption(locale);
  await expect(page.locator("html")).toHaveAttribute("lang", locale);
  await page.getByLabel(t("auth.email")).fill(who.email);
  await page.getByLabel(t("auth.password")).fill(who.password);
  await page.getByRole("button", { name: t("auth.signIn"), exact: true }).click();
  await passSecondFactor(page, locale, who.secret);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("projects.title"));
}

/** WCAG 2.1 A and AA rules on the whole page, on a desktop and on a phone: no violation. */
async function expectAccessible(page: Page) {
  // Colours are checked as they settle, not mid-fade.
  await page.addStyleTag({
    content: "*, *::before, *::after { transition: none !important; animation: none !important; }",
  });
  for (const size of [
    { width: 390, height: 844 },
    { width: 1280, height: 800 },
  ]) {
    await page.setViewportSize(size);
    const { violations } = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();
    expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(" ")}`)).toEqual([]);
  }
}

/** A calendar day `days` from today, in UTC: far enough from the bounds not to hang on the hour. */
const day = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

test("a person follows the long-lead supplies and records an order (en)", async ({ page }) => {
  test.setTimeout(240_000);
  const locale = "en" as const;
  const t = (key: Key, values?: Record<string, string | number>) => translate(locale, key, values);
  const owner = await newUser();
  const { id: projectId } = await must(
    owner.db
      .from("project")
      .insert({ name: `E2E ${randomUUID().slice(0, 8)}` })
      .select("id")
      .single(),
  );
  const workPackageId = await must(
    owner.db.rpc("create_work_package", {
      p_project_id: projectId,
      p_code: "CVC",
      p_name: "Heating and ventilation",
      p_trade: "hvac",
    }),
  );
  const line = async (tag: string, designation: string) => {
    await must(
      owner.db.rpc("record_equipment_line", {
        p_work_package_id: workPackageId as string,
        p_tag: tag,
        p_designation: designation,
      }),
    );
    const row = await must(
      owner.db.from("equipment").select("id").eq("project_id", projectId).eq("tag", tag).single(),
    );
    return row.id as string;
  };
  const supply = (equipmentId: string, neededOn: string, weeks: number, orderedOn?: string) =>
    must(
      owner.db.rpc("record_equipment_supply", {
        p_equipment_id: equipmentId,
        p_needed_on: neededOn,
        p_lead_weeks: weeks,
        p_ordered_on: orderedOn,
      }),
    );
  // Late: needed in 30 days with 10 weeks of lead time. Soon: its latest day to order is in 3 days.
  await supply(await line("AHU-01", "Air handling unit"), day(30), 10);
  await supply(await line("FAN-02", "Smoke extract fan"), day(3 + 28), 4);
  await supply(await line("CHL-03", "Chiller"), day(200), 12, day(-5));
  await line("VAV-04", "Variable air volume box");
  const pref = await owner.db
    .from("person_preference")
    .upsert({ ui_mode: "simple" }, { onConflict: "user_id" });
  if (pref.error) throw new Error(pref.error.message);
  await signIn(page, locale, owner);

  // To do opens the supplies: the late order first, then the one to order soon.
  await page.goto(`/projects/${projectId}/today`);
  await page.waitForLoadState("networkidle");
  await page.getByTestId("simple-card-supplies").getByRole("link").first().click();
  const screen = page.getByTestId("simple-supplies");
  await expect(screen).toBeVisible();
  const late = screen.getByTestId("simple-supplies-order_late");
  await expect(late.getByRole("heading", { level: 2 })).toHaveText(
    translatePlural(locale, "simple.supplies.groups.order_late.title", 1),
  );
  await expect(late.getByTestId("simple-supply")).toContainText("AHU-01");
  await expect(screen.getByTestId("simple-supplies-to_order_soon")).toContainText("FAN-02");
  await expect(screen.getByTestId("simple-supplies-followed")).toContainText(
    translatePlural(locale, "simple.supplies.groups.followed.title", 1),
  );
  await expect(screen.getByTestId("simple-supplies-none")).toContainText(
    translatePlural(locale, "simple.supplies.groups.none.title", 1),
  );
  await page.waitForLoadState("networkidle");
  expect(await unexplained(page)).toEqual([]);
  await expectAccessible(page);

  // The order of AHU-01 recorded today: it leaves the late list for those followed.
  const ahu = late.getByTestId("simple-supply");
  await ahu.getByRole("button", { name: t("supplies.form.open") }).click();
  const form = ahu.getByRole("form", { name: t("supplies.form.title", { tag: "AHU-01" }) });
  await form.getByLabel(t("supplies.form.orderedOn")).fill(day(0));
  expect(await unexplained(page)).toEqual([]);
  await form.getByRole("button", { name: t("supplies.form.save") }).click();
  await expect(screen.getByTestId("simple-supplies-order_late")).toHaveCount(0);
  await expect(screen.getByTestId("simple-supplies-followed")).toContainText(
    translatePlural(locale, "simple.supplies.groups.followed.title", 2),
  );

  // The equipment list stays one link away.
  await screen.getByRole("link", { name: t("simple.supplies.openFull") }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("equipment.title"));
});
