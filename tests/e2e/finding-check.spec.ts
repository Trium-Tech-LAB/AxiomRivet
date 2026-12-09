import { randomUUID } from "node:crypto";
import { expect, type Page, test } from "@playwright/test";
import { Document, Packer, Paragraph, Table, TableCell, TableRow } from "docx";
import { type Locale, translate } from "../../src/i18n";
import { importSpecificationFile } from "../../src/lib/specification/import.server";
import { newUser } from "../db/helpers";
import { must } from "../db/register-setup";
import { passSecondFactor } from "./second-factor";

// Audit of 1.7, lot 5 (J5): the last link of R82. A fabricated airflow table whose total does not
// add up is imported as an equipment schedule; the review computes it and shows a possible gap; a
// person decides the finding through a requirement that person validated, then the finding offers
// to create the check, whose inputs wait for a person's validation. Both languages.

type Account = Awaited<ReturnType<typeof newUser>>;
type Key = Parameters<typeof translate>[1];

async function signIn(page: Page, locale: Locale, who: Account) {
  const t = (key: Key) => translate(locale, key);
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

const cellRow = (cells: string[]) =>
  new TableRow({ children: cells.map((c) => new TableCell({ children: [new Paragraph(c)] })) });

/** A table of the project manager whose stated total (300) is not the sum of its rows (350). */
async function airflowTable() {
  const doc = new Document({
    sections: [
      {
        children: [
          new Paragraph(`Tableau des débits ${randomUUID().slice(0, 8)}`),
          new Table({
            rows: [
              cellRow(["Local", "Débit soufflé"]),
              cellRow(["Salle 1", "200 m3/h"]),
              cellRow(["Salle 2", "150 m3/h"]),
              cellRow(["Total", "300 m3/h"]),
            ],
          }),
        ],
      },
    ],
  });
  return new Uint8Array(await Packer.toBuffer(doc));
}

for (const locale of ["en", "fr"] as const) {
  test(`a decided table finding offers to create its check (${locale})`, async ({ page }) => {
    test.setTimeout(240_000);
    const t = (key: Key, vars?: Record<string, string | number>) => translate(locale, key, vars);
    const owner = await newUser();
    const { id: projectId } = await must(
      owner.db
        .from("project")
        .insert({ name: `E2E ${randomUUID().slice(0, 8)}` })
        .select("id")
        .single(),
    );
    const imported = await importSpecificationFile(
      owner.db,
      projectId,
      {
        name: "Tableau-debits.docx",
        type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        bytes: await airflowTable(),
      },
      { kind: "equipment_schedule" },
    );
    if (!imported.ok) throw new Error(`import refused: ${imported.error}`);
    await must(
      owner.db.rpc("create_deliverable", { p_project_id: projectId, p_title: "Air balance note" }),
    );

    await signIn(page, locale, owner);
    await page.goto(`/projects/${projectId}/baseline-review`);
    await expect(page.getByLabel(t("language.label")).first()).toBeEnabled();
    // The computation on tables alone: no model, no quote.
    for (const pass of ["piece_list", "cctp_dpgf", "tags", "indices"])
      await page.getByTestId(`pass-${pass}`).uncheck();
    await page.getByTestId("pass-tables").check();
    await page.getByRole("button", { name: t("baselineReview.start.submit") }).click();
    await expect(page.getByTestId("review-state")).toHaveText(
      t("baselineReview.progress.finished"),
      { timeout: 120_000 },
    );
    const finding = page.getByTestId("finding");
    await expect(finding).toHaveCount(1);
    await expect(finding.getByTestId("finding-kind")).toHaveText(
      t("baselineReview.findings.kinds.table_total"),
    );
    // Not decided yet: no check is offered.
    await expect(finding.getByTestId("finding-checks")).toHaveText(
      t("baselineReview.findingCheck.needsDecision"),
    );

    // A person writes the requirement on the row of the total and validates it (as the
    // requirements screen does).
    const source = await must(
      owner.db
        .from("baseline_finding_source")
        .select("fragment_id, passage")
        .eq("project_id", projectId)
        .eq("ordinal", 0)
        .single(),
    );
    const text = "Le total des débits est la somme des débits des locaux.";
    const proposed = await must(
      owner.db.rpc("propose_requirement", {
        p_fragment_id: source.fragment_id as string,
        p_text: text,
        p_passage: source.passage as string,
        p_origin: "human",
      }),
    );
    await must(
      owner.db.rpc("decide_requirement", {
        p_revises_id: proposed,
        p_status: "validated",
        p_text: text,
        p_passage: source.passage as string,
        p_quantity_kind: "volume_flow",
        p_comparator: "le",
        p_threshold: "1.5",
        p_unit: "m3/h",
      }),
    );

    // Decided through that requirement, then the check is created on a deliverable.
    await finding.getByText(t("baselineReview.triage.title"), { exact: true }).click();
    await finding.getByTestId("triage-status").selectOption("decided");
    await expect(finding.getByLabel(t("baselineReview.triage.requirement"))).toContainText(text);
    await finding.getByTestId("triage-save").click();
    await expect(finding.getByRole("status")).toHaveText(t("baselineReview.triage.saved"));
    const checks = finding.getByTestId("finding-checks");
    await checks.locator("summary").click();
    await expect(checks.getByLabel(t("baselineReview.findingCheck.deliverable"))).toContainText(
      "Air balance note",
    );
    await checks.getByRole("button", { name: t("baselineReview.findingCheck.submit") }).click();
    await expect(finding.getByTestId("finding-check-created")).toContainText(
      t("baselineReview.findingCheck.created", { count: 1 }),
    );

    // The check exists with its three values as proposed inputs, and no result.
    const check = await must(
      owner.db.from("rule_check").select("id, rule").eq("project_id", projectId).single(),
    );
    expect(check.rule).toBe("sum_balance");
    const inputs = await must(
      owner.db
        .from("check_input")
        .select("name, value, status")
        .eq("check_id", check.id)
        .order("seq"),
    );
    expect(inputs).toEqual([
      { name: "total", value: "300", status: "proposed" },
      { name: "part.1", value: "200", status: "proposed" },
      { name: "part.2", value: "150", status: "proposed" },
    ]);
    expect(
      await must(owner.db.from("displayed_check_result").select("id").eq("check_id", check.id)),
    ).toEqual([]);
    // The link opens the checks screen, where the inputs are validated.
    await finding
      .getByRole("link", { name: t("baselineReview.findingCheck.openChecks") })
      .first()
      .click();
    await expect(page).toHaveURL(new RegExp(`/projects/${projectId}/checks`));
    await expect(page.getByRole("main")).toContainText("Air balance note");
  });
}
