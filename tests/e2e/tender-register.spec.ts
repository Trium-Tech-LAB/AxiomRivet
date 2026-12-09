import { randomUUID } from "node:crypto";
import { expect, type Page, test } from "@playwright/test";
import ExcelJS from "exceljs";
import { type Locale, translate } from "../../src/i18n";
import { findBannedWords } from "../../src/i18n/banned-words";
import { importSpecificationFile, sha256 } from "../../src/lib/specification/import.server";
import { recordTenderPair, runTenderComparison } from "../../src/lib/tender/compare.server";
import { importTenderDrop, type TenderDecision } from "../../src/lib/tender/import.server";
import { newUser } from "../db/helpers";
import { AS_PRICED, buildSignedPieces, buildTenderFile } from "../fixtures/tender";
import { expandMenu } from "./menu";
import { passSecondFactor } from "./second-factor";

// R89: the tender register and the handover sheet, on fabricated pieces. The findings of a
// comparison recorded for the test are sorted on the screen by the account that owns the
// project; the questions export holds the signed side only; the handover sheet shows lists and
// their counts, without score, percentage or colour; a member who does not read the tender file
// gets neither screen.

type Account = Awaited<ReturnType<typeof newUser>>;
const SIGNED = { cctp: "CCTP CVC indice B.docx", dpgf: "DPGF CVC signé.xlsx" } as const;
const NOTE = { question: "Vitesse à confirmer", watch: "Piège à son à prévoir" } as const;
const CODE = "CVC89";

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

async function seed(owner: Account) {
  const created = await owner.db
    .from("project")
    .insert({ name: `E2E ${randomUUID().slice(0, 8)}` })
    .select("id")
    .single();
  if (created.error) throw new Error(created.error.message);
  const projectId = created.data.id;
  const wp = await owner.db.rpc("create_work_package", {
    p_project_id: projectId,
    p_code: CODE,
    p_name: "Lot CVC (R89)",
    p_trade: "hvac",
  });
  if (wp.error) throw new Error(wp.error.message);
  const fixture = await buildTenderFile();
  const paths = [AS_PRICED.cctp, AS_PRICED.dpgf, AS_PRICED.drawing];
  const kinds = ["cctp", "dpgf", "drawing"] as const;
  const decisions: TenderDecision[] = paths.map((path, i) => ({
    sha256: sha256(fixture.files[path] as Uint8Array),
    kind: "tender_document",
    standing: "internal",
    pieceKind: kinds[i],
    index: path === AS_PRICED.cctp ? "A" : null,
    workPackageIds: path === AS_PRICED.drawing ? [] : [wp.data],
    rows:
      path === AS_PRICED.dpgf ? { sheet: AS_PRICED.sheet, mapping: AS_PRICED.tenderMapping } : null,
  }));
  const imported = await importTenderDrop(
    owner.db,
    projectId,
    paths.map((path) => ({ path, bytes: fixture.files[path] as Uint8Array })),
    decisions,
  );
  if (!imported.ok || imported.outcomes.some((o) => !o.ok))
    throw new Error(`tender import: ${JSON.stringify(imported)}`);
  const pieceOf = (path: string) =>
    (imported.outcomes.find((o) => o.path === path && o.ok) as { pieceId: string }).pieceId;

  const signed = await buildSignedPieces();
  const contract = async (name: string, bytes: Uint8Array, options: object) => {
    const done = await importSpecificationFile(
      owner.db,
      projectId,
      { name, type: "application/octet-stream", bytes },
      { workPackageIds: [wp.data], ...options } as never,
    );
    if (!done.ok) throw new Error(done.error);
    return done.documentId;
  };
  const cctp = await contract(SIGNED.cctp, signed.cctp, { kind: "cctp" });
  const dpgf = await contract(SIGNED.dpgf, signed.dpgf, {
    kind: "dpgf",
    dpgf: { sheet: AS_PRICED.sheet, mapping: AS_PRICED.baselineMapping },
  });
  for (const [path, decision, documentId] of [
    [AS_PRICED.cctp, "paired", cctp],
    [AS_PRICED.dpgf, "paired", dpgf],
    [AS_PRICED.drawing, "no_counterpart", null],
  ] as const) {
    const paired = await recordTenderPair(owner.db, pieceOf(path), decision, documentId);
    if (!paired.ok) throw new Error(`pair: ${paired.error}`);
  }
  const reading = await runTenderComparison(
    owner.db,
    projectId,
    new Date().toISOString().slice(0, 10),
  );
  if (!reading.ok) throw new Error(`comparison: ${reading.error}`);
  return projectId;
}

async function workbookOf(page: Page, click: () => Promise<void>) {
  const download = page.waitForEvent("download");
  await click();
  const book = new ExcelJS.Workbook();
  await book.xlsx.readFile(await (await download).path());
  const text: string[] = [];
  for (const sheet of book.worksheets)
    sheet.eachRow((row) =>
      row.eachCell((cell) => {
        text.push(String(cell.value ?? ""));
      }),
    );
  return { book, text: text.join("\n") };
}

for (const locale of ["en", "fr"] as const) {
  test(`tender register and handover sheet (${locale})`, async ({ page }) => {
    test.setTimeout(240_000);
    const t = (key: Parameters<typeof translate>[1], values?: Record<string, string | number>) =>
      translate(locale, key, values);
    const [owner, checker] = await Promise.all([newUser(), newUser()]);
    const projectId = await seed(owner);
    const granted = await owner.db.rpc("grant_role", {
      p_project_id: projectId,
      p_email: checker.email,
      p_role: "checker",
    });
    if (granted.error) throw new Error(granted.error.message);

    await signIn(page, owner, locale);
    await page.goto(`/projects/${projectId}/tender`);
    await page
      .locator("#content")
      .getByRole("link", { name: t("tender.register.open"), exact: true })
      .click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("tender.register.title"));
    await expect(page.getByText(t("tender.statement"))).toBeVisible();
    await expect(page.getByText(t("tender.register.notValidated"))).toBeVisible();
    await expect(page.getByLabel(t("language.label")).first()).toBeEnabled();

    // Six findings of the comparison, all to triage: nothing sorted them.
    const counts = page.getByRole("table", { name: t("tender.register.countsTable") });
    const count = (status: string) => counts.locator(`[data-count="${status}"] td`);
    const card = (kind: string) =>
      page.locator(`[data-testid="tender-register-finding"][data-kind="${kind}"]`);
    await expect(page.getByTestId("tender-register-finding")).toHaveCount(7);
    await expect(count("to_triage")).toHaveText("7");
    await expect(page.getByTestId("tender-register-total")).toHaveAttribute("data-total", "7");
    for (const finding of await page.getByTestId("tender-register-status").all())
      await expect(finding).toHaveText(t("tender.register.statuses.to_triage"));

    const sort = async (
      kind: string,
      status: "dismissed" | "watch_point" | "question",
      note?: string,
    ) => {
      const finding = card(kind).first();
      await finding.getByText(t("tender.register.triage.title"), { exact: true }).click();
      await finding.getByTestId("tender-triage-status").selectOption(status);
      if (note) await finding.getByTestId("tender-triage-note").fill(note);
      await finding.getByTestId("tender-triage-save").click();
    };

    // A watch point needs its note: refused without, recorded with.
    await sort("row_only_in_baseline", "watch_point");
    await expect(card("row_only_in_baseline")).toContainText(t("tender.register.errors.invalid"));
    await expect(count("watch_point")).toHaveText("0");
    await card("row_only_in_baseline").getByTestId("tender-triage-note").fill(NOTE.watch);
    await card("row_only_in_baseline").getByTestId("tender-triage-save").click();
    await expect(card("row_only_in_baseline").getByTestId("tender-register-status")).toHaveText(
      t("tender.register.statuses.watch_point"),
    );
    await expect(
      card("row_only_in_baseline").getByTestId("tender-register-decision"),
    ).toContainText(NOTE.watch);
    await expect(count("watch_point")).toHaveText("1");

    // A question on a finding that cites a signed piece; a dismissal with its reason.
    await sort("article_changed", "question", NOTE.question);
    await expect(card("article_changed").getByTestId("tender-register-status")).toHaveText(
      t("tender.register.statuses.question"),
    );
    await sort("article_only_in_baseline", "dismissed");
    await expect(
      card("article_only_in_baseline").getByTestId("tender-register-decision"),
    ).toContainText(t("tender.register.reasons.legitimate_difference"));
    await expect(count("question")).toHaveText("1");
    await expect(count("dismissed")).toHaveText("1");
    await expect(count("to_triage")).toHaveText("4");

    // The drawing is internal and has no signed counterpart: it cannot be a question.
    const alone = card("piece_only_in_tender");
    await expect(alone).toContainText(t("tender.register.internalOnly"));
    await alone.getByText(t("tender.register.triage.title"), { exact: true }).click();
    await expect(
      alone.getByTestId("tender-triage-status").locator('option[value="question"]'),
    ).toBeDisabled();

    // Feedback on a finding (R5a).
    const form = card("row_quantity_changed");
    await form.getByRole("button", { name: t("feedback.button") }).click();
    await form.getByLabel(t("feedback.categories.unclear")).check();
    await form.getByRole("button", { name: t("feedback.send") }).click();
    await expect(form.getByText(t("feedback.sent"))).toBeVisible();

    // A count opens the list it counts.
    await counts
      .getByRole("link", { name: t("tender.register.statuses.question"), exact: true })
      .click();
    await expect(page).toHaveURL(/status=question/);
    await expect(page.getByTestId("tender-register-total")).toHaveAttribute("data-total", "1");
    await expect(page.getByTestId("tender-register-finding")).toHaveCount(1);
    await expect(card("article_changed")).toContainText("5 m/s");

    // The questions export: the signed side, and nothing of the internal piece.
    const questions = await workbookOf(page, () =>
      page.getByRole("button", { name: t("tender.register.export.button") }).click(),
    );
    expect(questions.text).toContain(t("tender.register.export.columns.kind"));
    expect(questions.text).toContain("5 m/s");
    expect(questions.text).toContain(SIGNED.cctp);
    expect(questions.text).toContain(NOTE.question);
    expect(questions.text).not.toContain("4 m/s");
    expect(questions.text).not.toContain("indice A");
    expect(findBannedWords(questions.text)).toEqual([]);

    // What the tool itself wrote on the register carries no verdict word.
    const ownText = async () =>
      page.locator("main").evaluate((node) => {
        const copy = node.cloneNode(true) as HTMLElement;
        for (const quote of copy.querySelectorAll("blockquote")) quote.remove();
        return copy.textContent ?? "";
      });
    expect(findBannedWords(await ownText())).toEqual([]);

    // The handover sheet: lists and their counts.
    await page
      .locator("#content")
      .getByRole("link", { name: t("tender.register.handover"), exact: true })
      .click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("tender.handover.title"));
    await expect(page.getByText(t("tender.handover.export.internal"))).toBeVisible();
    await expect(page.getByLabel(t("language.label")).first()).toBeEnabled();
    await expect(page.getByTestId("tender-handover-to-triage")).toHaveAttribute("data-count", "4");
    const groups = page.getByTestId("tender-handover-group");
    await expect(groups).toHaveCount(2);
    const own = groups.filter({
      has: page.getByRole("heading", { name: t("tender.handover.group", { code: CODE }) }),
    });
    const figure = (name: string) => own.locator(`details[data-figure="${name}"]`);
    await expect(figure("pieces").getByTestId("tender-handover-count")).toHaveText("2");
    await expect(figure("pairs_different").getByTestId("tender-handover-count")).toHaveText("2");
    await expect(figure("watch_points").getByTestId("tender-handover-count")).toHaveText("1");
    await expect(figure("questions").getByTestId("tender-handover-count")).toHaveText("1");
    // Every figure of the sheet opens the list it counts: as many items as it says.
    const figures = await page.locator("details[data-figure]").all();
    expect(figures.length).toBe(16);
    for (const each of figures) {
      await each.locator("summary").click();
      const said = Number(await each.getByTestId("tender-handover-count").textContent());
      await expect(each.getByTestId("tender-handover-item")).toHaveCount(said);
    }
    await expect(figure("watch_points")).toContainText(NOTE.watch);
    await expect(figure("questions")).toContainText(NOTE.question);

    // No score, no percentage, no colour, no verdict word.
    const sheetText = await ownText();
    expect(sheetText).not.toMatch(/%|score/i);
    expect(findBannedWords(sheetText)).toEqual([]);
    // No figure, list or heading of the sheet carries a colour of its own.
    await expect(
      groups.locator(
        '[class*="destructive"], [class*="-red-"], [class*="-green-"], [class*="-amber-"], [class*="-orange-"], [class*="bg-primary"], [style*="color"]',
      ),
    ).toHaveCount(0);

    // Its export says what it is on every sheet.
    const sheet = await workbookOf(page, () =>
      page.getByRole("button", { name: t("tender.handover.export.button") }).click(),
    );
    expect(sheet.book.worksheets.map((s) => s.name)).toEqual(
      (["figures", "pieces", "pairs", "watchPoints", "questions"] as const).map((name) =>
        t(`tender.handover.export.sheets.${name}`),
      ),
    );
    for (const each of sheet.book.worksheets)
      expect(String(each.getCell("A2").value)).toBe(t("tender.handover.export.internal"));
    expect(sheet.text).toContain(NOTE.watch);
    expect(sheet.text).not.toMatch(/%/);
    expect(findBannedWords(sheet.text)).toEqual([]);

    // A member who reads the whole project and not the tender file gets neither screen.
    await signIn(page, checker, locale);
    for (const [address, title] of [
      ["tender-register", t("tender.register.title")],
      ["tender-handover", t("tender.handover.title")],
    ] as const) {
      await page.goto(`/projects/${projectId}/${address}`);
      await expect(page.getByText("Not Found")).toBeVisible();
      await expect(page.getByRole("heading", { name: title })).toHaveCount(0);
      await expect(page.getByTestId("tender-register-finding")).toHaveCount(0);
      await expect(page.getByTestId("tender-handover-group")).toHaveCount(0);
    }
    await page.goto(`/projects/${projectId}/today`);
    await expandMenu(page, { name: t("contract.open"), exact: true });
    for (const name of [t("tender.register.open"), t("tender.handover.open")])
      await expect(page.getByRole("link", { name, exact: true })).toHaveCount(0);
  });
}
