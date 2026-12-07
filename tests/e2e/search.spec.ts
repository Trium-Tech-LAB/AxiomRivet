import { randomUUID } from "node:crypto";
import { expect, type Locator, type Page, test } from "@playwright/test";
import ExcelJS from "exceljs";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { type Locale, translate } from "../../src/i18n";
import {
  importSpecificationFile,
  type PieceOptions,
} from "../../src/lib/specification/import.server";
import { newUser } from "../db/helpers";
import { expandMenu } from "./menu";
import { passSecondFactor } from "./second-factor";

// The suite runs in both search modes (CI runs it again with SEARCH_MODE=hybrid). In hybrid mode
// the vector index adds the nearest fragments after the full-text hits: a count is a floor there.
const HYBRID = process.env.SEARCH_MODE === "hybrid";
async function expectHits(hits: Locator, count: number) {
  if (HYBRID) await expect.poll(() => hits.count()).toBeGreaterThanOrEqual(count);
  else await expect(hits).toHaveCount(count);
}

// R9 (Done when): in both languages, a query on the search screen, filtered by work package and
// kind, and a hit opened in the source viewer at its place. Seeded through the account's own
// client; no model call.

const must = <T>(r: { data: T; error: { message: string } | null }): NonNullable<T> => {
  if (r.error || r.data === null || r.data === undefined)
    throw new Error(r.error?.message ?? "no data");
  return r.data as NonNullable<T>;
};

async function note() {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  pdf.addPage([595, 842]).drawText("1 Objet", { x: 60, y: 760, size: 11, font });
  const second = pdf.addPage([595, 842]);
  second.drawText("2 Registres", { x: 60, y: 760, size: 11, font });
  second.drawText("Chaque clapet coupe-feu porte un registre de visite.", {
    x: 60,
    y: 740,
    size: 11,
    font,
  });
  return pdf.save();
}

async function dpgf(sheetName: string, rows: [string, string, string, number][]) {
  const wb = new ExcelJS.Workbook();
  const sheet = wb.addWorksheet(sheetName);
  sheet.addRow(["N°", "Désignation", "Unité", "Quantité"]);
  for (const row of rows) sheet.addRow(row);
  return new Uint8Array(await wb.xlsx.writeBuffer());
}

async function seed() {
  const { db, email, password, secret } = await newUser();
  const credentials = { email, password, secret };
  const projectId = must(
    await db
      .from("project")
      .insert({ name: `E2E ${randomUUID().slice(0, 8)}` })
      .select()
      .single(),
  ).id;
  const wp = async (code: string, trade: "hvac" | "smoke_control") =>
    must(
      await db.rpc("create_work_package", {
        p_project_id: projectId,
        p_code: code,
        p_name: `Lot ${code}`,
        p_trade: trade,
      }),
    );
  const hvac = await wp("CVC", "hvac");
  const smoke = await wp("DSF", "smoke_control");
  const piece = async (name: string, bytes: Uint8Array, options: PieceOptions) => {
    const result = await importSpecificationFile(db, projectId, { name, type: "", bytes }, options);
    if (!result.ok) throw new Error(`import of ${name}: ${result.error}`);
  };
  const mapping = { designation: "B", unit: "C", quantity: "D" };
  await piece("cctp-cvc.pdf", await note(), { workPackageIds: [hvac] });
  await piece(
    "dpgf-cvc.xlsx",
    await dpgf("Prix CVC", [
      ["1", "Gaine circulaire Ø160", "ml", 12],
      ["2", "Clapet coupe-feu Ø160", "u", 7],
    ]),
    { kind: "dpgf", dpgf: { sheet: "Prix CVC", mapping }, workPackageIds: [hvac] },
  );
  await piece("dpgf-dsf.xlsx", await dpgf("Prix DSF", [["1", "Clapet de désenfumage", "u", 4]]), {
    kind: "dpgf",
    dpgf: { sheet: "Prix DSF", mapping },
    workPackageIds: [smoke],
  });
  return { credentials, projectId };
}

async function signIn(
  page: Page,
  locale: Locale,
  credentials: { email: string; password: string; secret: string },
) {
  const t = (key: Parameters<typeof translate>[1]) => translate(locale, key);
  await page.context().clearCookies();
  await page.goto("/login");
  const language = page.getByLabel(translate("en", "language.label"));
  await expect(language).toBeEnabled();
  await language.selectOption(locale);
  await expect(page.locator("html")).toHaveAttribute("lang", locale);
  await page.getByLabel(t("auth.email")).fill(credentials.email);
  await page.getByLabel(t("auth.password")).fill(credentials.password);
  await page.getByRole("button", { name: t("auth.signIn"), exact: true }).click();
  await passSecondFactor(page, locale, credentials.secret);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("projects.title"));
}

for (const locale of ["en", "fr"] as const) {
  test(`search, filter and open a hit in the source viewer (${locale})`, async ({ page }) => {
    test.setTimeout(180_000);
    const t = (key: Parameters<typeof translate>[1], vars?: Record<string, string | number>) =>
      translate(locale, key, vars);
    const { credentials, projectId } = await seed();
    await signIn(page, locale, credentials);

    // From the project, the search entry.
    await page.goto(`/projects/${projectId}`);
    await expandMenu(page, { name: t("search.open") });
    await page.getByRole("link", { name: t("search.open") }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("search.title"));

    // A query, with the keyboard: the three pieces answer.
    const box = page.getByRole("searchbox", { name: t("search.query") });
    await box.fill("clapet");
    await box.press("Enter");
    const results = page.getByRole("list", { name: t("search.title") });
    const hits = results.getByRole("listitem");
    await expectHits(hits, 3);
    for (const file of ["cctp-cvc.pdf", "dpgf-cvc.xlsx", "dpgf-dsf.xlsx"])
      await expect(results).toContainText(file);

    // Filtered by work package and kind: only the DPGF of the HVAC package, with its row.
    await page.getByLabel(t("search.workPackage")).selectOption({ label: "CVC" });
    await page.getByLabel(t("search.kind")).selectOption({ label: t("pieceKinds.dpgf") });
    await expectHits(hits, 1);
    await expect(hits.first()).toContainText("dpgf-cvc.xlsx");
    await expect(hits.first()).toContainText(
      t("specification.location", { sheet: "Prix CVC", row: 3 }),
    );
    await expect(results).not.toContainText("dpgf-dsf.xlsx");

    // The hit opens the workbook at its row, beside the list.
    const viewer = page.getByRole("complementary", { name: t("source.title") });
    await hits.first().getByRole("button").click();
    await expect(viewer.getByTestId("source-title")).toHaveText("dpgf-cvc.xlsx");
    await expect(viewer.getByTestId("sheet-highlight")).toHaveAttribute("data-cell", "B3", {
      timeout: 30_000,
    });
    await viewer.getByRole("button", { name: t("source.close") }).click();
    await expect(viewer).toHaveCount(0);

    // The PDF piece of the package opens on its page, the passage boxed.
    await page.getByLabel(t("search.kind")).selectOption({ label: t("pieceKinds.cctp") });
    await expectHits(hits, 1);
    await expect(hits.first()).toContainText(t("search.page", { page: 2 }));
    await hits.first().getByRole("button").focus();
    await page.keyboard.press("Enter");
    await expect(viewer.getByTestId("source-title")).toHaveText("cctp-cvc.pdf");
    await expect(viewer.getByRole("textbox", { name: t("source.page"), exact: true })).toHaveValue(
      "2",
      { timeout: 30_000 },
    );
    await expect(viewer.getByTestId("pdf-highlight")).not.toHaveCount(0);
  });
}
