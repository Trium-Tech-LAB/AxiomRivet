import { randomUUID } from "node:crypto";
import { expect, type Page, test } from "@playwright/test";
import { type Locale, translate } from "../../src/i18n";
import { findBannedWords } from "../../src/i18n/banned-words";
import { importSpecificationFile, sha256 } from "../../src/lib/specification/import.server";
import { importTenderDrop, type TenderDecision } from "../../src/lib/tender/import.server";
import { newUser } from "../db/helpers";
import {
  AS_PRICED,
  buildSignedPieces,
  buildTenderFile,
  SAME_AS_BASELINE,
} from "../fixtures/tender";
import { passSecondFactor } from "./second-factor";

// R87: the tender documents as priced, set against the signed baseline, on fabricated pieces.
// The four pieces of the tender documents and the three signed ones are imported as the account
// that owns the project; the screen pairs the same bytes by itself, proposes the rest, and gives
// a finding only for a pair a person confirmed. A member who reads the tender file without
// writing it reads the comparison and cannot run it.

type Account = Awaited<ReturnType<typeof newUser>>;
const SIGNED = {
  ccap: "CCAP signé.docx",
  cctp: "CCTP CVC indice B.docx",
  dpgf: "DPGF CVC signé.xlsx",
} as const;
const PIECE = { cctp: "CCTP CVC indice A.docx", dpgf: "DPGF CVC.xlsx", drawing: "Plan CTA.pdf" };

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
  const fixture = await buildTenderFile();
  const paths = [AS_PRICED.cctp, AS_PRICED.dpgf, AS_PRICED.drawing, SAME_AS_BASELINE.path];
  const kinds = ["cctp", "dpgf", "drawing", "ccap"] as const;
  const decisions: TenderDecision[] = paths.map((path, i) => ({
    sha256: sha256(fixture.files[path] as Uint8Array),
    kind: "tender_document",
    standing: "internal",
    pieceKind: kinds[i],
    index: path === AS_PRICED.cctp ? "A" : null,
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

  const signed = await buildSignedPieces();
  const contract = async (name: string, bytes: Uint8Array, options: object) => {
    const done = await importSpecificationFile(
      owner.db,
      projectId,
      { name, type: "application/octet-stream", bytes },
      options as never,
    );
    if (!done.ok) throw new Error(done.error);
  };
  await contract(SIGNED.ccap, fixture.files[SAME_AS_BASELINE.path] as Uint8Array, { kind: "ccap" });
  await contract(SIGNED.cctp, signed.cctp, { kind: "cctp" });
  await contract(SIGNED.dpgf, signed.dpgf, {
    kind: "dpgf",
    dpgf: { sheet: AS_PRICED.sheet, mapping: AS_PRICED.baselineMapping },
  });
  return projectId;
}

for (const locale of ["en", "fr"] as const) {
  test(`as priced against as signed: pairs, comparison, findings (${locale})`, async ({ page }) => {
    test.setTimeout(240_000);
    const t = (key: Parameters<typeof translate>[1], values?: Record<string, string | number>) =>
      translate(locale, key, values);
    const [owner, checker] = await Promise.all([newUser(), newUser()]);
    const projectId = await seed(owner);
    const granted = await owner.db.rpc("grant_role", {
      p_project_id: projectId,
      p_email: checker.email,
      p_role: "approver",
    });
    if (granted.error) throw new Error(granted.error.message);

    await signIn(page, owner, locale);
    await page.goto(`/projects/${projectId}/tender`);
    await expect(
      page.getByRole("heading", { level: 2, name: t("tender.comparison.title") }),
    ).toBeVisible();
    await expect(page.getByText(t("tender.comparison.notValidated"))).toBeVisible();
    await expect(page.getByText(t("tender.comparison.reading.none"))).toBeVisible();
    await expect(page.getByLabel(t("language.label")).first()).toBeEnabled();

    // The pairs: the same bytes are paired by themselves, the rest is proposed and not decided.
    const pairs = page.getByRole("table", { name: t("tender.comparison.pairs.table") });
    const pairOf = (file: string) =>
      pairs.getByTestId("tender-pair").filter({
        has: page.locator("td:first-child", { hasText: file }),
      });
    const state = (name: "identical" | "different" | "only_in_tender" | "undecided") =>
      t(`tender.comparison.pairs.states.${name}`);
    // While a tender piece is to decide, the signed pieces nothing is set against are to decide
    // too: none is called absent from the tender file.
    await expect(pairs.getByTestId("tender-pair")).toHaveCount(6);
    await expect(pairs).not.toContainText(t("tender.comparison.pairs.states.only_in_baseline"));
    await expect(pairOf("CCAP.docx")).toContainText(state("identical"));
    await expect(pairOf("CCAP.docx")).toContainText(SIGNED.ccap);
    const choose = (file: string) =>
      page.getByLabel(t("tender.comparison.pairs.choose", { file }), { exact: true });
    for (const kind of ["cctp", "dpgf"] as const) {
      await expect(pairOf(PIECE[kind])).toContainText(state("undecided"));
      await expect(choose(PIECE[kind]).locator("option:checked")).toHaveText(
        `${SIGNED[kind]} (${t("tender.comparison.pairs.proposed")})`,
      );
    }
    // A drawing, which the baseline does not hold, gets no proposal.
    await expect(choose(PIECE.drawing)).toHaveValue("");
    await expect(
      page.getByRole("button", {
        name: t("tender.comparison.pairs.pairOf", { file: PIECE.drawing }),
      }),
    ).toBeDisabled();

    // A comparison before any decision: counts, and no finding.
    const run = page.getByRole("button", { name: t("tender.comparison.run"), exact: true });
    await run.click();
    const counts = page.getByRole("table", { name: t("tender.comparison.reading.countsTable") });
    const count = (name: string) => counts.locator(`[data-count="${name}"] td`);
    await expect(count("undecided")).toHaveText("5");
    await expect(count("identical")).toHaveText("1");
    await expect(count("different")).toHaveText("0");
    await expect(page.getByText(t("tender.comparison.findings.nothingCompared"))).toBeVisible();
    await expect(page.getByTestId("tender-finding")).toHaveCount(0);

    // A person decides each pair.
    for (const kind of ["cctp", "dpgf"] as const) {
      await page
        .getByRole("button", { name: t("tender.comparison.pairs.pairOf", { file: PIECE[kind] }) })
        .click();
      await expect(pairOf(PIECE[kind])).toContainText(state("different"));
      await expect(pairOf(PIECE[kind])).toContainText(SIGNED[kind]);
    }
    await page
      .getByRole("button", {
        name: t("tender.comparison.pairs.noCounterpartOf", { file: PIECE.drawing }),
      })
      .click();
    await expect(pairOf(PIECE.drawing)).toContainText(state("only_in_tender"));
    await expect(pairs.getByTestId("tender-pair")).toHaveCount(4);

    // The comparison shown was run on other pairs, and says so until it is run again.
    await expect(page.getByText(t("tender.comparison.reading.pairsChanged"))).toBeVisible();

    // The comparison: each planted difference, with both sides.
    await run.click();
    await expect(count("undecided")).toHaveText("0");
    await expect(page.getByText(t("tender.comparison.reading.pairsChanged"))).toHaveCount(0);
    await expect(count("different")).toHaveText("2");
    await expect(count("only_in_tender")).toHaveText("1");
    await expect(count("only_in_baseline")).toHaveText("0");
    const findings = page.getByTestId("tender-finding");
    const of = (kind: string) =>
      page.locator(`[data-testid="tender-finding"][data-kind="${kind}"]`);
    await expect(of("piece_differs")).toHaveCount(2);
    await expect(of("piece_only_in_tender")).toHaveCount(1);
    await expect(of("article_changed")).toHaveCount(1);
    await expect(of("article_changed")).toContainText(
      t("tender.comparison.findings.article", { article: AS_PRICED.changedArticle }),
    );
    await expect(of("article_changed")).toContainText("4 m/s");
    await expect(of("article_changed")).toContainText("5 m/s");
    await expect(of("article_only_in_baseline")).toContainText(
      t("tender.comparison.findings.article", { article: AS_PRICED.addedArticle }),
    );
    await expect(of("article_only_in_baseline")).toContainText(
      t("tender.comparison.findings.wholePiece", { file: PIECE.cctp }),
    );
    await expect(of("row_quantity_changed")).toContainText(
      t("tender.comparison.findings.quantities", {
        tender: `${AS_PRICED.changedRow.tender} ml`,
        baseline: `${AS_PRICED.changedRow.baseline} ml`,
      }),
    );
    await expect(of("row_only_in_baseline")).toContainText(AS_PRICED.addedRow);
    await expect(of("row_only_in_tender")).toHaveCount(0);
    // The identical piece gives no finding.
    await expect(findings.filter({ hasText: SIGNED.ccap })).toHaveCount(0);

    // What the tool itself wrote carries no verdict word; the quoted passages are the pieces' own.
    const section = page.locator("section[aria-labelledby='tender-comparison']");
    const own = await section.evaluate((node) => {
      const copy = node.cloneNode(true) as HTMLElement;
      for (const quote of copy.querySelectorAll("blockquote")) quote.remove();
      return copy.textContent ?? "";
    });
    expect(findBannedWords(own)).toEqual([]);

    // On a day before the pieces were signed there is no baseline: no pair holds, and the last
    // comparison of that day is none.
    await page.getByLabel(t("tender.comparison.day")).fill("2000-01-01");
    await page.getByRole("button", { name: t("tender.comparison.show") }).click();
    await expect(page).toHaveURL(/day=2000-01-01/);
    await expect(pairOf("CCAP.docx")).not.toContainText(state("identical"));
    await expect(pairOf(PIECE.cctp)).not.toContainText(SIGNED.cctp);

    // An undone decision is to decide again, today.
    await page.goto(`/projects/${projectId}/tender`);
    await expect(page.getByLabel(t("language.label")).first()).toBeEnabled();
    await page
      .getByRole("button", { name: t("tender.comparison.pairs.undoOf", { file: PIECE.drawing }) })
      .click();
    await expect(pairOf(PIECE.drawing)).toContainText(state("undecided"));
    // The comparison shown is no longer that of these pairs, and says so.
    await expect(page.getByText(t("tender.comparison.reading.pairsChanged"))).toBeVisible();

    // A named reader who does not write the tender file reads the comparison and cannot run it.
    await page
      .getByRole("button", { name: t("tender.readers.nameOf", { email: checker.email }) })
      .click();
    await expect(
      page.getByRole("button", { name: t("tender.readers.withdrawOf", { email: checker.email }) }),
    ).toBeVisible();
    await signIn(page, checker, locale);
    await page.goto(`/projects/${projectId}/tender`);
    await expect(
      page.getByRole("heading", { level: 2, name: t("tender.comparison.title") }),
    ).toBeVisible();
    await expect(page.getByText(t("tender.comparison.forbidden"))).toBeVisible();
    await expect(run).toHaveCount(0);
    await expect(of("article_changed")).toHaveCount(1);
    await expect(
      page.getByRole("button", { name: t("tender.comparison.pairs.pairOf", { file: PIECE.dpgf }) }),
    ).toHaveCount(0);
  });
}
