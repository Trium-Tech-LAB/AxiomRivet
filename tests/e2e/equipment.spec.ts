import { expect, type Page, test } from "@playwright/test";
import { type Locale, translate } from "../../src/i18n";
import { equipmentProject } from "../db/equipment-setup";
import { passSecondFactor } from "./second-factor";

// R22b: on the fabricated schematic, each tag read in its text layer opens its line and its
// datasheet beside the drawing; on the fabricated scanned drawing, the screen says the tags cannot
// be read, and a tag placed by hand opens its line.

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

  test(`each tag of the schematic opens its line and its datasheet (${locale})`, async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const project = await equipmentProject();
    await signIn(page, locale, project.owner);
    await page.goto(`/projects/${project.projectId}/equipment`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("equipment.title"));
    await page.getByLabel(t("equipment.viewer.drawing")).selectOption({ label: "SCH-CVC-001 A" });

    const drawing = page.getByTestId("equipment-drawing");
    const panel = page.getByTestId("equipment-line");
    for (const [tag, datasheet, file] of [
      ["CTA-01", "FT-CTA-01", "datasheet-ahu-en.pdf"],
      ["VEX-02", "FT-VEX-02", "datasheet-vex-02.docx"],
    ] as const) {
      await drawing.getByRole("button", { name: tag, exact: true }).click();
      // The line of the schematic's own package (CTA-01 is listed in DES too).
      await expect(panel.getByRole("heading", { level: 3 })).toHaveText(`${tag} · CVC`);
      await expect(panel.getByTestId("equipment-datasheet")).toContainText(datasheet);
      await expect(panel.getByTestId("equipment-datasheet")).toContainText(
        t("equipment.index", { index: "A" }),
      );
      await expect(panel.getByTestId("source-title")).toHaveText(file);
    }
    // A tag on no line of the package says so.
    await drawing.getByRole("button", { name: "DSF-01", exact: true }).click();
    await expect(page.getByTestId("equipment-clicked")).toHaveText(
      t("equipment.panel.notListed", { tag: "DSF-01" }),
    );
    await expect(page.getByTestId("equipment-notice")).toHaveCount(0);
  });

  test(`a tag placed by hand on the scanned drawing opens its line (${locale})`, async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const project = await equipmentProject();
    await signIn(page, locale, project.owner);
    await page.goto(`/projects/${project.projectId}/equipment`);
    await page.getByLabel(t("equipment.viewer.drawing")).selectOption({ label: "PLN-CVC-002 A" });
    await expect(page.getByTestId("equipment-notice")).toHaveText(t("equipment.viewer.noText"));

    // The list beside the drawing, then the tag placed where it is drawn on the scan.
    const drawing = page.getByTestId("equipment-drawing");
    const panel = page.getByTestId("equipment-line");
    await page
      .getByRole("navigation", { name: t("equipment.panel.list") })
      .getByRole("button", { name: /^VEX-02/ })
      .click();
    await panel
      .getByRole("button", { name: t("equipment.viewer.place", { tag: "VEX-02" }) })
      .click();
    await drawing
      .getByRole("button", { name: t("equipment.viewer.placeHere") })
      .click({ position: { x: 300, y: 150 } });
    const marker = drawing.getByRole("button", { name: "VEX-02", exact: true });
    await expect(marker).toBeVisible();

    // Another line shown, then the placed tag opens its own.
    await page
      .getByRole("row", { name: "CTA-01 CVC" })
      .getByRole("button", { name: t("equipment.lines.open") })
      .click();
    await expect(panel.getByRole("heading", { level: 3 })).toHaveText("CTA-01 · CVC");
    await marker.click();
    await expect(panel.getByRole("heading", { level: 3 })).toHaveText("VEX-02 · CVC");
    await expect(panel.getByTestId("equipment-datasheet")).toContainText("FT-VEX-02");
  });
}
