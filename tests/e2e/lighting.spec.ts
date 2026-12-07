import { expect, type Page, test } from "@playwright/test";
import { type Locale, translate } from "../../src/i18n";
import { enterLightingZones, lightingProject, readLightingDrawing } from "../db/lighting-setup";
import { LIGHTING_NOTE } from "../fixtures/lighting";
import { expandMenu } from "./menu";
import { passSecondFactor } from "./second-factor";

// R54: on the emergency lighting screen, the statement that the tool replaces neither the initial
// verification by an inspection body nor any certificate before energising; a person enters a
// room of the fabricated note, and each planted missing or extra unit is listed with its source,
// counted, and compared with the drawings only once switched on for the view.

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
  test(`emergency lighting units are reconciled, possible gaps only (${locale})`, async ({
    page,
  }) => {
    test.setTimeout(240_000);
    const t = (key: Parameters<typeof translate>[1], values?: Record<string, string | number>) =>
      translate(locale, key, values);
    const project = await lightingProject();
    // The route entered beforehand; the person enters the hall on the screen.
    await enterLightingZones(project.owner.db, project.docs.note, ["C-2"]);

    await signIn(page, locale, project.owner);
    const statement = async () => {
      const bar = page.getByTestId("electrical-statement");
      await expect(bar).toContainText(t("checks.electricalLine"));
      await expect(bar.getByText(t("checks.electricalStatement"))).toBeHidden();
      await bar.getByText(t("checks.fireSafetyMore")).click();
      await expect(bar.getByText(t("checks.electricalStatement"))).toBeVisible();
    };
    // The checks screen of a project with an electrical power package says it too.
    await page.goto(`/projects/${project.projectId}/checks`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("checks.title"));
    await statement();

    await page.goto(`/projects/${project.projectId}`);
    await expandMenu(page, { name: t("lighting.open") });
    await page.getByRole("link", { name: t("lighting.open") }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("lighting.title"));
    await statement();
    await expect(page.getByTestId("lighting-indicative")).toHaveText(t("lighting.indicative"));
    await expect(page.getByTestId("lighting-drawings-off")).toHaveText(t("lighting.drawingsOff"));

    const form = page.getByRole("form", { name: t("lighting.form.title") });
    await form.getByLabel(t("lighting.form.zone")).fill("H-1");
    await form.getByLabel(t("lighting.form.units")).fill("baes-01, BAES-02, BAES-03");
    const fragment = form.getByLabel(t("lighting.form.fragment"));
    const option = fragment.locator("option").filter({ hasText: "Hall H-1 : blocs" });
    await fragment.selectOption((await option.first().getAttribute("value")) ?? "");
    await form.getByLabel(t("lighting.form.passage")).fill("Hall H-1 : blocs");
    await form.getByRole("button", { name: t("lighting.form.save") }).click();
    await expect(page.getByTestId("zone-H-1")).toContainText("BAES-01, BAES-02, BAES-03");

    const counts = page.getByTestId("lighting-counts");
    await expect(counts).toContainText(
      t("lighting.counts.items", { zones: 2, items: 6, notSought: 1 }),
    );
    await expect(counts).toContainText(
      t("lighting.counts.schedules", { sought: 5, missing: 1, extra: 1, found: 4 }),
    );
    const unit = t("lighting.kinds.unit");
    await expect(
      page.getByTestId("lighting-schedules-missing").getByTestId("item-BAES-02"),
    ).toContainText(t("lighting.item", { zone: "H-1", kind: unit, tag: "BAES-02" }));
    await expect(
      page.getByTestId("lighting-schedules-missing").getByTestId("item-BAES-02"),
    ).toContainText("Hall H-1 : blocs");
    await expect(
      page.getByTestId("lighting-schedules-extra").getByTestId("item-BAES-21"),
    ).toContainText(`${unit} BAES-21`);
    await expect(page.getByTestId("lighting-not-sought").getByTestId("item-BAAS-4")).toBeVisible();

    // A possible gap is reported where it is listed.
    const gap = page.getByTestId("lighting-schedules-missing").getByTestId("item-BAES-02");
    await gap.getByRole("button", { name: t("feedback.button") }).click();
    await gap.getByLabel(t("feedback.categories.wrong")).check();
    await gap.getByRole("button", { name: t("feedback.send") }).click();
    await expect(gap.getByText(t("feedback.sent"))).toBeVisible();
    const reports = await project.owner.db
      .from("feedback")
      .select("subject_kind, subject_key")
      .eq("project_id", project.projectId);
    expect(reports.data).toEqual([
      { subject_kind: "lighting_reconciliation_item", subject_key: "lighting_reconciliation" },
    ]);

    // Tags read on the drawings: compared only once switched on for the view.
    await readLightingDrawing(project.owner.db, project);
    await page.reload();
    await expect(page.getByTestId("lighting-drawings-missing")).toHaveCount(0);
    await page.getByTestId("lighting-drawings-switch").click();
    await expect(page).toHaveURL(/drawings=on/);
    await expect(counts).toContainText(
      t("lighting.counts.drawings", { sought: 5, missing: 1, extra: 1, found: 4 }),
    );
    for (const i of LIGHTING_NOTE.expected.drawings.missing)
      await expect(
        page.getByTestId("lighting-drawings-missing").getByTestId(`item-${i.tag}`),
      ).toBeVisible();

    // Withdrawn, the hall and its units leave the counts.
    await page.getByRole("button", { name: t("lighting.zones.withdraw", { zone: "H-1" }) }).click();
    await expect(page.getByTestId("zone-H-1")).toHaveCount(0);
    await expect(counts).toContainText(
      t("lighting.counts.items", { zones: 1, items: 3, notSought: 1 }),
    );
  });
}
