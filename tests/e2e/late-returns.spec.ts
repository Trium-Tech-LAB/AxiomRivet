import { expect, type Page, test } from "@playwright/test";
import { type Locale, translate, translatePlural } from "../../src/i18n";
import { ownerSql } from "../db/helpers";
import { event, must, newEntry, registerTeam, TODAY } from "../db/register-setup";
import { passSecondFactor } from "./second-factor";

// R95: the project manager's late review returns on their screen, in English and French: an
// index deposited 20 days ago in a project with a 14-day review duration is listed six days
// over, with the duration's source; the steering view counts it; the list is exported.

test.skip(process.env.E2E_BASE_URL !== undefined, "seeds a past deposit in the local database");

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

const daysAgo = (n: number) => {
  const d = new Date(`${TODAY}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
};

for (const locale of ["en", "fr"] as const) {
  test(`the project manager's late review returns are counted in days and exported (${locale})`, async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const t = (key: Parameters<typeof translate>[1], values?: Record<string, string | number>) =>
      translate(locale, key, values);

    const team = await registerTeam();
    const { owner, projectId } = team;
    await must(
      owner.db.rpc("set_project_duration", {
        p_project_id: projectId,
        p_duration: "client_review",
        p_days: 14,
      }),
    );
    const entryId = await newEntry(owner.db, projectId, "PLN-LR-01", { kind: "drawing" });
    for (const [db, kind, extra] of [
      [owner.db, "drafted", { index: "A" }],
      [team.checker.db, "verified", {}],
      [team.approver.db, "approved", {}],
    ] as const) {
      const { error } = await event(db, entryId, kind, extra);
      if (error) throw new Error(error.message);
    }
    // A deposit dated in the past, as the database's owner (the tool never dates it before its
    // approval).
    ownerSql(`set session_replication_role = replica;
      insert into public.register_index_event (project_id, entry_id, index_label, kind,
        occurred_on, author_id)
      values ('${projectId}', '${entryId}', 'A', 'deposited', '${daysAgo(20)}',
        '${owner.userId}');`);

    await signIn(page, locale, owner);
    await page.goto(`/projects/${projectId}/late-returns`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("lateReturns.title"));
    const line = page.getByTestId("late-return");
    await expect(line).toHaveCount(1);
    await expect(line.getByRole("link", { name: "PLN-LR-01 Note PLN-LR-01" })).toBeVisible();
    await expect(line.getByTestId("late-return-days")).toHaveText(
      translatePlural(locale, "lateReturns.daysOver", 6),
    );
    await expect(line).toContainText(t("lateReturns.sources.entered"));
    await expect(page.getByTestId("late-return-apart")).toHaveCount(0);

    // Exported for the chase, in the locale active now.
    await page.waitForLoadState("networkidle");
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: t("lateReturns.export.button") }).click();
    expect((await download).suggestedFilename()).toBe(`${t("lateReturns.export.fileName")}.xlsx`);

    // The steering view counts it and raises the alert.
    await page.goto(`/projects/${projectId}/steering`);
    await expect(page.getByTestId("figure-documents_review_overdue-all")).toHaveText("1");
    await expect(page.locator('[data-alert="review_overdue"]')).toHaveCount(1);
  });
}
