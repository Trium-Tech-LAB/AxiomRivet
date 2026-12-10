import { expect, type Page, test } from "@playwright/test";
import { type Locale, translate } from "../../src/i18n";
import { storedAt } from "../db/helpers";
import { deposit, must, newEntry, registerTeam, TODAY } from "../db/register-setup";
import { passSecondFactor } from "./second-factor";

// R99: the project's reviewers on their screen, each returned file with its reviewer, and the
// register filtered by reviewer, in English and French. Labels are invented.

async function signIn(
  page: Page,
  locale: Locale,
  who: { email: string; password: string; secret: string },
) {
  const t = (key: Parameters<typeof translate>[1]) => translate(locale, key);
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

for (const locale of ["en", "fr"] as const) {
  test(`each returned file names its reviewer, and the register filters by reviewer (${locale})`, async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const t = (key: Parameters<typeof translate>[1], values?: Record<string, string | number>) =>
      translate(locale, key, values);
    const team = await registerTeam();
    const { owner, projectId } = team;

    // The list, kept on its screen.
    await signIn(page, locale, owner);
    await page.goto(`/projects/${projectId}/reviewers`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("reviewers.title"));
    // The button is enabled once the page is hydrated: a submit before would be lost.
    await expect(page.getByRole("button", { name: t("reviewers.add") })).toBeEnabled();
    for (const [label, kind] of [
      ["MOE Exemple", "project_manager"],
      ["Contrôle Exemple", "technical_inspector"],
    ] as const) {
      await page.getByLabel(t("reviewers.label")).fill(label);
      await page.getByLabel(t("reviewers.kind")).selectOption(kind);
      await page.getByRole("button", { name: t("reviewers.add") }).click();
      await expect(page.getByTestId("reviewer").filter({ hasText: label })).toBeVisible();
    }
    const list = await must(
      owner.db.from("reviewer_state").select("reviewer_id, label").eq("project_id", projectId),
    );
    const idOf = (label: string) => list.find((r) => r.label === label)?.reviewer_id ?? "";

    // Two documents, each returned by one reviewer.
    for (const [code, label] of [
      ["PLN-RV-1", "MOE Exemple"],
      ["PLN-RV-2", "Contrôle Exemple"],
    ] as const) {
      const entry = await newEntry(owner.db, projectId, code, { kind: "drawing" });
      await deposit(team, entry, "A");
      await must(
        owner.db.rpc("import_review_return", {
          p_project_id: projectId,
          p_file_name: `${code}-visa.xlsx`,
          ...storedAt(projectId),
          p_source_entry_count: 0,
          p_skipped_entries: [],
          p_comments: [],
          p_document_code: code,
          p_revision: "A",
          p_review_code: "B",
          p_returned_on: TODAY,
          p_type: "review_sheet",
          p_reviewer_id: idOf(label),
        }),
      );
    }

    await page.goto(`/projects/${projectId}/register`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("register.title"));
    // Hydrated: a choice made before would change the select without filtering.
    await expect(page.getByLabel(t("language.label"))).toBeEnabled();
    const filter = page.getByLabel(t("reviewers.filter"));
    await filter.selectOption(idOf("Contrôle Exemple"));
    await expect(page).toHaveURL(/reviewer=/);
    await expect(page.getByText("PLN-RV-2", { exact: true })).toBeVisible();
    await expect(page.getByText("PLN-RV-1", { exact: true })).toHaveCount(0);
    await filter.selectOption("none");
    await expect(page.getByText("PLN-RV-2", { exact: true })).toHaveCount(0);

    // The entry names each file's reviewer; the code reads through that reviewer's table.
    const entries = await must(
      owner.db.from("register_entry").select("id, code").eq("project_id", projectId),
    );
    const first = entries.find((e) => e.code === "PLN-RV-1")?.id ?? "";
    await page.goto(`/projects/${projectId}/register?entry=${first}`);
    await expect(page.getByLabel(t("language.label"))).toBeEnabled();
    const file = page.getByTestId("index-return");
    await expect(file).toHaveCount(1);
    await expect(file.getByLabel(t("reviewers.ofFile"))).toHaveValue(idOf("MOE Exemple"));
    await expect(file.getByTestId("index-return-meaning")).toContainText(
      t("register.codes.notMapped"),
    );
  });
}
