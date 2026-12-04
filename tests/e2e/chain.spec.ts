// PLAN-v1 step 14: import a revision chain, decide the thread links, read the tracking screen,
// import a reply sheet, export. Run once per interface language; every label comes from the catalog.
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { expect, type Page, test } from "@playwright/test";
import ExcelJS from "exceljs";
import { type Locale, type MessageKey, translate, translatePlural } from "../../src/i18n";
import {
  bannedStatusWords,
  bannedVerdictWords,
  findBannedWords,
} from "../../src/i18n/banned-words";
import { en } from "../../src/i18n/en";
import { fr } from "../../src/i18n/fr";
import { CHAIN_FIXTURE } from "../fixtures/chains";
import { passSecondFactor } from "./second-factor";

const fixture = (name: string) =>
  fileURLToPath(new URL(`../fixtures/files/${name}`, import.meta.url));

const CATALOGS = { en, fr } as const;
const [A, , C] = CHAIN_FIXTURE.returns;
const returns: readonly { remarks: readonly { id: string; text: string }[] }[] =
  CHAIN_FIXTURE.returns;
const remark = (id: string) => {
  const found = returns.flatMap((r) => r.remarks).find((m) => m.id === id);
  if (!found) throw new Error(`Unknown fixture remark ${id}`);
  return found.text;
};
const allRemarkTexts = returns.flatMap((r) => r.remarks.map((m) => m.text));
const NO_VALUE = String.fromCharCode(0x2014);

// The sign-up and project helpers start in English: a fresh browser negotiates `en`.
async function signUp(page: Page) {
  await page.context().clearCookies();
  await page.goto("/login");
  await expect(page.getByLabel(en.language.label)).toBeEnabled();
  await page.getByLabel(en.auth.email).fill(`e2e-${randomUUID()}@example.test`);
  await page.getByLabel(en.auth.password).fill(`pw-${randomUUID()}`);
  await page.getByRole("button", { name: en.auth.signUp }).click();
  await passSecondFactor(page, "en");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(en.projects.title);
}

async function createProject(page: Page) {
  await page.getByLabel(en.projects.name).fill(`E2E ${randomUUID().slice(0, 8)}`);
  await page.getByRole("button", { name: en.projects.create }).click();
  await expect(page.getByRole("heading", { level: 2, name: en.specification.title })).toBeVisible();
}

/** A catalog message with one placeholder left open, as a whitespace-tolerant pattern. */
function loose(locale: Locale, key: MessageKey, variable: string) {
  const marker = "@@";
  const source = translate(locale, key, { [variable]: marker })
    .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    .replace(/\s+/g, "\\s+")
    .replace(marker, ".+");
  return new RegExp(source);
}

for (const locale of ["en", "fr"] as const) {
  const c = CATALOGS[locale];
  const t = (key: MessageKey, vars?: Record<string, string | number>) =>
    translate(locale, key, vars);

  test(`revision chain journey in ${locale}`, async ({ page }) => {
    test.setTimeout(240_000);
    await signUp(page);
    await createProject(page);
    if (locale !== "en") {
      await page.getByLabel(en.language.label).selectOption(locale);
      await expect(page.locator("html")).toHaveAttribute("lang", locale);
    }

    // 1. Import the chain.
    const panel = page.getByRole("region", { name: c.chains.title });
    await panel
      .getByLabel(c.chains.files, { exact: true })
      .setInputFiles([...CHAIN_FIXTURE.returns.map((r) => r.file), "Notice CTA.pdf"].map(fixture));
    await panel.getByLabel(c.chains.pattern, { exact: true }).fill(CHAIN_FIXTURE.pattern);

    const preview = panel.getByRole("table", { name: c.chains.preview });
    for (const r of CHAIN_FIXTURE.returns) {
      const cells = preview.getByRole("row").filter({ hasText: r.file }).getByRole("cell");
      await expect(cells).toHaveText([
        r.file,
        CHAIN_FIXTURE.documentCode,
        r.revision,
        r.reviewCode,
        NO_VALUE,
      ]);
    }
    const unmatchedRow = preview
      .getByRole("row")
      .filter({ hasText: CHAIN_FIXTURE.unmatched[0].file });
    await expect(unmatchedRow.getByRole("cell")).toHaveText([
      CHAIN_FIXTURE.unmatched[0].file,
      c.chains.unmatchedReasons[CHAIN_FIXTURE.unmatched[0].reason],
    ]);

    await panel
      .getByRole("button", {
        name: translatePlural(locale, "chains.import", CHAIN_FIXTURE.returns.length),
      })
      .click();
    const result = panel.getByTestId("chain-import-result");
    await expect(result).toBeVisible({ timeout: 60_000 });
    for (const r of CHAIN_FIXTURE.returns) {
      await expect(result.getByRole("listitem").filter({ hasText: r.file })).toContainText(
        t("chains.imported", { entries: r.remarks.length, created: r.remarks.length, skipped: 0 }),
      );
    }
    const notImported = result.getByRole("list", { name: c.chains.unmatched });
    await expect(notImported.getByTestId("unmatched-file")).toHaveCount(1);
    await expect(notImported).toContainText(CHAIN_FIXTURE.unmatched[0].file);
    await expect(notImported).toContainText(
      c.chains.unmatchedReasons[CHAIN_FIXTURE.unmatched[0].reason],
    );

    const chains = panel.getByRole("table", { name: c.chains.list });
    const chainRow = chains.getByRole("row").filter({ hasText: CHAIN_FIXTURE.documentCode });
    await expect(chainRow.getByRole("listitem")).toHaveCount(CHAIN_FIXTURE.returns.length);
    for (const r of CHAIN_FIXTURE.returns)
      await expect(chainRow).toContainText(
        t("chains.returnSummary", {
          revision: r.revision,
          code: r.reviewCode,
          comments: r.remarks.length,
        }),
      );

    // 2. Open the chain and decide the links.
    await chainRow.getByRole("link", { name: c.chains.open }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      t("chains.screenTitle", { code: CHAIN_FIXTURE.documentCode }),
    );
    const counts = page.getByTestId("link-counts");
    const countsText = (proposed: number, confirmed: number, rejected: number) =>
      t("chains.links.counts", { proposed, confirmed, rejected });
    await expect(counts).toHaveText(countsText(2, 0, 0));
    const links = page.getByTestId("thread-link");
    await expect(links).toHaveCount(CHAIN_FIXTURE.expectedThreadLinks.length);
    for (const link of await links.all()) {
      await expect(link).toContainText(loose(locale, "chains.links.score", "score"));
      await expect(link).toContainText(loose(locale, "chains.links.sharedWords", "words"));
    }
    const linkOf = (from: string, to: string) =>
      links.filter({ hasText: remark(from) }).filter({ hasText: remark(to) });
    await linkOf("A1", "B1")
      .getByRole("button", { name: c.chains.links.confirm, exact: true })
      .click();
    await expect(linkOf("A1", "B1")).toHaveAttribute("data-state", "confirmed");
    await linkOf("B2", "C1")
      .getByRole("button", { name: c.chains.links.reject, exact: true })
      .click();
    await expect(linkOf("B2", "C1")).toHaveAttribute("data-state", "rejected");
    // The "proposed" figure counts every proposal made, decided or not.
    await expect(counts).toHaveText(countsText(2, 1, 1));

    // 3. Tracking table.
    const tracking = page.getByRole("table", { name: c.chains.tracking.table });
    for (const r of CHAIN_FIXTURE.returns) {
      const header = tracking
        .getByRole("columnheader")
        .filter({ hasText: t("chains.revisionHeader", { revision: r.revision }) });
      await expect(header.getByTestId("review-code")).toHaveText(
        t("chains.reviewCodeLine", { code: r.reviewCode }),
      );
    }
    const rows = page.getByTestId("thread-row");
    // A1 and B1 share a row; every other remark has a row of its own: 7 remarks, 6 threads.
    await expect(rows).toHaveCount(6);
    const rowOf = (id: string) => rows.filter({ hasText: remark(id) });
    const signal = (id: string, name: string) => rowOf(id).locator(`[data-signal="${name}"]`);
    await expect(rowOf("A1")).toContainText(remark("B1"));
    await expect(signal("A1", "raised_again")).toHaveText(c.chains.signals.raised_again);
    await expect(signal("A2", "not_raised_again")).toHaveText(c.chains.signals.not_raised_again);

    // Keyboard: ArrowDown moves between thread rows, Enter opens the detail.
    await rows.first().focus();
    await page.keyboard.press("ArrowDown");
    await expect(rows.nth(1)).toBeFocused();
    await page.keyboard.press("Enter");
    const detail = page.getByTestId("thread-detail");
    await expect(detail).toBeVisible();
    await rows.first().focus();
    await page.keyboard.press("Enter");
    await expect(detail).toHaveCount(1);
    await expect(detail).toContainText(remark("A1"));
    await expect(detail).toContainText(remark("B1"));
    await expect(
      detail.locator("figure").filter({
        hasText: t("chains.thread.atRevision", { revision: C.revision }),
      }),
    ).toContainText(c.chains.thread.notInReturn);

    // No verdict or status word in what the tool writes: the quoted remarks are left out.
    const written = await page.evaluate(() => {
      const parts = [
        ...document.querySelectorAll("[data-signal], [data-testid=link-counts]"),
        ...document.querySelectorAll("[data-testid=thread-link], [data-testid=thread-detail]"),
      ];
      return parts.map((el) => el.textContent ?? "");
    });
    const ownText = [
      ...written,
      (await page.getByText(c.chains.tracking.intro).textContent()) ?? "",
      (await page.getByText(c.chains.thread.evidenceOnly).textContent()) ?? "",
    ]
      .map((text) => allRemarkTexts.reduce((rest, quoted) => rest.split(quoted).join(" "), text))
      .join("\n");
    expect(ownText).toContain(c.chains.signals.raised_again);
    expect(findBannedWords(ownText, [bannedVerdictWords, bannedStatusWords])).toEqual([]);

    // 4. Reply sheet for revision A, columns mapped by letter.
    const sheet = CHAIN_FIXTURE.replySheet;
    await page
      .getByLabel(c.chains.replies.return, { exact: true })
      .selectOption({ label: t("chains.revisionHeader", { revision: A.revision }) });
    await page
      .getByLabel(c.chains.replies.file, { exact: true })
      .setInputFiles(fixture(sheet.file));
    await expect(page.getByLabel(c.chains.replies.sheet, { exact: true })).toHaveValue(sheet.sheet);
    await page
      .getByLabel(c.chains.replies.columns.reference, { exact: true })
      .selectOption(sheet.columns.reference);
    await page
      .getByLabel(c.chains.replies.columns.remark, { exact: true })
      .selectOption(sheet.columns.remark);
    await page
      .getByLabel(c.chains.replies.columns.reply, { exact: true })
      .selectOption(sheet.columns.reply);
    await page.getByRole("button", { name: c.chains.replies.import, exact: true }).click();
    const attachedByReference = sheet.rows.filter(
      (row) => "by" in row && row.by === "reference",
    ).length;
    const emptyRows = sheet.rows.filter((row) => "empty" in row).length;
    await expect(page.getByTestId("reply-import-result")).toHaveText(
      t("chains.replies.imported", {
        entries: sheet.rows.length,
        created: sheet.rows.length - emptyRows,
        skipped: emptyRows,
        attached: attachedByReference,
      }),
    );
    await expect(signal("A3", "replied")).toHaveText(c.chains.signals.replied);

    // 5. Export: one sheet for the chain, revisions in columns, review codes under them.
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: c.export.button }).click();
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(await (await download).path());
    const chainSheet = workbook.getWorksheet(CHAIN_FIXTURE.documentCode);
    if (!chainSheet) throw new Error("Chain sheet missing from the export");
    const row = (n: number) =>
      CHAIN_FIXTURE.returns.map((_, i) => chainSheet.getRow(n).getCell(i + 1).text);
    expect(row(1)).toEqual(
      CHAIN_FIXTURE.returns.map((r) => t("chains.revisionHeader", { revision: r.revision })),
    );
    expect(row(2)).toEqual(
      CHAIN_FIXTURE.returns.map((r) => t("chains.reviewCodeLine", { code: r.reviewCode })),
    );
    const column = (index: number) =>
      Array.from({ length: chainSheet.rowCount - 2 }, (_, i) => row(i + 3)[index] ?? "");
    const first = column(0);
    expect(first.find((text) => text.includes(remark("A1")))).toContain(
      `[${c.chains.signals.raised_again}]`,
    );
    expect(column(1).some((text) => text.includes(remark("B1")))).toBe(true);
    expect(first.find((text) => text.includes(remark("A3")))).toContain(
      `[${c.chains.signals.replied}]`,
    );
  });
}
