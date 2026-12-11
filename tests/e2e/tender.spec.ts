import { randomUUID } from "node:crypto";
import { expect, type Page, test } from "@playwright/test";
import { type Locale, translate, translatePlural } from "../../src/i18n";
import { newUser } from "../db/helpers";
import {
  buildTenderFile,
  PRICING_STUDY,
  SCANNED_PAGE,
  TAKEOFF,
  TENDER_FILES,
  UNSUPPORTED_FILE,
} from "../fixtures/tender";
import { expandMenu } from "./menu";
import { passSecondFactor } from "./second-factor";

// R86: the tender file's own screen. One drop of a fabricated .zip is examined and nothing is
// kept; a person records for each file whether it was internal or submitted, confirms, and the
// pieces are listed with what was read of them, without an amount. A member who is not named
// has neither the menu line nor the screen.

type Account = Awaited<ReturnType<typeof newUser>>;
const QUOTE = "Devis fournisseur CTA.pdf";

async function signIn(page: Page, who: Account, locale: Locale) {
  const t = (key: Parameters<typeof translate>[1]) => translate(locale, key);
  await page.context().clearCookies();
  await page.goto("/login");
  const language = page.getByLabel(translate("en", "language.label"));
  await expect(language).toBeEnabled();
  await language.selectOption(locale);
  await expect(page.locator("html")).toHaveAttribute("lang", locale);
  await expect(page.getByLabel(t("language.label"))).toBeEnabled();
  await page.getByLabel(t("auth.email")).fill(who.email);
  await page.getByLabel(t("auth.password")).fill(who.password);
  await page.getByRole("button", { name: t("auth.signIn"), exact: true }).click();
  await passSecondFactor(page, locale, who.secret);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("projects.title"));
}

for (const locale of ["en", "fr"] as const) {
  test(`the tender file: drop, confirmation, pieces and readers (${locale})`, async ({ page }) => {
    test.setTimeout(240_000);
    const t = (key: Parameters<typeof translate>[1], values?: Record<string, string | number>) =>
      translate(locale, key, values);
    const [owner, checker] = await Promise.all([newUser(), newUser()]);
    const created = await owner.db
      .from("project")
      .insert({ name: `E2E ${randomUUID().slice(0, 8)}` })
      .select("id")
      .single();
    if (created.error) throw new Error(created.error.message);
    const projectId = created.data.id;
    const granted = await owner.db.rpc("grant_role", {
      p_project_id: projectId,
      p_email: checker.email,
      p_role: "checker",
    });
    if (granted.error) throw new Error(granted.error.message);
    const { zip } = await buildTenderFile();

    // The owner finds the screen in the menu.
    await signIn(page, owner, locale);
    await page.goto(`/projects/${projectId}`);
    await expandMenu(page, { name: t("tender.open"), exact: true });
    await page.getByRole("link", { name: t("tender.open"), exact: true }).click();
    await expect(page.getByRole("heading", { level: 1, name: t("tender.title") })).toBeVisible();
    await expect(page.getByText(t("tender.statement"))).toBeVisible();
    await expect(page.getByText(t("tender.pieces.none"))).toBeVisible();
    await expect(page.getByLabel(t("language.label")).first()).toBeEnabled();

    // The drop: every file is listed, nothing is in the tender file yet.
    await page.getByLabel(t("intake.files")).setInputFiles({
      name: "offre.zip",
      mimeType: "application/zip",
      buffer: Buffer.from(zip),
    });
    await expect(page.getByTestId("tender-drop-counts")).toHaveText(
      t("tender.drop.counts", {
        files: TENDER_FILES.length + 1,
        inTender: 0,
        duplicates: 0,
        blocked: 1,
        unclassified: 0,
      }),
      { timeout: 60_000 },
    );
    const examined = page.getByRole("table", { name: t("tender.drop.table") });
    await expect(examined.getByRole("row")).toHaveCount(TENDER_FILES.length + 2);
    await expect(examined.getByRole("row").filter({ hasText: UNSUPPORTED_FILE })).toContainText(
      t("tender.drop.status.blocked"),
    );
    await expect(page.getByText(t("tender.pieces.none"))).toBeVisible();
    // Nothing can be confirmed before a person records each standing.
    const confirm = (count: number) =>
      page.getByRole("button", { name: translatePlural(locale, "tender.drop.confirm", count) });
    await expect(confirm(0)).toBeDisabled();
    // The preview the columns are mapped from shows no digit: the price column is found by its
    // title, and no cell of it is shown.
    const study = `offre.zip/${PRICING_STUDY.path}`;
    await expect(page.getByLabel(t("tender.drop.price", { file: study }))).toHaveValue("E");
    await expect(page.getByLabel(t("tender.drop.designation", { file: study }))).toHaveValue("B");
    await expect(examined).not.toContainText("98765");
    await expect(examined).not.toContainText("87 654");

    for (const file of TENDER_FILES)
      await page
        .getByLabel(t("tender.drop.standingOf", { file: `offre.zip/${file.path}` }))
        .selectOption(file.kind === "technical_memo" ? "submitted" : "internal");
    await confirm(TENDER_FILES.length).click();
    await expect(
      page.getByText(t("tender.drop.result", { imported: TENDER_FILES.length, failed: 0 })),
    ).toBeVisible({ timeout: 90_000 });

    // The pieces, with what was read of each: counts, never an amount.
    const pieces = page.getByTestId("tender-piece");
    await expect(pieces).toHaveCount(TENDER_FILES.length);
    const row = (path: string) => pieces.filter({ hasText: path.replace(/^.*\//, "") });
    await expect(row(PRICING_STUDY.path)).toContainText(t("tender.kinds.pricing_study"));
    await expect(row(PRICING_STUDY.path)).toContainText(
      t("tender.pieces.rows", {
        read: PRICING_STUDY.rows.length,
        rows: PRICING_STUDY.sourceEntries,
        skipped: PRICING_STUDY.skipped,
      }),
    );
    await expect(row(PRICING_STUDY.path)).toContainText(
      t("tender.pieces.prices", { filled: 4, empty: 2, mention: 1, unread: 2 }),
    );
    await expect(row(TAKEOFF.path)).not.toContainText(
      t("tender.pieces.prices", { filled: 0, empty: 0, mention: 0, unread: 0 }).slice(0, 12),
    );
    await expect(row(SCANNED_PAGE.path)).toContainText(
      translatePlural(locale, "tender.pieces.pagesWithoutText", 1, { pages: SCANNED_PAGE.pages }),
    );
    await expect(row("DCE/Plan CTA.pdf")).toContainText(t("tender.pieces.nothingRead"));
    await expect(row("DCE/CCTP CVC indice A.docx")).toContainText(
      t("tender.pieces.index", { index: "A" }),
    );
    await expect(
      row("Mémoire technique.docx").getByLabel(
        t("tender.pieces.standingOf", { file: "Mémoire technique.docx" }),
      ),
    ).toHaveValue("submitted");
    const main = page.getByRole("main");
    await expect(main).not.toContainText("98765");
    await expect(main).not.toContainText("87 654");
    await expect(main).not.toContainText("76543");
    await expect(main).not.toContainText("%");

    // The stored file comes back as bytes in the server's answer: no link is issued.
    const download = page.waitForEvent("download");
    await row(QUOTE)
      .getByRole("button", { name: t("tender.pieces.downloadOf", { file: QUOTE }) })
      .click();
    expect((await download).suggestedFilename()).toBe(QUOTE);
    expect((await download).url()).toMatch(/^blob:/);

    // A standing is corrected from the list.
    const letter = row("Lettre d'offre.docx").getByLabel(
      t("tender.pieces.standingOf", { file: "Lettre d'offre.docx" }),
    );
    await letter.selectOption("submitted");
    await expect(letter).toHaveValue("submitted");

    // Readers: the checker reads the whole project and is not named; named, then withdrawn.
    const readers = page.getByRole("table", { name: t("tender.readers.table") });
    const account = readers.getByRole("row").filter({ hasText: checker.email });
    await expect(account).toContainText(t("tender.readers.basis.none"));
    await page
      .getByRole("button", { name: t("tender.readers.nameOf", { email: checker.email }) })
      .click();
    await expect(
      page.getByRole("button", { name: t("tender.readers.withdrawOf", { email: checker.email }) }),
    ).toBeVisible();
    await expect(account).not.toContainText(t("tender.readers.basis.none"));
    await page
      .getByRole("button", { name: t("tender.readers.withdrawOf", { email: checker.email }) })
      .click();
    await expect(account).toContainText(t("tender.readers.basis.none"));

    // For the member who is not named, the line is not in the menu and the screen does not exist.
    await signIn(page, checker, locale);
    await page.goto(`/projects/${projectId}/today`);
    await expandMenu(page, { name: t("contract.open"), exact: true });
    // No entry leads to the tender file's section, so none of its tabs can be reached.
    await expect(page.locator('a[data-section="tender"]')).toHaveCount(0);
    await expect(page.getByRole("link", { name: t("tender.open"), exact: true })).toHaveCount(0);
    await page.goto(`/projects/${projectId}/tender`);
    await expect(page.getByText("Not Found")).toBeVisible();
    await expect(page.getByRole("heading", { name: t("tender.title") })).toHaveCount(0);
    await expect(page.getByTestId("tender-piece")).toHaveCount(0);
  });
}
