import { expect, type Page, test } from "@playwright/test";
import { type Locale, translate } from "../../src/i18n";
import { pointsProject } from "../db/points-setup";
import { passSecondFactor } from "./second-factor";

// R100, part 2: the control points list against the equipment list, in English and French. A
// person chooses the tag column of the imported list; the screen carries the "not validated"
// label and the fire safety statement, lists each planted gap with its source, counts what is
// found, and states no absence of gap.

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

  test(`the points list is read by its tag column and lists possible gaps only (${locale})`, async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const project = await pointsProject();
    await signIn(page, locale, project.owner);
    await page.goto(`/projects/${project.projectId}/points`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("points.title"));
    await expect(page.getByTestId("points-indicative")).toHaveText(t("points.indicative"));
    await expect(page.getByTestId("fire-safety")).toContainText(t("checks.fireSafetyLine"));
    await expect(page.getByTestId("points-no-list")).toHaveText(t("points.noReading"));
    await expect(page.getByTestId("points-line_not_in_points")).toContainText(
      t("points.gaps.empty"),
    );

    const form = page.getByRole("form", {
      name: t("points.form.title", { document: "LDP-CVC-001 A" }),
    });
    await expect(form.getByLabel(t("points.form.sheet"))).toHaveValue("Points");
    await form.getByLabel(t("points.form.headerRow")).fill("1");
    await form.getByLabel(t("points.form.tagColumn")).fill("A");
    await form.getByRole("checkbox", { name: "SMK", exact: true }).check();
    await form.getByRole("button", { name: t("points.form.record") }).click();

    const list = (name: string) => page.getByTestId(`points-${name}`);
    await expect(list("line_not_in_points").getByRole("listitem")).toHaveCount(2);
    await expect(list("line_not_in_points")).toContainText("DSF-05");
    await expect(list("line_not_in_points")).toContainText("VEX-03");
    await expect(list("points_not_on_list").getByTestId("point-VEX-09")).toContainText("A5");
    await expect(list("shared_tag")).toContainText("CTA-01");
    await expect(list("row_not_read").getByRole("listitem")).toHaveCount(2);
    await expect(list("not_sought")).toContainText("PAC-01");
    await expect(page.getByTestId("points-counts")).toContainText(
      t("points.counts.found", { count: 2 }),
    );
    // What is found is counted, never listed.
    await expect(page.getByTestId("point-VEX-02")).toHaveCount(0);
    await expect(page.getByTestId("point-DSF-04")).toHaveCount(0);
    await expect(page.getByTestId("points-no-list")).toHaveCount(0);
  });
}
