import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { expect, type Page, test } from "@playwright/test";
import { type Locale, translate } from "../../src/i18n";
import { newUser } from "../db/helpers";
import { METHOD_STATEMENT_DOCX, MINUTES_PDF, PHASE_TERM } from "../fixtures/phases";
import { passSecondFactor } from "./second-factor";

// R15 (Done when): in both languages, an execution document and site minutes imported from the
// Imports page, then found on the search screen under their phase with code, index and date.

const fixture = (name: string) =>
  fileURLToPath(new URL(`../fixtures/files/${name}`, import.meta.url));

async function seed() {
  const { db, email, password, secret } = await newUser();
  const project = await db
    .from("project")
    .insert({ name: `E2E ${randomUUID().slice(0, 8)}` })
    .select()
    .single();
  if (project.error) throw project.error;
  const entry = await db
    .from("register_entry")
    .insert({
      project_id: project.data.id,
      code: "EXE-MO-001",
      title: "Mode opératoire réseaux",
      kind: "method_statement",
    })
    .select()
    .single();
  if (entry.error) throw entry.error;
  const drafted = await db.rpc("record_index_event", {
    p_entry_id: entry.data.id,
    p_kind: "drafted",
    p_index: "A",
  });
  if (drafted.error) throw drafted.error;
  return { credentials: { email, password, secret }, projectId: project.data.id };
}

async function signIn(
  page: Page,
  locale: Locale,
  credentials: { email: string; password: string; secret: string },
) {
  const t = (key: Parameters<typeof translate>[1]) => translate(locale, key);
  await page.context().clearCookies();
  await page.goto("/login");
  const language = page.getByLabel(translate("en", "language.label"));
  await expect(language).toBeEnabled();
  await language.selectOption(locale);
  await expect(page.locator("html")).toHaveAttribute("lang", locale);
  await page.getByLabel(t("auth.email")).fill(credentials.email);
  await page.getByLabel(t("auth.password")).fill(credentials.password);
  await page.getByRole("button", { name: t("auth.signIn"), exact: true }).click();
  await passSecondFactor(page, locale, credentials.secret);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("projects.title"));
}

for (const locale of ["en", "fr"] as const) {
  test(`execution document and site minutes found under their phase (${locale})`, async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const t = (key: Parameters<typeof translate>[1], vars?: Record<string, string | number>) =>
      translate(locale, key, vars);
    const { credentials, projectId } = await seed();
    await signIn(page, locale, credentials);
    await page.goto(`/projects/${projectId}`);

    const execution = page.getByRole("form", { name: t("phaseSources.execution") });
    // A choice made before the page is hydrated is lost: choose again until its indices show.
    await expect(async () => {
      await execution.getByLabel(t("phaseSources.entry")).selectOption("");
      await execution
        .getByLabel(t("phaseSources.entry"))
        .selectOption({ label: "Mode opératoire réseaux · EXE-MO-001" });
      await expect(execution.getByRole("option", { name: "A", exact: true })).toHaveCount(1, {
        timeout: 2_000,
      });
    }).toPass();
    await execution.getByLabel(t("phaseSources.index")).selectOption("A");
    await execution
      .getByLabel(t("phaseSources.file"))
      .setInputFiles(fixture(METHOD_STATEMENT_DOCX.file));
    await execution.getByRole("button", { name: t("phaseSources.import") }).click();
    await expect(
      page.getByText(`Mode opératoire réseaux · ${t("search.index", { index: "A" })}`),
    ).toBeVisible();

    const minutes = page.getByRole("form", { name: t("phaseSources.minutes") });
    await minutes.getByLabel(t("phaseSources.meetingNumber")).fill(MINUTES_PDF.number);
    await minutes.getByLabel(t("phaseSources.meetingOn")).fill(MINUTES_PDF.meetingOn);
    await minutes.getByLabel(t("phaseSources.file")).setInputFiles(fixture(MINUTES_PDF.file));
    await minutes.getByRole("button", { name: t("phaseSources.import") }).click();
    await expect(page.getByText(t("search.meeting", { number: MINUTES_PDF.number }))).toBeVisible();

    await page.goto(`/projects/${projectId}/search?q=${PHASE_TERM}`);
    const hits = page.getByRole("list", { name: t("search.title") }).getByRole("listitem");
    await expect(hits).toHaveCount(2);
    await page.getByLabel(t("search.phase")).selectOption("site_meeting");
    await expect(hits).toHaveCount(1);
    await expect(hits.first()).toContainText(t("search.phases.site_meeting"));
    await expect(hits.first()).toContainText(t("search.meeting", { number: MINUTES_PDF.number }));
    await page.getByLabel(t("search.phase")).selectOption("execution");
    await expect(hits).toHaveCount(1);
    await expect(hits.first()).toContainText("EXE-MO-001");
    await expect(hits.first()).toContainText(t("search.index", { index: "A" }));
  });
}
