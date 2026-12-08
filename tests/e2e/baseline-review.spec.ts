import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { expect, type Page, test } from "@playwright/test";
import { type Locale, translate } from "../../src/i18n";
import { expandMenu } from "./menu";
import { passSecondFactor } from "./second-factor";

// R79, R80, R83: the contract baseline review screen on fabricated pieces. A CCTP with articles
// 2.1 and 2.2 and a DPGF with a row for 2.1 only are written through the database functions, as
// the account that signed up; the screen runs the checks without a model, shows the reading sheet
// (counts, never a score), the finding for article 2.2, and records its triage.

const DB_URL =
  process.env.SUPABASE_DB_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres";

async function signUp(page: Page, locale: Locale) {
  await page.context().clearCookies();
  await page.goto("/login");
  const t = (key: Parameters<typeof translate>[1]) => translate(locale, key);
  const language = page.getByLabel(translate("en", "language.label"));
  await expect(language).toBeEnabled();
  await language.selectOption(locale);
  await expect(page.locator("html")).toHaveAttribute("lang", locale);
  const email = `e2e-${randomUUID()}@example.test`;
  await page.getByLabel(t("auth.email")).fill(email);
  await page.getByLabel(t("auth.password")).fill(`pw-${randomUUID()}`);
  await page.getByRole("button", { name: t("auth.signUp") }).click();
  await passSecondFactor(page, locale);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("projects.title"));
  return email;
}

function seed(email: string, projectId: string) {
  if (!/^e2e-[0-9a-f-]{36}@example\.test$/.test(email) || !/^[0-9a-f-]{36}$/.test(projectId))
    throw new Error("unexpected seed input");
  const uid = execFileSync("psql", [
    DB_URL,
    "-Atc",
    `select id from auth.users where email = '${email}'`,
  ])
    .toString()
    .trim();
  const sql = `
select set_config('request.jwt.claims',
  '{"sub":"${uid}","role":"authenticated","aal":"aal2"}', true);
do $$
declare
  p uuid := '${projectId}';
  w uuid;
  sha text;
begin
  w := public.create_work_package(p_project_id => p, p_code => '07', p_name => 'Lot 07',
    p_trade => 'hvac');
  sha := md5(random()::text) || md5(random()::text);
  perform public.import_specification(p_project_id => p, p_file_name => 'CCTP-07.pdf',
    p_sha256 => sha, p_storage_path => p || '/' || sha, p_piece_kind => 'cctp',
    p_work_package_ids => array[w],
    p_fragments => jsonb_build_array(
      jsonb_build_object('ordinal', 0, 'section_path', array['2.1 Air handling unit'],
        'article', '2.1', 'page', 1, 'text', '2.1 Air handling unit CTA-01, fabricated.'),
      jsonb_build_object('ordinal', 1, 'section_path', array['2.2 Fire dampers'],
        'article', '2.2', 'page', 1, 'text', '2.2 Fire dampers on every crossing, fabricated.')));
  sha := md5(random()::text) || md5(random()::text);
  perform public.import_specification(p_project_id => p, p_file_name => 'DPGF-07.xlsx',
    p_sha256 => sha, p_storage_path => p || '/' || sha, p_piece_kind => 'dpgf',
    p_work_package_ids => array[w],
    p_fragments => jsonb_build_array(
      jsonb_build_object('ordinal', 0, 'section_path', array[]::text[], 'article', '2.1',
        'page', null, 'sheet', 'DPGF', 'row_number', 5,
        'text', '2.1 CTA-01 air handling unit')));
end;
$$;`;
  execFileSync("psql", [DB_URL, "-v", "ON_ERROR_STOP=1", "-Atc", sql]);
}

for (const locale of ["en", "fr"] as const) {
  test(`baseline review: run, reading sheet and triage (${locale})`, async ({ page }) => {
    test.setTimeout(180_000);
    const t = (key: Parameters<typeof translate>[1], vars?: Record<string, string | number>) =>
      translate(locale, key, vars);
    const email = await signUp(page, locale);
    await page.getByLabel(t("projects.name")).fill(`E2E ${randomUUID().slice(0, 8)}`);
    await page.getByRole("button", { name: t("projects.create") }).click();
    await expandMenu(page, { name: t("baselineReview.open") });
    await page.getByRole("link", { name: t("baselineReview.open"), exact: true }).click();
    await expect(
      page.getByRole("heading", { level: 1, name: t("baselineReview.title") }),
    ).toBeVisible();
    await expect(page.getByTestId("review-statement")).toHaveText(t("baselineReview.statement"));
    const projectId = /projects\/([0-9a-f-]{36})/.exec(page.url())?.[1];
    if (!projectId) throw new Error("no project id in the URL");
    seed(email, projectId);
    await page.reload();
    // Hydrated before any click: the language select is enabled once React has taken over.
    await expect(page.getByLabel(t("language.label"))).toBeEnabled();
    await expect(
      page.getByRole("button", { name: t("baselineReview.start.submit") }),
    ).toBeEnabled();

    // Phase A only, ticked by default: no model, no quote, no call cap.
    await expect(page.getByTestId("pass-cctp_dpgf")).toBeChecked();
    await expect(page.getByTestId("pass-requirements")).not.toBeChecked();
    await page.getByRole("button", { name: t("baselineReview.start.submit") }).click();
    await expect(page.getByTestId("review-state")).toHaveText(
      t("baselineReview.progress.finished"),
      {
        timeout: 90_000,
      },
    );

    // The reading sheet: one row per piece, counts only; no percentage anywhere.
    const rows = page.getByTestId("sheet-row");
    await expect(rows).toHaveCount(2);
    const cctp = rows.filter({ hasText: "CCTP-07.pdf" });
    await expect(cctp.getByTestId("sheet-checks-done")).toContainText(
      t("baselineReview.passes.cctp_dpgf"),
    );
    await expect(page.getByRole("main")).not.toContainText("%");

    // The finding: article 2.2 has no DPGF row, with its passage and the indicative label.
    const finding = page.getByTestId("finding");
    await expect(finding).toHaveCount(1);
    await expect(finding.getByTestId("finding-kind")).toHaveText(
      t("baselineReview.findings.kinds.article_without_row"),
    );
    await expect(finding.getByTestId("finding-source").first()).toContainText("2.2 Fire dampers");
    await expect(finding.getByTestId("finding-indicative")).toBeVisible();
    await expect(cctp.getByTestId("sheet-findings")).toHaveText(
      t("baselineReview.sheet.triaged", { triaged: 0, count: 1 }),
    );

    // Triage: dismissed with a reason; the count on the reading sheet follows.
    await finding.getByText(t("baselineReview.triage.title"), { exact: true }).click();
    await finding.getByTestId("triage-status").selectOption("dismissed");
    await finding
      .getByLabel(t("baselineReview.triage.reason"), { exact: true })
      .selectOption("covered_elsewhere");
    await finding.getByTestId("triage-save").click();
    await expect(finding.getByRole("status")).toHaveText(t("baselineReview.triage.saved"));
    await expect(cctp.getByTestId("sheet-findings")).toHaveText(
      t("baselineReview.sheet.triaged", { triaged: 1, count: 1 }),
    );
  });
}
