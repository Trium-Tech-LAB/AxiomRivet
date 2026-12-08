import { expect, type Page, test } from "@playwright/test";
import { type Locale, translate } from "../../src/i18n";
import { enterRows, fireDetectionProject } from "../db/fire-detection-setup";
import { enterZones } from "../db/smoke-setup";
import { expandMenu } from "./menu";
import { passSecondFactor } from "./second-factor";

// R61: on the fire safety system screen, the fire safety statement; a person enters a safety zone
// of the fabricated correspondence table, and each planted gap against the smoke zones of the
// smoke control note is listed with both sources, counted, reported where it is listed, and a
// withdrawn safety zone leaves the counts.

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
  test(`the correspondence table is reconciled with smoke control, possible gaps only (${locale})`, async ({
    page,
  }) => {
    test.setTimeout(240_000);
    const t = (key: Parameters<typeof translate>[1], values?: Record<string, string | number>) =>
      translate(locale, key, values);
    const project = await fireDetectionProject();
    await enterZones(project.owner.db, project.docs.note);
    // Two rows entered beforehand; the person enters ZD-1 on the screen.
    await enterRows(project.owner.db, project.table, ["ZD-2", "CF-3"]);

    await signIn(page, locale, project.owner);
    await page.goto(`/projects/${project.projectId}`);
    await expandMenu(page, { name: t("fireDetection.open"), exact: true });
    await page.getByRole("link", { name: t("fireDetection.open"), exact: true }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("fireDetection.title"));
    await expect(page.getByTestId("fire-safety")).toContainText(t("checks.fireSafetyLine"));
    await expect(page.getByTestId("fire-detection-indicative")).toHaveText(
      t("fireDetection.indicative"),
    );
    await expect(page.getByTestId("fire-detection-drawings-off")).toHaveText(
      t("fireDetection.drawingsOff"),
    );

    const form = page.getByRole("form", { name: t("fireDetection.form.title") });
    await form.getByLabel(t("fireDetection.form.zone")).fill("ZD-1");
    await form.getByLabel(t("fireDetection.form.detection")).fill("ZDI-1, ZDI-2");
    await form.getByLabel(t("fireDetection.form.devices")).fill("ved-11, VDF-11, OAA-11, VDF-13");
    const fragment = form.getByLabel(t("fireDetection.form.fragment"));
    const option = fragment.locator("option").filter({ hasText: "ZS ZD-1 : ZDI-1" });
    await fragment.selectOption((await option.first().getAttribute("value")) ?? "");
    await form.getByLabel(t("fireDetection.form.passage")).fill("ZS ZD-1 : ZDI-1, ZDI-2");
    await form.getByRole("button", { name: t("fireDetection.form.save") }).click();
    await expect(page.getByTestId("row-ZD-1")).toContainText("VED-11, VDF-11, OAA-11, VDF-13");

    const counts = page.getByTestId("fire-detection-counts");
    await expect(counts).toContainText(
      t("fireDetection.counts.zones", {
        rows: 3,
        smokeZones: 3,
        matched: 2,
        smokeZoneWithoutRow: 1,
        rowZoneNotSmoke: 1,
      }),
    );
    await expect(counts).toContainText(
      t("fireDetection.counts.devices", {
        compared: 7,
        smokeItemNotOperated: 1,
        operatedItemNotInZone: 1,
        smokeItemNotRead: 0,
        found: 6,
      }),
    );
    await expect(
      page.getByTestId("fire-detection-smoke-zone-without-row").getByTestId("zone-ES-1"),
    ).toBeVisible();
    await expect(
      page.getByTestId("fire-detection-row-zone-not-smoke").getByTestId("zone-CF-3"),
    ).toContainText("ZS CF-3 : ZDI-4");
    const notOperated = page
      .getByTestId("fire-detection-smoke-item-not-operated")
      .getByTestId("item-VDF-12");
    await expect(notOperated).toContainText(
      t("fireDetection.item", {
        zone: "ZD-1",
        kind: t("fireDetection.kinds.device"),
        tag: "VDF-12",
      }),
    );
    // Both sources: the note's zone and the table's row.
    await expect(notOperated).toContainText("Zone ZD-1 : ventilateur");
    await expect(notOperated).toContainText("ZS ZD-1 : ZDI-1, ZDI-2");
    await expect(
      page.getByTestId("fire-detection-operated-item-not-in-zone").getByTestId("item-VDF-13"),
    ).toBeVisible();
    // An item found (VED-11 operated in its zone) is never listed.
    await expect(
      page.getByTestId("fire-detection-smoke-item-not-operated").getByTestId("item-VED-11"),
    ).toHaveCount(0);

    // A possible gap is reported where it is listed.
    await notOperated.getByRole("button", { name: t("feedback.button") }).click();
    await notOperated.getByLabel(t("feedback.categories.wrong")).check();
    await notOperated.getByRole("button", { name: t("feedback.send") }).click();
    await expect(notOperated.getByText(t("feedback.sent"))).toBeVisible();
    const reports = await project.owner.db
      .from("feedback")
      .select("subject_kind, subject_key, detail")
      .eq("project_id", project.projectId);
    expect(reports.data).toMatchObject([
      {
        subject_kind: "fire_detection_reconciliation_item",
        subject_key: "fire_detection_reconciliation",
        detail: { list: "smoke_item_not_operated", tag: "VDF-12" },
      },
    ]);

    // Withdrawn, the compartment leaves the table and the counts.
    await page
      .getByRole("button", { name: t("fireDetection.rows.withdraw", { zone: "CF-3" }) })
      .click();
    await expect(page.getByTestId("row-CF-3")).toHaveCount(0);
    await expect(counts).toContainText(
      t("fireDetection.counts.zones", {
        rows: 2,
        smokeZones: 3,
        matched: 2,
        smokeZoneWithoutRow: 1,
        rowZoneNotSmoke: 0,
      }),
    );
  });
}
