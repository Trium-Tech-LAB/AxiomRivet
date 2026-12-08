import { expect, type Page, test } from "@playwright/test";
import { type Locale, translate } from "../../src/i18n";
import { enterRows, sprinklerProject } from "../db/sprinkler-setup";
import { expandMenu } from "./menu";
import { passSecondFactor } from "./second-factor";

// R68: on the sprinkler installations screen, the fire safety statement and the stated limit on
// head counts; a person enters an installation of the fabricated calculation note on the screen,
// and each planted gap (an installation only one document names, a head count that differs, a row
// stating none, a valve set missing from or extra in the bill) is listed with its sources,
// counted, reported where it is listed, and a withdrawn row leaves the counts.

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
  test(`the heads and installations of the note and the schedule are reconciled, possible gaps only (${locale})`, async ({
    page,
  }) => {
    test.setTimeout(240_000);
    const t = (key: Parameters<typeof translate>[1], values?: Record<string, string | number>) =>
      translate(locale, key, values);
    const project = await sprinklerProject();
    // Seven rows entered beforehand; the person enters the note's PA-01 on the screen.
    await enterRows(project.sprinkler.db, project, [
      "note:PA-02",
      "note:PA-03",
      "note:PA-04",
      "schedule:PA-01",
      "schedule:PA-02",
      "schedule:PA-05",
      "schedule:PA-04",
    ]);

    await signIn(page, locale, project.owner);
    await page.goto(`/projects/${project.projectId}`);
    await expandMenu(page, { name: t("sprinklerInstallations.open"), exact: true });
    await page.getByRole("link", { name: t("sprinklerInstallations.open"), exact: true }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      t("sprinklerInstallations.title"),
    );
    await expect(page.getByTestId("fire-safety")).toContainText(t("checks.fireSafetyLine"));
    await expect(page.getByTestId("sprinkler-indicative")).toHaveText(
      t("sprinklerInstallations.indicative"),
    );
    // The stated limit: head counts are compared with no drawing.
    await expect(page.getByTestId("sprinkler-heads-limit")).toHaveText(
      t("sprinklerInstallations.headsLimit"),
    );
    await expect(page.getByTestId("sprinkler-drawings-off")).toHaveText(
      t("sprinklerInstallations.drawingsOff"),
    );

    const form = page.getByRole("form", { name: t("sprinklerInstallations.form.title") });
    await form
      .getByLabel(t("sprinklerInstallations.form.document"), { exact: true })
      .selectOption({ label: `NDC-SPK-001 A (${t("sprinklerInstallations.sources.note")})` });
    await form
      .getByLabel(t("sprinklerInstallations.form.installation"), { exact: true })
      .fill("pa-01");
    await form.getByLabel(t("sprinklerInstallations.form.heads"), { exact: true }).fill("120");
    const fragment = form.getByLabel(t("sprinklerInstallations.form.fragment"), { exact: true });
    const option = fragment.locator("option").filter({ hasText: "Poste PA-01 : 120" });
    await fragment.selectOption((await option.first().getAttribute("value")) ?? "");
    await form
      .getByLabel(t("sprinklerInstallations.form.passage"), { exact: true })
      .fill("Poste PA-01 : 120");
    await form.getByRole("button", { name: t("sprinklerInstallations.form.save") }).click();
    await expect(page.getByTestId("row-PA-01-note")).toContainText("120");

    const counts = page.getByTestId("sprinkler-counts");
    await expect(counts).toContainText(
      t("sprinklerInstallations.counts.rows", { rows: 8, noteRows: 4, scheduleRows: 4 }),
    );
    await expect(counts).toContainText(
      t("sprinklerInstallations.counts.installations", {
        inBoth: 3,
        inNoteNotInSchedule: 1,
        inScheduleNotInNote: 1,
      }),
    );
    await expect(counts).toContainText(
      t("sprinklerInstallations.counts.heads", { compared: 2, differ: 1, found: 1, notStated: 1 }),
    );
    await expect(counts).toContainText(
      t("sprinklerInstallations.counts.schedules", { sought: 8, missing: 2, extra: 1, found: 6 }),
    );
    await expect(
      page.getByTestId("sprinkler-in-note-not-in-schedule").getByTestId("item-PA-03-note"),
    ).toContainText("Poste PA-03 : 48");
    await expect(
      page.getByTestId("sprinkler-in-schedule-not-in-note").getByTestId("item-PA-05-schedule"),
    ).toContainText("PA-05 : 32");
    // Both sources of a head count that differs.
    const differs = page.getByTestId("sprinkler-heads-differ").getByTestId("item-PA-02");
    await expect(differs).toContainText(
      t("sprinklerInstallations.headsDifferItem", {
        tag: "PA-02",
        noteHeads: 96,
        scheduleHeads: 90,
      }),
    );
    await expect(differs).toContainText("Poste PA-02 : 96");
    await expect(differs).toContainText("PA-02 : 90");
    await expect(
      page.getByTestId("sprinkler-heads-not-stated").getByTestId("item-PA-04-note"),
    ).toBeVisible();
    // Against the bill: PA-03 and PA-05 missing, PA-06 extra.
    const missing = page.getByTestId("sprinkler-schedules-missing");
    await expect(missing.getByTestId("item-PA-03-note")).toBeVisible();
    await expect(missing.getByTestId("item-PA-05-schedule")).toBeVisible();
    await expect(
      page.getByTestId("sprinkler-schedules-extra").getByTestId("item-PA-06"),
    ).toBeVisible();
    // An installation found (PA-01, on both documents and on the bill) is never listed.
    await expect(page.getByTestId(/^item-PA-01/)).toHaveCount(0);

    // A possible gap is reported where it is listed.
    await differs.getByRole("button", { name: t("feedback.button") }).click();
    await differs.getByLabel(t("feedback.categories.wrong")).check();
    await differs.getByRole("button", { name: t("feedback.send") }).click();
    await expect(differs.getByText(t("feedback.sent"))).toBeVisible();
    const reports = await project.owner.db
      .from("feedback")
      .select("subject_kind, subject_key, detail")
      .eq("project_id", project.projectId);
    expect(reports.data).toMatchObject([
      {
        subject_kind: "sprinkler_reconciliation_item",
        subject_key: "sprinkler_reconciliation",
        detail: { list: "heads_differ", tag: "PA-02" },
      },
    ]);

    // Withdrawn, the installation leaves the valve set schedule and the counts.
    await page
      .getByRole("button", {
        name: t("sprinklerInstallations.rows.withdraw", {
          installation: "PA-05",
          document: "BPC-SPK-001 A",
        }),
      })
      .click();
    await expect(page.getByTestId("row-PA-05-schedule")).toHaveCount(0);
    await expect(counts).toContainText(
      t("sprinklerInstallations.counts.rows", { rows: 7, noteRows: 4, scheduleRows: 3 }),
    );
    await expect(counts).toContainText(
      t("sprinklerInstallations.counts.installations", {
        inBoth: 3,
        inNoteNotInSchedule: 1,
        inScheduleNotInNote: 0,
      }),
    );
  });
}
