import { expect, type Page, test } from "@playwright/test";
import { type Locale, translate } from "../../src/i18n";
import { loadsProject } from "../db/loads-setup";
import { passSecondFactor } from "./second-factor";

// R100, part 1: the electrical loads reconciled between trades, in English and French. The screen
// carries the "not validated" label and the fire safety statement, lists each planted gap with
// its sources, counts what is found, and states no absence of gap.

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

  test(`the electrical loads between trades list possible gaps only (${locale})`, async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const project = await loadsProject();
    await signIn(page, locale, project.owner);
    await page.goto(`/projects/${project.projectId}/loads`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("loads.title"));
    await expect(page.getByTestId("loads-indicative")).toHaveText(t("loads.indicative"));
    await expect(page.getByTestId("fire-safety")).toContainText(t("checks.fireSafetyLine"));

    const list = (name: string) => page.getByTestId(`loads-${name}`);
    await expect(list("stated_not_in_balance").getByRole("listitem")).toHaveCount(2);
    await expect(list("stated_not_in_balance")).toContainText("VEX-03");
    await expect(list("stated_not_in_balance")).toContainText("VEX-04");
    const differ = list("powers_differ").locator('[data-testid^="load-VEX-02-"]');
    await expect(differ).toHaveCount(2);
    await expect(differ.first()).toContainText("1.1 kW");
    await expect(differ.first()).toContainText("1.5 kW");
    await expect(differ.first()).toContainText("NDC-ELE-BIL A");
    await expect(differ.nth(1)).toContainText("0,55 kW");
    await expect(list("balance_not_on_list")).toContainText("DSF-09");
    await expect(list("not_sought")).toContainText("PAC-01");
    // What is found is counted, never listed: CTA-01 is in no list.
    await expect(page.getByTestId("loads-counts")).toContainText(
      t("loads.counts.sameValue", { count: 1 }),
    );
    await expect(page.getByTestId("loads-counts")).toContainText(
      t("loads.counts.notElectrical", { count: 1 }),
    );
    await expect(page.locator('[data-testid^="load-CTA-01"]')).toHaveCount(0);
    await expect(page.getByTestId("loads-no-balance")).toHaveCount(0);

    // An account that reads no power balance is told so; an empty list never reads as no gap.
    await signIn(page, locale, project.limited);
    await page.goto(`/projects/${project.projectId}/loads`);
    await expect(page.getByTestId("loads-no-balance")).toHaveText(t("loads.noBalance"));
    await expect(list("stated_not_in_balance")).toContainText(t("loads.lists.empty"));
    await expect(list("not_sought")).toContainText("PAC-01");
  });
}
