import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { expect, type Page, test } from "@playwright/test";
import { type Locale, translate } from "../../src/i18n";
import { CCAP_DOCX, DPGF_XLSX } from "../fixtures/baseline";
import { CCTP_QUANTIFIED_DOCX } from "../fixtures/requirements";
import { expandMenu } from "./menu";
import { passSecondFactor } from "./second-factor";

const fixture = (name: string) =>
  fileURLToPath(new URL(`../fixtures/files/${name}`, import.meta.url));

async function signUp(page: Page, locale: Locale) {
  await page.context().clearCookies();
  await page.goto("/login");
  const t = (key: Parameters<typeof translate>[1]) => translate(locale, key);
  const language = page.getByLabel(translate("en", "language.label"));
  await expect(language).toBeEnabled();
  await language.selectOption(locale);
  await expect(page.locator("html")).toHaveAttribute("lang", locale);
  await page.getByLabel(t("auth.email")).fill(`e2e-${randomUUID()}@example.test`);
  await page.getByLabel(t("auth.password")).fill(`pw-${randomUUID()}`);
  await page.getByRole("button", { name: t("auth.signUp") }).click();
  await passSecondFactor(page, locale);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("projects.title"));
}

const shift = (days: number) => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

for (const locale of ["en", "fr"] as const) {
  test(`work packages and effective dates (${locale})`, async ({ page }) => {
    test.setTimeout(180_000);
    const t = (key: Parameters<typeof translate>[1]) => translate(locale, key);
    await signUp(page, locale);
    await page.getByLabel(t("projects.name")).fill(`E2E ${randomUUID().slice(0, 8)}`);
    await page.getByRole("button", { name: t("projects.create") }).click();
    await page
      .getByLabel(t("specification.file"))
      .setInputFiles(fixture(CCTP_QUANTIFIED_DOCX.file));
    await page.getByRole("button", { name: t("specification.import"), exact: true }).click();
    await expect(page.getByRole("status")).toBeVisible();

    await expandMenu(page, { name: t("contract.open") });
    await page.getByRole("link", { name: t("contract.open") }).click();
    await expect(page.getByRole("heading", { level: 1, name: t("contract.title") })).toBeVisible();

    // A work package with its trade, shown with its localized label.
    await page.getByLabel(t("contract.code")).fill("DES");
    await page.getByLabel(t("contract.name"), { exact: true }).fill("Smoke");
    await page.getByLabel(t("contract.trade")).selectOption("smoke_control");
    await page.getByRole("button", { name: t("contract.add") }).click();
    const packages = page.getByRole("region", { name: t("contract.workPackages") });
    await expect(
      packages.getByRole("cell", { name: t("trades.smoke_control"), exact: true }),
    ).toBeVisible();

    // The imported CCTP is in force from today, common to all work packages until linked.
    const piece = page.getByRole("row", { name: new RegExp(CCTP_QUANTIFIED_DOCX.file) });
    await expect(
      piece.getByRole("cell", { name: t("pieceKinds.cctp"), exact: true }),
    ).toBeVisible();
    await expect(piece.getByText(t("contract.common"))).toBeVisible();
    await piece
      .getByRole("combobox", { name: `${t("contract.link")} ${CCTP_QUANTIFIED_DOCX.file}` })
      .selectOption({ label: "DES" });
    await piece.getByRole("button", { name: t("contract.linkConfirm") }).click();
    await expect(piece.getByText("DES", { exact: true })).toBeVisible();

    // Not in force yesterday; a corrected effective date brings it in.
    await page.getByLabel(t("contract.inForceOn")).fill(shift(-1));
    await expect(piece.getByRole("cell", { name: t("contract.no"), exact: true })).toBeVisible();
    await piece.getByLabel(new RegExp(t("contract.effectiveOn"))).fill(shift(-30));
    await piece.getByRole("button", { name: t("contract.save") }).click();
    await expect(piece.getByRole("cell", { name: t("contract.yes"), exact: true })).toBeVisible();
  });
}

for (const locale of ["en", "fr"] as const) {
  test(`a CCAP and a DPGF, and the order of precedence (${locale})`, async ({ page }) => {
    test.setTimeout(180_000);
    const t = (key: Parameters<typeof translate>[1], values?: Record<string, string | number>) =>
      translate(locale, key, values);
    await signUp(page, locale);
    await page.getByLabel(t("projects.name")).fill(`E2E ${randomUUID().slice(0, 8)}`);
    await page.getByRole("button", { name: t("projects.create") }).click();

    // A CCAP, then a DPGF whose columns are found from its header row.
    const panel = page.getByRole("region", { name: t("specification.title") });
    await panel.getByLabel(t("specification.file")).setInputFiles(fixture(CCAP_DOCX.file));
    await panel.getByLabel(t("specification.kind")).selectOption("ccap");
    await panel.getByRole("button", { name: t("specification.import"), exact: true }).click();
    await expect(panel.getByRole("heading", { level: 3, name: CCAP_DOCX.file })).toBeVisible();
    await panel.getByLabel(t("specification.file")).setInputFiles(fixture(DPGF_XLSX.file));
    await expect(panel.getByLabel(t("specification.kind"))).toHaveValue("dpgf");
    await expect(panel.getByLabel(t("specification.sheet"))).toHaveValue(DPGF_XLSX.sheet);
    await expect(panel.getByLabel(t("specification.columns.designation"))).toHaveValue("B");
    await panel.getByRole("button", { name: t("specification.import"), exact: true }).click();
    const dpgf = panel.getByRole("heading", { level: 3, name: DPGF_XLSX.file });
    await expect(dpgf).toContainText(
      t("specification.reconciliation", {
        rows: DPGF_XLSX.sourceEntries,
        read: DPGF_XLSX.fragments.length,
        skipped: DPGF_XLSX.skipped.length,
      }),
    );
    await dpgf.locator("xpath=..").getByText(t("specification.fragments")).click();
    await expect(
      panel.getByText(t("specification.location", { sheet: DPGF_XLSX.sheet, row: 5 })),
    ).toBeVisible();

    // The order of precedence the CCAP states, entered by a person.
    await expandMenu(page, { name: t("contract.open") });
    await page.getByRole("link", { name: t("contract.open") }).click();
    const precedence = page.getByRole("region", { name: t("contract.precedence") });
    const ranks = precedence.getByRole("listitem");
    await expect(ranks.nth(0)).toContainText(t("pieceKinds.ccap"));
    await expect(ranks.nth(1)).toContainText(t("pieceKinds.dpgf"));
    await precedence.getByRole("button", { name: t("contract.recordPrecedence") }).click();
    await expect(
      precedence.getByRole("button", { name: t("contract.recordPrecedence") }),
    ).toHaveCount(0);
  });
}
