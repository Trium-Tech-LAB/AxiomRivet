import { expect, test } from "@playwright/test";
import { translate } from "../../src/i18n";
import { findBannedWords } from "../../src/i18n/banned-words";
import { newUser } from "../db/helpers";
import { expandMenu } from "./menu";
import { seedComparison, signIn } from "./tender-seed";

// R89b: the sampled audit of the tender file's findings, on fabricated pieces. The account that
// owns the project draws a campaign, reviews the drawn findings and reads the counts; the page
// says that it measures no miss; a regulatory officer, who runs the project's own sampled audit
// and does not read the tender file, gets no such screen and no entry in the menu.

for (const locale of ["en", "fr"] as const) {
  test(`sampled audit of the tender file (${locale})`, async ({ page }) => {
    test.setTimeout(240_000);
    const t = (key: Parameters<typeof translate>[1], values?: Record<string, string | number>) =>
      translate(locale, key, values);
    const [owner, officer] = await Promise.all([newUser(), newUser()]);
    const projectId = await seedComparison(owner, "CVC89B");
    const granted = await owner.db.rpc("grant_role", {
      p_project_id: projectId,
      p_email: officer.email,
      p_role: "compliance_officer",
    });
    if (granted.error) throw new Error(granted.error.message);

    await signIn(page, owner, locale);
    await page.goto(`/projects/${projectId}/today`);
    await expandMenu(page, { name: t("tender.audit.open"), exact: true });
    await page.getByRole("link", { name: t("tender.audit.open"), exact: true }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("tender.audit.title"));
    await expect(page.getByTestId("tender-audit-no-misses")).toHaveText(t("tender.audit.noMisses"));
    await expect(page.getByText(t("sampledAudit.none"))).toBeVisible();
    await expect(page.getByLabel(t("language.label")).first()).toBeEnabled();

    // A campaign: the seven findings of the comparison, each once, none reviewed.
    await page.getByRole("button", { name: t("sampledAudit.draw"), exact: true }).click();
    const items = page.getByTestId("tender-audit-item");
    await expect(items).toHaveCount(7);
    await expect(page).toHaveURL(/audit=[0-9a-f-]{36}/);
    for (const verdict of await page.getByTestId("tender-audit-verdict").all())
      await expect(verdict).toHaveText(t("sampledAudit.notReviewed"));
    await expect(page.getByTestId("tender-audit-indicative").first()).toHaveText(
      t("validation.featureIndicative"),
    );
    const gaps = page.locator(
      '[data-testid="tender-audit-estimate"] tr[data-subject="tender_documents_as_priced"][data-stratum="finding"]',
    );
    await expect(gaps.locator("td").nth(2)).toHaveText("7");
    await expect(gaps.locator("td").nth(3)).toHaveText("7");
    await expect(gaps.getByTestId("tender-audit-rate")).toHaveText(
      t("sampledAudit.incomplete", { reviewed: 0, drawn: 7 }),
    );

    // One false alarm, six agreed: the rate comes once every drawn finding is reviewed.
    const judge = async (index: number, verdict: "agreed" | "wrong") => {
      await items
        .nth(index)
        .getByRole("button", { name: t(`sampledAudit.verdicts.${verdict}`), exact: true })
        .click();
      await expect(items.nth(index).getByTestId("tender-audit-verdict")).toHaveText(
        t(`sampledAudit.verdicts.${verdict}`),
      );
    };
    await judge(0, "wrong");
    await expect(gaps.getByTestId("tender-audit-rate")).toHaveText(
      t("sampledAudit.incomplete", { reviewed: 1, drawn: 7 }),
    );
    for (let index = 1; index < 7; index++) await judge(index, "agreed");
    await expect(page.getByTestId("tender-audit-progress")).toHaveText(
      t("sampledAudit.progress", { reviewed: 7, drawn: 7, agreed: 6, wrong: 1, missed: 0 }),
    );
    await expect(gaps.getByTestId("tender-audit-rate")).toContainText(
      t("sampledAudit.measures.false_alarm"),
    );
    await expect(gaps.getByTestId("tender-audit-rate")).toContainText("14");
    expect(findBannedWords((await page.locator("#content").textContent()) ?? "")).toEqual([]);

    // A second campaign starts where the first ended: nothing first appeared since.
    await page.getByRole("button", { name: t("sampledAudit.draw"), exact: true }).click();
    await expect(page.getByTestId("tender-audit-empty")).toHaveText(t("tender.audit.empty"));
    await expect(items).toHaveCount(0);

    // The regulatory officer runs the project's sampled audit and does not read the tender file:
    // no screen, no entry in the menu, and the project's own audit shows no finding of it.
    await signIn(page, officer, locale);
    await page.goto(`/projects/${projectId}/tender-audit`);
    await expect(page.getByText("Not Found")).toBeVisible();
    await expect(page.getByRole("heading", { name: t("tender.audit.title") })).toHaveCount(0);
    await expect(items).toHaveCount(0);
    await page.goto(`/projects/${projectId}/audit`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("sampledAudit.title"));
    await expect(page.getByText(t("sampledAudit.none"))).toBeVisible();
    await expandMenu(page, { name: t("contract.open"), exact: true });
    // No entry leads to the tender file's section, so none of its tabs can be reached.
    await expect(page.locator('a[data-section="tender"]')).toHaveCount(0);
    await expect(page.getByRole("link", { name: t("tender.audit.open"), exact: true })).toHaveCount(
      0,
    );
  });
}
