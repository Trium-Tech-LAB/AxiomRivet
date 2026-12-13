import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { translate, translatePlural } from "../../src/i18n";
import { passSecondFactor } from "./second-factor";

// R134: a file nothing classified is proposed again once a naming pattern was validated; the
// proposal shows beside the file, unticked, a later one replaces it until a person ticks or edits
// it, and the file enters the baseline only once a person
// ticks it and confirms. The labels of `other` show on the classification screen.

const DB_URL =
  process.env.SUPABASE_DB_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
const t = (key: Parameters<typeof translate>[1], vars?: Record<string, string | number>) =>
  translate("en", key, vars);
const sql = (statement: string) =>
  execFileSync("psql", [DB_URL, "-v", "ON_ERROR_STOP=1", "-Atc", statement]).toString();

async function invented(line: string) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  doc.addPage([595, 842]).drawText(line, { x: 50, y: 780, size: 11, font });
  return Buffer.from(await doc.save());
}

test("a file proposed again changes only once a person confirms it", async ({ page }) => {
  test.setTimeout(150_000);
  const token = `ZE${randomUUID()
    .replace(/[^a-f]/g, "")
    .slice(0, 6)
    .toUpperCase()}`;
  const email = `e2e-${randomUUID()}@example.test`;
  await page.context().clearCookies();
  await page.goto("/login");
  await expect(page.getByLabel(t("language.label"))).toBeEnabled();
  await page.getByLabel(t("auth.email")).fill(email);
  await page.getByLabel(t("auth.password")).fill(`pw-${randomUUID()}`);
  await page.getByRole("button", { name: t("auth.signUp") }).click();
  await passSecondFactor(page, "en");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("projects.title"));
  await page.getByLabel(t("projects.name")).fill(`E2E ${randomUUID().slice(0, 8)}`);
  await page.getByRole("button", { name: t("projects.create") }).click();
  const panel = page.getByRole("region", { name: t("specification.title") });

  const file = `${token}-0001.pdf`;
  // A second file no pattern reads keeps the button shown after the first is proposed again.
  const still = `${token}Q 0002.pdf`;
  await panel.getByLabel(t("intake.files")).setInputFiles([
    {
      name: file,
      mimeType: "application/pdf",
      buffer: await invented(`Invented piece without any keyword ${randomUUID()}.`),
    },
    {
      name: still,
      mimeType: "application/pdf",
      buffer: await invented(`Another invented piece without any keyword ${randomUUID()}.`),
    },
  ]);
  const table = panel.getByRole("table", { name: t("intake.table") });
  const kind = table.getByLabel(t("intake.kindOf", { file }));
  await expect(kind).toHaveValue("");

  // A pattern validated since (here by the operator, as the database owner, for an invented word).
  sql(`insert into public.classification_pattern (position, token, kind, operator_name, created_by)
    select 0, '${token}', 'technical_note', 'E2E operator', id from auth.users
    where email = '${email}'`);
  await panel.getByRole("button", { name: t("intake.again.staged") }).click();
  await expect(
    panel.getByRole("status").filter({
      hasText: t("intake.again.done", {
        proposed: 2,
        classified: 1,
        unread: 0,
        left: 0,
      }),
    }),
  ).toBeVisible();
  await expect(kind).toHaveValue("technical_note");
  await expect(
    table.getByText(
      t("intake.again.origin", { origin: t("classificationSettings.origins.pattern") }),
    ),
  ).toBeVisible();
  const keep = table.getByLabel(t("intake.keep", { file }));
  await expect(keep).not.toBeChecked();

  // A later proposal replaces a draft nobody ticked or edited, while the table stays shown.
  sql(`insert into public.classification_pattern_withdrawal (pattern_id, operator_name, created_by)
    select p.id, 'E2E operator', p.created_by from public.classification_pattern p
    where p.token = '${token}'`);
  sql(`insert into public.classification_pattern (position, token, kind, operator_name, created_by)
    select 0, '${token}', 'drawing', 'E2E operator', id from auth.users
    where email = '${email}'`);
  await panel.getByRole("button", { name: t("intake.again.staged") }).click();
  await expect(kind).toHaveValue("drawing");
  await expect(keep).not.toBeChecked();
  expect(
    sql(`select count(*) from public.document d join public.project p on p.id = d.project_id
      join auth.users u on u.id = p.owner_id where u.email = '${email}'`).trim(),
  ).toBe("0");

  // The person ticks it and confirms: only then does it enter the baseline, with that kind.
  await keep.check();
  await panel.getByRole("button", { name: translatePlural("en", "intake.confirm", 1) }).click();
  await expect(panel.getByText(t("intake.result", { imported: 1, failed: 0 }))).toBeVisible();
  expect(
    sql(`select string_agg(d.piece_kind::text, ',') from public.document d
      join public.project p on p.id = d.project_id join auth.users u on u.id = p.owner_id
      where u.email = '${email}'`).trim(),
  ).toBe("drawing");

  // A deployment administrator reads the labels of `other`, grouped, on the classification screen.
  sql(`insert into public.deployment_admin_grant (user_id, action, display_name, granted_by_name)
    select id, 'grant', 'E2E Admin', 'E2E operator' from auth.users where email = '${email}'`);
  await page.goto("/settings/classification");
  await expect(
    page.getByRole("heading", { name: t("classificationSettings.otherLabels.title") }),
  ).toBeVisible();
  // R136: without the operator's address, the report is off and nothing can be prepared.
  await expect(page.getByTestId("report-off")).toHaveText(t("classificationSettings.report.off"));
  await expect(
    page.getByRole("button", { name: t("classificationSettings.report.prepare") }),
  ).toHaveCount(0);
  sql(`insert into public.deployment_admin_grant (user_id, action, display_name, granted_by_name)
    select id, 'revoke', 'E2E Admin', 'E2E operator' from auth.users where email = '${email}'`);
  sql(`insert into public.classification_pattern_withdrawal (pattern_id, operator_name, created_by)
    select p.id, 'E2E operator', p.created_by from public.classification_pattern p
    where p.token = '${token}' and not exists (select 1
      from public.classification_pattern_withdrawal w where w.pattern_id = p.id)`);
});
