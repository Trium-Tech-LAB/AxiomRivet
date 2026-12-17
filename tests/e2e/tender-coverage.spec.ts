import { randomUUID } from "node:crypto";
import { expect, type Page, test } from "@playwright/test";
import { type Locale, translate, translatePlural } from "../../src/i18n";
import { findBannedWords } from "../../src/i18n/banned-words";
import { importSpecificationFile, sha256 } from "../../src/lib/specification/import.server";
import { importTenderDrop, type TenderDecision } from "../../src/lib/tender/import.server";
import { newUser } from "../db/helpers";
import { buildCoverageFile, COVERAGE } from "../fixtures/tender";
import { passSecondFactor } from "./second-factor";

// R88: the pricing coverage, on fabricated pieces. A signed bill of quantities, a pricing study
// and a take-off with planted gaps are imported as the account that owns the project; the
// screen reads the coverage, lists each gap with its sources and counts the rest. No number of
// the price column reaches the page. A reader who does not write the tender file reads the
// coverage and cannot run it.

type Account = Awaited<ReturnType<typeof newUser>>;
const CODE = "CVC";
const SECOND = "PLB";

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
  const workPackage = async (code: string) => {
    const made = await owner.db.rpc("create_work_package", {
      p_project_id: projectId,
      p_code: code,
      p_name: `Lot ${code}`,
      p_trade: "hvac",
    });
    if (made.error) throw new Error(made.error.message);
    return made.data;
  };
  const [first, second] = [await workPackage(CODE), await workPackage(SECOND)];
  const files = await buildCoverageFile();
  const signed = async (name: string, bytes: Uint8Array, workPackageId: string) => {
    const done = await importSpecificationFile(
      owner.db,
      projectId,
      { name, type: "application/octet-stream", bytes },
      {
        kind: "dpgf",
        workPackageIds: [workPackageId],
        dpgf: { sheet: COVERAGE.dpgfSheet, mapping: COVERAGE.dpgfMapping },
      },
    );
    if (!done.ok) throw new Error(done.error);
  };
  await signed(COVERAGE.dpgf, files.dpgf, first);
  // A second work package has a signed bill and no pricing study: nothing is said of it.
  await signed("DPGF plomberie.xlsx", files.dpgfTwin, second);
  const pieces: [
    string,
    Uint8Array,
    TenderDecision["kind"],
    NonNullable<TenderDecision["rows"]>,
  ][] = [
    [
      COVERAGE.study,
      files.study,
      "pricing_study",
      { sheet: COVERAGE.studySheet, mapping: COVERAGE.studyMapping },
    ],
    [
      COVERAGE.takeoff,
      files.takeoff,
      "takeoff",
      { sheet: COVERAGE.takeoffSheet, mapping: COVERAGE.takeoffMapping },
    ],
  ];
  const imported = await importTenderDrop(
    owner.db,
    projectId,
    pieces.map(([path, bytes]) => ({ path, bytes })),
    pieces.map(([, bytes, kind, rows]) => ({
      sha256: sha256(bytes),
      kind,
      standing: "internal",
      rows,
      workPackageIds: [first],
    })),
  );
  if (!imported.ok || imported.outcomes.some((o) => !o.ok))
    throw new Error(`tender import: ${JSON.stringify(imported)}`);
  return projectId;
}

for (const locale of ["en", "fr"] as const) {
  test(`pricing coverage: planted gaps, counts, no price on the page (${locale})`, async ({
    page,
  }) => {
    test.setTimeout(240_000);
    const t = (key: Parameters<typeof translate>[1], values?: Record<string, string | number>) =>
      translate(locale, key, values);
    const [owner, checker] = await Promise.all([newUser(), newUser()]);
    const projectId = await seed(owner);
    for (const call of [
      owner.db.rpc("grant_role", {
        p_project_id: projectId,
        p_email: checker.email,
        p_role: "approver",
      }),
    ]) {
      const done = await call;
      if (done.error) throw new Error(done.error.message);
    }

    await signIn(page, owner, locale);
    await page.goto(`/projects/${projectId}/tender`);
    const section = page.locator("section[aria-labelledby='tender-coverage']");
    await expect(
      page.getByRole("heading", { level: 2, name: t("tender.coverage.title") }),
    ).toBeVisible();
    await expect(section.getByText(t("tender.coverage.notValidated"))).toBeVisible();
    await expect(section.getByText(t("tender.coverage.reading.none"))).toBeVisible();
    await expect(page.getByLabel(t("language.label")).first()).toBeEnabled();

    const run = page.getByRole("button", { name: t("tender.coverage.run"), exact: true });
    await run.click();
    const counts = page.getByRole("table", { name: t("tender.coverage.reading.countsTable") });
    const count = (name: string) => counts.locator(`[data-count="${name}"] td`);
    await expect(count("groups")).toHaveText("2");
    await expect(count("groups_without_pricing")).toHaveText("1");
    await expect(count("pricing_rows")).toHaveText("10");
    await expect(count("takeoff_rows")).toHaveText("2");
    await expect(count("quantities_compared")).toHaveText("10");
    await expect(count("quantities_identical")).toHaveText("6");
    // The work package without a pricing study is said so, and none of its articles is listed.
    await expect(
      section.getByText(translatePlural(locale, "tender.coverage.reading.withoutPricing", 1)),
    ).toBeVisible();

    const findings = page.getByTestId("tender-coverage-finding");
    const of = (kind: string) =>
      page.locator(`[data-testid="tender-coverage-finding"][data-kind="${kind}"]`);
    const article = (number: string) =>
      t("tender.comparison.findings.article", { article: number });
    await expect(findings).toHaveCount(8);
    await expect(findings.filter({ hasText: "DPGF plomberie.xlsx" })).toHaveCount(0);
    for (const row of await findings.all())
      await expect(row).toContainText(t("tender.coverage.findings.workPackage", { code: CODE }));

    // The gaps in one list; what is only to be read in another, said to be no gap.
    const gaps = page.getByRole("table", { name: t("tender.coverage.findings.table") });
    const information = page.getByRole("table", {
      name: t("tender.coverage.findings.informativeTable"),
    });
    await expect(gaps.getByTestId("tender-coverage-finding")).toHaveCount(4);
    await expect(information.getByTestId("tender-coverage-finding")).toHaveCount(4);
    await expect(section.getByText(t("tender.coverage.findings.informativeIntro"))).toBeVisible();
    for (const kind of ["pricing_line_with_mention", "pricing_line_without_article"])
      await expect(information.locator(`[data-kind="${kind}"]`)).toHaveCount(1);
    for (const kind of ["article_without_pricing_line", "pricing_line_without_price"])
      await expect(gaps.locator(`[data-kind="${kind}"]`)).toHaveCount(1);

    // The article no pricing row carries: its signed row, and nothing on the pricing side.
    await expect(of("article_without_pricing_line")).toHaveCount(1);
    await expect(of("article_without_pricing_line")).toContainText(
      article(COVERAGE.withoutPricingLine),
    );
    await expect(of("article_without_pricing_line")).toContainText("Registre motorisé");
    await expect(of("article_without_pricing_line")).toContainText(
      t("tender.coverage.findings.absentTender"),
    );
    // The empty price cell and the mention, each with both sides.
    await expect(of("pricing_line_without_price")).toContainText(article(COVERAGE.withoutPrice));
    await expect(of("pricing_line_without_price")).toContainText(COVERAGE.dpgf);
    await expect(of("pricing_line_with_mention")).toContainText(
      t("tender.coverage.findings.mention", { mention: COVERAGE.mention.text }),
    );
    // The quantities, as written on each side: the pricing study and the take-off.
    await expect(of("quantity_differs")).toHaveCount(2);
    for (const row of await of("quantity_differs").all())
      await expect(row).toContainText(
        t("tender.comparison.findings.quantities", {
          tender: `${COVERAGE.differs.tender} ml`,
          baseline: `${COVERAGE.differs.baseline} ml`,
        }),
      );
    await expect(of("quantity_units_differ")).toContainText(
      t("tender.comparison.findings.quantities", {
        tender: COVERAGE.otherUnitKind.tender,
        baseline: COVERAGE.otherUnitKind.baseline,
      }),
    );
    await expect(of("pricing_quantity_not_compared")).toContainText(COVERAGE.notRead.tender);
    // The estimator's own row, with nothing on the signed side.
    await expect(of("pricing_line_without_article")).toContainText(
      article(COVERAGE.withoutArticle),
    );
    await expect(of("pricing_line_without_article")).toContainText(
      t("tender.coverage.findings.absentBaseline"),
    );

    // No number of the price column on the page, in the passages included.
    const whole = (await page.locator("body").textContent()) ?? "";
    for (const amount of COVERAGE.amounts) expect(whole).not.toContain(amount);
    // What the tool itself wrote carries no verdict word; the quoted passages are the pieces' own.
    const own = await section.evaluate((node) => {
      const copy = node.cloneNode(true) as HTMLElement;
      for (const quote of copy.querySelectorAll("blockquote")) quote.remove();
      return copy.textContent ?? "";
    });
    expect(findBannedWords(own)).toEqual([]);

    // A named reader who does not write the tender file reads the coverage and cannot run it.
    await page
      .getByRole("button", { name: t("tender.readers.nameOf", { email: checker.email }) })
      .click();
    await expect(
      page.getByRole("button", { name: t("tender.readers.withdrawOf", { email: checker.email }) }),
    ).toBeVisible();
    await signIn(page, checker, locale);
    await page.goto(`/projects/${projectId}/tender`);
    await expect(
      page.getByRole("heading", { level: 2, name: t("tender.coverage.title") }),
    ).toBeVisible();
    await expect(page.getByText(t("tender.coverage.forbidden"))).toBeVisible();
    await expect(run).toHaveCount(0);
    await expect(findings).toHaveCount(8);
  });
}
