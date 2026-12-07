import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { expect, type Page, test } from "@playwright/test";
import { type Locale, translate } from "../../src/i18n";
import { expandMenu } from "./menu";
import { passSecondFactor } from "./second-factor";

// R18: the precedence screen on fabricated pieces and invented references. The pieces and their
// validated requirements are written through the database functions, as the account that signed
// up (its claims set for one transaction); the screen then groups them and records what applies.

const DB_URL =
  process.env.SUPABASE_DB_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres";

const CONTRACT = "Contract: air velocity in main ducts at most 4 m/s.";
const STANDARD = "Standard: air velocity at most 5 m/s.";
const DECREE = "Decree: duct pressure at most 120 Pa.";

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

/** A CCTP citing FAB-STD-0102, the voluntary standard itself, a regulation: three requirements. */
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
  sha text;
  d uuid;
  v uuid;
begin
  sha := md5(random()::text) || md5(random()::text);
  d := public.import_specification(p_project_id => p, p_file_name => 'cctp-fabricated.pdf',
    p_sha256 => sha, p_storage_path => p || '/' || sha, p_piece_kind => 'cctp',
    p_fragments => jsonb_build_array(jsonb_build_object('ordinal', 0, 'section_path',
      array['2 Ventilation'], 'article', '2.1', 'page', 1, 'text',
      'Air velocity in main ducts is at most 4 m/s, following FAB-STD-0102.')));
  v := public.propose_requirement((select f.id from public.fragment f where f.document_id = d),
    '${CONTRACT}', 'Air velocity in main ducts is at most 4 m/s', 'human');
  perform public.decide_requirement(v, 'validated', '${CONTRACT}', 'Air velocity in main ducts is at most 4 m/s',
    'velocity', 'le', '4', 'm/s');

  sha := md5(random()::text) || md5(random()::text);
  d := public.import_reference_text(p_project_id => p, p_file_name => 'FAB-STD-0102.md',
    p_sha256 => sha, p_storage_path => null, p_fragments => '[]', p_clauses => array['2.1'],
    p_piece_kind => 'voluntary_standard', p_reference_code => 'FAB-STD-0102',
    p_edition_on => '2024-01-01');
  v := public.propose_clause_requirement(
    (select c.id from public.reference_clause c where c.document_id = d), '${STANDARD}');
  perform public.decide_requirement(v, 'validated', '${STANDARD}', null,
    'velocity', 'le', '5', 'm/s');

  sha := md5(random()::text) || md5(random()::text);
  d := public.import_reference_text(p_project_id => p, p_file_name => 'FAB-REG-0201.md',
    p_sha256 => sha, p_storage_path => p || '/' || sha, p_clauses => array['3'],
    p_fragments => jsonb_build_array(jsonb_build_object('ordinal', 0, 'section_path',
      array['3 Pressure'], 'article', '3', 'page', null, 'text',
      'Invented decree: duct pressure stays at most 120 Pa.')),
    p_piece_kind => 'regulation', p_reference_code => 'FAB-REG-0201');
  v := public.propose_requirement((select f.id from public.fragment f where f.document_id = d),
    '${DECREE}', 'Invented decree: duct pressure stays at most 120 Pa', 'human');
  perform public.decide_requirement(v, 'validated', '${DECREE}', 'Invented decree: duct pressure stays at most 120 Pa',
    'pressure', 'le', '120', 'Pa');
end;
$$;`;
  execFileSync("psql", [DB_URL, "-v", "ON_ERROR_STOP=1", "-Atc", sql]);
}

for (const locale of ["en", "fr"] as const) {
  test(`precedence: the rule and a person's decision (${locale})`, async ({ page }) => {
    test.setTimeout(180_000);
    const t = (key: Parameters<typeof translate>[1], vars?: Record<string, string | number>) =>
      translate(locale, key, vars);
    const email = await signUp(page, locale);
    await page.getByLabel(t("projects.name")).fill(`E2E ${randomUUID().slice(0, 8)}`);
    await page.getByRole("button", { name: t("projects.create") }).click();
    await expandMenu(page, { name: t("precedence.open") });
    await page.getByRole("link", { name: t("precedence.open") }).click();
    await expect(
      page.getByRole("heading", { level: 1, name: t("precedence.title") }),
    ).toBeVisible();
    const projectId = /projects\/([0-9a-f-]{36})/.exec(page.url())?.[1];
    if (!projectId) throw new Error("no project id in the URL");
    seed(email, projectId);
    await page.reload();
    await expect(page.getByText(t("precedence.empty"))).toBeVisible();

    const candidate = (text: string) =>
      page.getByTestId("precedence-candidate").filter({ hasText: text }).getByRole("checkbox");
    const createGroup = async (subject: string, texts: string[]) => {
      await page.getByLabel(t("precedence.subject"), { exact: true }).fill(subject);
      for (const text of texts) await candidate(text).check();
      await page.getByRole("button", { name: t("precedence.createSubmit") }).click();
      await expect(page.getByTestId("precedence-create-status")).toHaveText(
        t("precedence.created"),
      );
    };

    // 4 m/s in the CCTP against 5 m/s in a standard the CCTP cites: 4 applies, by the rule.
    await createGroup("Main duct, air velocity", [CONTRACT, STANDARD]);
    const velocity = page.getByTestId("precedence-group").filter({ hasText: "Main duct" });
    await expect(velocity.getByTestId("precedence-reason")).toHaveText(
      t("precedence.reasons.more_demanding"),
    );
    await expect(
      velocity.getByTestId("precedence-member").filter({ hasText: "FAB-STD-0102" }),
    ).toContainText(t("precedence.citedBy", { kind: t("pieceKinds.cctp"), article: "2.1" }));
    await velocity.getByRole("button", { name: t("precedence.record") }).click();
    await expect(velocity.getByTestId("precedence-decision")).toContainText(email);
    const applying = velocity.locator('[data-testid="precedence-member"][data-applies="true"]');
    await expect(applying).toContainText(CONTRACT);
    await expect(applying).toContainText(t("precedence.appliesBadge"));
    // The passage of the applying requirement opens the source viewer (audit of 1.2).
    const viewer = page.getByRole("complementary", { name: t("source.title") });
    await applying
      .getByRole("button", { name: t("source.open") })
      .first()
      .click();
    await expect(viewer).toBeVisible({ timeout: 30_000 });
    await page.keyboard.press("Escape");
    await expect(viewer).toHaveCount(0);

    // A velocity against a pressure: the rule asks a person, who records which applies and why.
    await createGroup("Main duct, velocity and pressure", [CONTRACT, DECREE]);
    const mixed = page.getByTestId("precedence-group").filter({ hasText: "velocity and pressure" });
    await expect(mixed.getByTestId("precedence-reason")).toHaveText(
      t("precedence.reasons.different_quantity"),
    );
    await mixed
      .getByLabel(t("precedence.choose"))
      .selectOption({ label: `FAB-REG-0201 · ${DECREE}` });
    await mixed.getByLabel(t("precedence.why")).fill("The fabricated decree governs this duct.");
    await mixed.getByRole("button", { name: t("precedence.recordHuman") }).click();
    await expect(mixed.getByTestId("precedence-decision")).toContainText(
      "The fabricated decree governs this duct.",
    );
    await expect(
      mixed.locator('[data-testid="precedence-member"][data-applies="true"]'),
    ).toContainText(DECREE);

    // R36: the standard's edition is not recorded yet; a person records the proposed one, the
    // edition in force on the effective date of the CCTP that cites it.
    const standardMember = velocity
      .getByTestId("precedence-member")
      .filter({ hasText: "FAB-STD-0102" });
    await expect(standardMember.getByTestId("precedence-edition")).toHaveText(
      t("precedence.editionNotRecorded"),
    );
    await expandMenu(page, { name: t("references.open") });
    await page.getByRole("link", { name: t("references.open") }).click();
    await expect(page.getByLabel(t("language.label")).first()).toBeEnabled();
    const edition = page.getByRole("listitem", { name: "FAB-STD-0102", exact: true });
    const label = "2024-01-01 (FAB-STD-0102.md)";
    await expect(edition.getByTestId("edition-proposal")).toContainText(
      t("references.editions.proposed", { edition: label }),
    );
    await expect(edition.getByTestId("edition-recorded")).toHaveText(
      t("references.editions.notRecorded"),
    );
    await edition.getByRole("button", { name: t("references.editions.recordProposal") }).click();
    await expect(edition.getByTestId("edition-recorded")).toHaveText(
      t("references.editions.recorded", { edition: label }),
    );
    await expandMenu(page, { name: t("precedence.open") });
    await page.getByRole("link", { name: t("precedence.open") }).click();
    await expect(
      page
        .getByTestId("precedence-group")
        .filter({ hasText: "Main duct, air velocity" })
        .getByTestId("precedence-member")
        .filter({ hasText: "FAB-STD-0102" })
        .getByTestId("precedence-edition"),
    ).toHaveText(t("precedence.editionRecorded"));
  });
}
