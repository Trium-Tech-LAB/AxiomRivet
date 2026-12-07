import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, type Page, test } from "@playwright/test";
import { zipSync } from "fflate";
import { type Locale, translate, translatePlural } from "../../src/i18n";
import { CCAP_DOCX, DPGF_XLSX } from "../fixtures/baseline";
import { CCTP_NUMBERED } from "../fixtures/expected";
import { expandMenu } from "./menu";
import { passSecondFactor } from "./second-factor";

// R8 bulk intake (Done when): from the drop to the confirmed baseline in at most three user
// actions for a set the rules fully classify. Here: one drop of a .zip, one confirmation.

const fixture = (name: string) =>
  readFileSync(fileURLToPath(new URL(`../fixtures/files/${name}`, import.meta.url)));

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

const PIECES = {
  "DCE/CCTP_lot04_CVC_indB_2026-03.pdf": CCTP_NUMBERED.file,
  "DCE/CCAP.docx": CCAP_DOCX.file,
  "DCE/DPGF CVC.xlsx": DPGF_XLSX.file,
  "DCE/Plans/PLN-CVC-SYN-ind B.pdf": "CVC-SYN-001_INDB_VISA2.pdf",
  "DCE/Plans/PLN-CVC-SYN-ind C.pdf": "CVC-SYN-001_INDC_VISA1.pdf",
};

for (const locale of ["en", "fr"] as const) {
  test(`a .zip of pieces enters the baseline in two actions (${locale})`, async ({ page }) => {
    test.setTimeout(180_000);
    const t = (key: Parameters<typeof translate>[1], values?: Record<string, string | number>) =>
      translate(locale, key, values);
    await signUp(page, locale);
    await page.getByLabel(t("projects.name")).fill(`E2E ${randomUUID().slice(0, 8)}`);
    await page.getByRole("button", { name: t("projects.create") }).click();
    const panel = page.getByRole("region", { name: t("specification.title") });

    // Action 1: the drop. Every file comes back with its proposal, nothing imported yet.
    const zip = zipSync(
      Object.fromEntries(
        Object.entries(PIECES).map(([path, name]) => [path, new Uint8Array(fixture(name))]),
      ),
    );
    await panel.getByLabel(t("intake.files")).setInputFiles({
      name: "marche.zip",
      mimeType: "application/zip",
      buffer: Buffer.from(zip),
    });
    const table = panel.getByRole("table", { name: t("intake.table") });
    await expect(table.getByRole("row")).toHaveCount(Object.keys(PIECES).length + 1);
    await expect(panel.getByTestId("intake-counts")).toHaveText(
      t("intake.counts", {
        files: 5,
        duplicates: 0,
        superseded: 1,
        unreadable: 0,
        unclassified: 0,
      }),
    );
    const earlier = table.getByRole("row", { name: /ind B\.pdf/ });
    await expect(earlier.getByText(t("intake.status.superseded", { index: "C" }))).toBeVisible();
    await expect(
      table.getByLabel(t("intake.kindOf", { file: "marche.zip/DCE/DPGF CVC.xlsx" })),
    ).toHaveValue("dpgf");
    await expect(panel.getByRole("heading", { level: 3 })).toHaveCount(0);

    // Action 2: the confirmation. The pieces are imported, the earlier index out of force.
    await panel.getByRole("button", { name: translatePlural(locale, "intake.confirm", 5) }).click();
    await expect(panel.getByText(t("intake.result", { imported: 5, failed: 0 }))).toBeVisible();
    await expect(panel.getByRole("heading", { level: 3 })).toHaveCount(5);

    await expandMenu(page, { name: t("contract.open") });
    await page.getByRole("link", { name: t("contract.open") }).click();
    const earlierPiece = page.getByRole("row", { name: /PLN-CVC-SYN-ind B\.pdf/ });
    await expect(
      earlierPiece.getByRole("cell", { name: t("contract.no"), exact: true }),
    ).toBeVisible();
    const later = page.getByRole("row", { name: /PLN-CVC-SYN-ind C\.pdf/ });
    await expect(later.getByRole("cell", { name: t("contract.yes"), exact: true })).toBeVisible();
  });
}
