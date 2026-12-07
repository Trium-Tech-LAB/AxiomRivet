import { expect, type Page, test } from "@playwright/test";
import { type Locale, translate } from "../../src/i18n";
import { enterZones, readZoneDrawing, smokeProject } from "../db/smoke-setup";
import { SMOKE_NOTE } from "../fixtures/smoke";
import { expandMenu } from "./menu";
import { passSecondFactor } from "./second-factor";

// R27: on the screens of the smoke control package, the one-line fire safety statement with the
// full statement one action away; a person enters a zone of the fabricated note, and each planted
// missing or extra fan and device is listed with its source, counted, and compared with the
// drawings only once a person switches them on for the view and the tag reading has read tags.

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
  test(`smoke zones are reconciled, possible gaps only (${locale})`, async ({ page }) => {
    test.setTimeout(240_000);
    const t = (key: Parameters<typeof translate>[1], values?: Record<string, string | number>) =>
      translate(locale, key, values);
    const project = await smokeProject();
    // Two zones entered beforehand; the person enters ZD-1 on the screen.
    await enterZones(project.owner.db, project.docs.note, ["ZD-2", "ES-1"]);

    await signIn(page, locale, project.owner);
    const statement = async () => {
      const bar = page.getByTestId("fire-safety");
      await expect(bar).toContainText(t("checks.fireSafetyLine"));
      await expect(bar.getByText(t("validation.fireSafety"))).toBeHidden();
      await bar.getByText(t("checks.fireSafetyMore")).click();
      await expect(bar.getByText(t("validation.fireSafety"))).toBeVisible();
    };
    // The notes screen of the package.
    await page.goto(`/projects/${project.projectId}/notes`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("notes.title"));
    await statement();

    await page.goto(`/projects/${project.projectId}`);
    await expandMenu(page, { name: t("smoke.open") });
    await page.getByRole("link", { name: t("smoke.open") }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("smoke.title"));
    await statement();
    await expect(page.getByTestId("smoke-indicative")).toHaveText(t("smoke.indicative"));
    await expect(page.getByTestId("smoke-drawings-off")).toHaveText(t("smoke.drawingsOff"));

    const form = page.getByRole("form", { name: t("smoke.form.title") });
    await form.getByLabel(t("smoke.form.zone")).fill("ZD-1");
    await form.getByLabel(t("smoke.form.fans")).fill("VED-11");
    await form.getByLabel(t("smoke.form.devices")).fill("vdf-11, VDF-12, OAA-11");
    const fragment = form.getByLabel(t("smoke.form.fragment"));
    const option = fragment.locator("option").filter({ hasText: "Zone ZD-1 : ventilateur" });
    await fragment.selectOption((await option.first().getAttribute("value")) ?? "");
    await form.getByLabel(t("smoke.form.passage")).fill("Zone ZD-1 : ventilateur");
    await form.getByRole("button", { name: t("smoke.form.save") }).click();
    await expect(page.getByTestId("zone-ZD-1")).toContainText("VDF-11, VDF-12, OAA-11");

    const counts = page.getByTestId("smoke-counts");
    await expect(counts).toContainText(
      t("smoke.counts.items", { zones: 3, items: 10, notSought: 1 }),
    );
    await expect(counts).toContainText(
      t("smoke.counts.schedules", { sought: 9, missing: 3, extra: 2, found: 6 }),
    );
    const e = SMOKE_NOTE.expected;
    const kind = (k: "fan" | "device") => t(`smoke.kinds.${k}`);
    for (const i of e.schedules.missing)
      await expect(
        page.getByTestId("smoke-schedules-missing").getByTestId(`item-${i.tag}`),
      ).toContainText(t("smoke.item", { zone: i.zone, kind: kind(i.kind), tag: i.tag }));
    // A missing item shows the note's passage it was entered from.
    await expect(
      page.getByTestId("smoke-schedules-missing").getByTestId("item-VDF-12"),
    ).toContainText("Zone ZD-1 : ventilateur");
    for (const i of e.schedules.extra)
      await expect(
        page.getByTestId("smoke-schedules-extra").getByTestId(`item-${i.tag}`),
      ).toContainText(`${kind(i.kinds[0])} ${i.tag}`);
    await expect(page.getByTestId("smoke-not-sought").getByTestId("item-DAS-7")).toBeVisible();
    await expect(page.getByTestId("smoke-drawings-missing")).toHaveCount(0);

    // A possible gap is reported where it is listed; the database keeps what was named.
    const gap = page.getByTestId("smoke-schedules-missing").getByTestId("item-VDF-12");
    await gap.getByRole("button", { name: t("feedback.button") }).click();
    await gap.getByLabel(t("feedback.categories.wrong")).check();
    await gap.getByRole("button", { name: t("feedback.send") }).click();
    await expect(gap.getByText(t("feedback.sent"))).toBeVisible();
    const reports = await project.owner.db
      .from("feedback")
      .select("subject_kind, subject_key, category, detail")
      .eq("project_id", project.projectId);
    expect(reports.data).toEqual([
      {
        subject_kind: "smoke_reconciliation_item",
        subject_key: "smoke_reconciliation",
        category: "wrong",
        detail: expect.objectContaining({ list: "schedules_missing", tag: "VDF-12" }),
      },
    ]);
    // Each list of possible gaps takes a report on what it missed; an item found is never listed.
    await expect(
      page.getByTestId("smoke-schedules-missing-feedback").getByRole("button"),
    ).toHaveText(t("feedback.button"));

    // Tags read on the drawings: the source stays off until a person switches it on for the view.
    await readZoneDrawing(project.owner.db, project, SMOKE_NOTE.drawingTags);
    await page.reload();
    await expect(page.getByTestId("smoke-drawings-off")).toHaveText(t("smoke.drawingsOff"));
    await expect(page.getByTestId("smoke-drawings-missing")).toHaveCount(0);
    await expect(page.getByTestId("smoke-drawings-extra")).toHaveCount(0);
    await expect(counts).not.toContainText(
      t("smoke.counts.drawings", { sought: 9, missing: 2, extra: 2, found: 7 }),
    );
    const toggle = page.getByTestId("smoke-drawings-switch");
    await expect(toggle).toHaveText(t("smoke.drawingsOn"));
    await toggle.click();
    await expect(page).toHaveURL(/drawings=on/);
    await expect(page.getByTestId("smoke-drawings-gate")).toHaveText(t("smoke.drawingsGate"));
    await expect(page.getByTestId("smoke-drawings-not-read")).toBeVisible();
    await expect(counts).toContainText(
      t("smoke.counts.drawings", { sought: 9, missing: 2, extra: 2, found: 7 }),
    );
    for (const i of e.drawings.missing)
      await expect(
        page.getByTestId("smoke-drawings-missing").getByTestId(`item-${i.tag}`),
      ).toBeVisible();
    for (const i of e.drawings.extra)
      await expect(
        page.getByTestId("smoke-drawings-extra").getByTestId(`item-${i.tag}`),
      ).toContainText(t("smoke.page", { page: 1 }));

    // Withdrawn, the zone and its items leave the counts.
    await page.getByRole("button", { name: t("smoke.zones.withdraw", { zone: "ZD-1" }) }).click();
    await expect(page.getByTestId("zone-ZD-1")).toHaveCount(0);
    await expect(counts).toContainText(
      t("smoke.counts.items", { zones: 2, items: 6, notSought: 1 }),
    );

    // Switched off again (nothing stored), no drawing item is listed.
    await expect(toggle).toHaveText(t("smoke.drawingsBack"));
    await toggle.click();
    await expect(page.getByTestId("smoke-drawings-off")).toHaveText(t("smoke.drawingsOff"));
    await expect(page.getByTestId("smoke-drawings-missing")).toHaveCount(0);
    await page.goto(`/projects/${project.projectId}/smoke`);
    await expect(page.getByTestId("smoke-drawings-off")).toBeVisible();
  });
}
