import { expect, type Page, test } from "@playwright/test";
import { type Locale, translate } from "../../src/i18n";
import { parisToday } from "../../src/lib/register/rank";
import { addDays } from "../../src/lib/steering/build";
import { equipmentProject } from "../db/equipment-setup";
import { passSecondFactor } from "./second-factor";

// R98: on the equipment screen, a person records the supply dates of a line; the line whose latest
// day to order has passed is listed late, the steering view counts it and raises the alert; an
// order date takes it out of the list. English and French.

async function signIn(
  page: Page,
  locale: Locale,
  who: { email: string; password: string; secret: string },
) {
  const t = (key: Parameters<typeof translate>[1]) => translate(locale, key);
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

for (const locale of ["en", "fr"] as const) {
  const t = (key: Parameters<typeof translate>[1], values?: Record<string, string | number>) =>
    translate(locale, key, values);

  test(`a long-lead supply is listed late until its order date (${locale})`, async ({ page }) => {
    test.setTimeout(180_000);
    const project = await equipmentProject();
    const today = parisToday();
    await signIn(page, locale, project.owner);
    await page.goto(`/projects/${project.projectId}/equipment`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("equipment.title"));
    const late = page.getByTestId("supplies-order_late");
    await expect(late.getByRole("listitem")).toHaveCount(0);

    // Needed in 25 days with a lead time of 4 weeks: the latest day to order was 3 days ago.
    const row = page.getByRole("row", { name: "VEX-02 CVC" });
    await row.getByRole("button", { name: t("supplies.form.open") }).click();
    const form = page.getByRole("form", { name: t("supplies.form.title", { tag: "VEX-02" }) });
    await form.getByLabel(t("supplies.form.neededOn")).fill(addDays(today, 25));
    await form.getByLabel(t("supplies.form.leadWeeks")).fill("4");
    await form.getByRole("button", { name: t("supplies.form.save") }).click();
    await expect(form).toHaveCount(0);
    await expect(row.getByTestId("supply-cell")).toContainText(t("supplies.notOrdered"));
    await expect(late.getByRole("listitem")).toHaveCount(1);
    await expect(late).toContainText("VEX-02");
    await expect(late).toContainText(t("supplies.notApproved", { code: "FT-VEX-02" }));

    // The steering view counts it and raises the alert; its line opens the equipment screen.
    await page.goto(`/projects/${project.projectId}/steering`);
    await expect(page.getByTestId("figure-supplies_order_late-all")).toHaveText("1");
    await expect(page.locator('[data-alert="supply_order_late"]')).toHaveCount(1);

    // An order date placed today takes it out of the list.
    await page.goto(`/projects/${project.projectId}/equipment`);
    await row.getByRole("button", { name: t("supplies.form.open") }).click();
    await form.getByLabel(t("supplies.form.orderedOn")).fill(today);
    await form.getByRole("button", { name: t("supplies.form.save") }).click();
    await expect(form).toHaveCount(0);
    await expect(late.getByRole("listitem")).toHaveCount(0);
    await expect(row.getByTestId("supply-cell")).toContainText(
      t("supplies.orderedOn", { date: "" }).trim(),
    );
  });
}
