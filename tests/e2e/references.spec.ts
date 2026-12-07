import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { expect, type Page, test } from "@playwright/test";
import { type Locale, translate } from "../../src/i18n";
import { REGULATION_MD, STANDARD_MD } from "../fixtures/reference";
import { expandMenu } from "./menu";
import { passSecondFactor } from "./second-factor";

// R17: the import screen of regulations and standards, in the public default (reference_only, both
// switches off, restored by tests/db/reference-texts.test.ts): a regulation keeps its text, a
// standard only its reference and clause numbers, and a requirement is typed from a clause.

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

const file = (name: string, text: string) => ({
  name,
  mimeType: "text/markdown",
  // Unique bytes: the shared database refuses nothing, but a duplicate would be reported as such.
  buffer: Buffer.from(`${text}\nFabricated run ${randomUUID()}.\n`),
});

for (const locale of ["en", "fr"] as const) {
  test(`regulations and standards: import and type a requirement (${locale})`, async ({ page }) => {
    test.setTimeout(180_000);
    const t = (key: Parameters<typeof translate>[1], vars?: Record<string, string | number>) =>
      translate(locale, key, vars);
    await signUp(page, locale);
    // Not a deployment administrator: no settings link.
    await expandMenu(page);
    await expect(page.getByRole("link", { name: t("nav.referenceSettings") })).toHaveCount(0);
    await page.getByLabel(t("projects.name")).fill(`E2E ${randomUUID().slice(0, 8)}`);
    await page.getByRole("button", { name: t("projects.create") }).click();
    await expandMenu(page, { name: t("references.open") });
    await page.getByRole("link", { name: t("references.open") }).click();
    await expect(
      page.getByRole("heading", { level: 1, name: t("references.title") }),
    ).toBeVisible();
    await expect(page.getByTestId("reference-mode")).toContainText(t("references.referenceOnly"));
    await expect(page.getByTestId("reference-mode")).toContainText(t("references.modelOff"));
    await expect(page.getByText(t("references.empty"))).toBeVisible();

    const submit = page.getByRole("button", { name: t("references.submit"), exact: true });
    await expect(submit).toBeEnabled();

    // A standard: references only.
    await page
      .getByLabel(t("references.file"), { exact: true })
      .setInputFiles(file("FAB-STD-0001.md", STANDARD_MD));
    await page.getByLabel(t("references.kind"), { exact: true }).selectOption("mandatory_standard");
    await page.getByLabel(t("references.reference"), { exact: true }).fill("FAB-STD-0001");
    await page
      .getByLabel(t("references.textTitle"), { exact: true })
      .fill("Fabricated marble joints");
    await page.getByLabel(t("references.editionOn"), { exact: true }).fill("2025-06-01");
    await submit.click();
    await expect(page.getByRole("status")).toHaveText(
      t("references.importedReferencesOnly", { reference: "FAB-STD-0001", clauses: 5 }),
    );
    const standard = page.getByTestId("reference-text").filter({ hasText: "FAB-STD-0001" });
    await expect(standard.getByTestId("reference-stored")).toHaveText(
      t("references.referencesOnly"),
    );
    await expect(standard.getByTestId("reference-clauses")).toContainText("5");
    await expect(standard).toContainText(t("pieceKinds.mandatory_standard"));

    // A regulation: its text is kept.
    await page
      .getByLabel(t("references.file"), { exact: true })
      .setInputFiles(file("FAB-REG-0001.md", REGULATION_MD));
    await page.getByLabel(t("references.kind"), { exact: true }).selectOption("regulation");
    await page.getByLabel(t("references.reference"), { exact: true }).fill("FAB-REG-0001");
    await submit.click();
    await expect(page.getByRole("status")).toContainText("FAB-REG-0001");
    const regulation = page.getByTestId("reference-text").filter({ hasText: "FAB-REG-0001" });
    await expect(regulation.getByTestId("reference-stored")).toHaveText(t("references.stored"));

    // A requirement typed from clause 2.1 of the standard, citing the clause alone.
    await standard.getByText(t("references.type"), { exact: true }).click();
    await standard
      .getByLabel(t("references.clause"), { exact: true })
      .selectOption({ label: "2.1" });
    await expect(standard.getByText(t("references.citeClauseHint"))).toBeVisible();
    await standard
      .getByLabel(t("references.requirementText"), { exact: true })
      .fill("Air velocity in the fabricated marble duct is at most 3 m/s.");
    await standard.getByRole("button", { name: t("references.typeSubmit") }).click();
    await expect(standard.getByTestId("typed-status")).toHaveText(t("references.typed"));

    // It waits for a person on the requirements screen, citing its clause.
    await expandMenu(page, { name: t("requirements.open") });
    await page.getByRole("link", { name: t("requirements.open") }).click();
    await expect(page.getByTestId("requirement-clause").first()).toHaveText(
      t("references.citesClause", { clause: "2.1", reference: "FAB-STD-0001" }),
    );
  });
}

test("regulations and standards: the operator's settings screen (fr)", async ({ page }) => {
  test.setTimeout(120_000);
  const t = (key: Parameters<typeof translate>[1]) => translate("fr", key);
  const email = await signUp(page, "fr");
  if (!/^e2e-[0-9a-f-]{36}@example\.test$/.test(email)) throw new Error("unexpected e-mail");
  execFileSync("psql", [
    DB_URL,
    "-v",
    "ON_ERROR_STOP=1",
    "-Atc",
    `insert into public.deployment_admin_grant (user_id, action, display_name, granted_by_name)
     select id, 'grant', 'E2E Admin', 'E2E operator' from auth.users where email = '${email}'`,
  ]);
  await page.goto("/projects");
  await expandMenu(page, { name: t("nav.referenceSettings") });
  await page.getByRole("link", { name: t("nav.referenceSettings") }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("referenceSettings.title"));
  // Read only: the mode is deployment-wide, and other tests share the database.
  await expect(page.getByTestId("reference-in-force")).toContainText(
    t("referenceSettings.modes.reference_only"),
  );
  await expect(page.getByTestId("declaration-latest")).toBeVisible();
  await expect(page.getByRole("button", { name: t("referenceSettings.save") })).toBeEnabled();
  await expect(
    page.getByRole("button", { name: t("referenceSettings.declaration.save") }),
  ).toBeEnabled();
});

test("regulations and standards: a CSV of references, clauses and values (fr)", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const t = (key: Parameters<typeof translate>[1], vars?: Record<string, string | number>) =>
    translate("fr", key, vars);
  await signUp(page, "fr");
  await page.getByLabel(t("projects.name")).fill(`E2E ${randomUUID().slice(0, 8)}`);
  await page.getByRole("button", { name: t("projects.create") }).click();
  await expandMenu(page, { name: t("references.open") });
  await page.getByRole("link", { name: t("references.open") }).click();
  await expect(page.getByRole("heading", { level: 1, name: t("references.title") })).toBeVisible();

  const csv = [
    "kind;reference;title;edition_on;clause;requirement;quantity_kind;comparator;threshold;unit",
    "voluntary_standard;FAB-STD-0501;Fabricated grille standard;2024-02-01;3.1;;;;;",
    "voluntary_standard;FAB-STD-0501;;2024-02-01;3.2;Grille face velocity;velocity;≤;2,5;m/s",
    "regulation;FAB-REG-0501;Fabricated order;;7;Smoke extract in every corridor;;;;",
    "voluntary_standard;FAB-STD-0501;;2024-02-01;3.3;;velocity;le;;",
  ].join("\n");
  await page.getByLabel(t("references.csv.file"), { exact: true }).setInputFiles({
    name: "references.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(csv),
  });
  await page.getByRole("button", { name: t("references.csv.submit") }).click();
  await expect(page.getByTestId("csv-counts")).toHaveText(
    t("references.csv.done", {
      rows: 4,
      created: 1,
      found: 0,
      clauses: 2,
      proposed: 1,
      already: 0,
      refused: 2,
    }),
  );
  const refused = page.getByTestId("csv-refused").getByRole("listitem");
  await expect(refused).toHaveText([
    `${t("references.csv.line", { line: 4 })} ${t("references.csv.lineErrors.regulationFile")}`,
    `${t("references.csv.line", { line: 5 })} ${t("references.csv.lineErrors.quantity")}`,
  ]);
  const standard = page.getByTestId("reference-text").filter({ hasText: "FAB-STD-0501" });
  await expect(standard.getByTestId("reference-stored")).toHaveText(t("references.referencesOnly"));
  await expect(standard.getByTestId("reference-clauses")).toContainText("2");

  // The typed value waits for a person on the requirements screen, citing its clause.
  await expandMenu(page, { name: t("requirements.open") });
  await page.getByRole("link", { name: t("requirements.open") }).click();
  await expect(page.getByTestId("requirement-clause").first()).toHaveText(
    t("references.citesClause", { clause: "3.2", reference: "FAB-STD-0501" }),
  );
});
