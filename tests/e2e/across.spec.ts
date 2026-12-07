import { expect, type Page, test } from "@playwright/test";
import { type Locale, translate } from "../../src/i18n";
import { findBannedWords } from "../../src/i18n/banned-words";
import { en, type Messages } from "../../src/i18n/en";
import { fr } from "../../src/i18n/fr";
import { acrossProject, REMARKS } from "../db/across-setup";
import type { newUser } from "../db/helpers";
import { expandMenu } from "./menu";
import { passSecondFactor } from "./second-factor";

// R37a: remarks across indices. Fabricated indices A and B with planted remarks (seeded through
// the database); a person confirms the proposed remark, then a remark sent to the design office
// and raised again on index B shows once, with its design office.

test.skip(process.env.E2E_BASE_URL !== undefined, "seeds accounts and reads the local database");

type User = Awaited<ReturnType<typeof newUser>>;

async function go(page: Page, path: string) {
  await page.goto(path);
  await expect(
    page.getByLabel(en.language.label).or(page.getByLabel(fr.language.label)).first(),
  ).toBeEnabled();
}

async function signIn(page: Page, locale: Locale, c: Messages, who: User) {
  await page.context().clearCookies();
  await page.goto("/login");
  await expect(page.getByLabel(en.language.label)).toBeEnabled();
  await page.getByLabel(en.language.label).selectOption(locale);
  await expect(page.getByLabel(c.language.label)).toBeEnabled();
  await page.getByLabel(c.auth.email).fill(who.email);
  await page.getByLabel(c.auth.password).fill(who.password);
  await page.getByRole("button", { name: c.auth.signIn, exact: true }).click();
  await passSecondFactor(page, locale, who.secret);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(c.projects.title);
}

for (const [locale, c] of [
  ["en", en],
  ["fr", fr],
] as const) {
  test(`remarks across indices: propose, confirm, re-raised (${locale})`, async ({ page }) => {
    test.setTimeout(240_000);
    const t = (key: Parameters<typeof translate>[1], values?: Record<string, string | number>) =>
      translate(locale, key, values);
    const p = await acrossProject();
    await signIn(page, locale, c, p.owner);
    await go(page, `/projects/${p.projectId}`);
    await expandMenu(page, { name: c.across.open, exact: true });
    await page.getByRole("link", { name: c.across.open, exact: true }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(c.across.title);
    await expect(page.getByTestId("across-reliability")).toHaveText(c.across.reliability);
    const main = page.getByRole("main");
    await expect(main.getByText(t("across.counts.newOnUnchanged", { count: 0 }))).toBeVisible();

    // The remark on the unchanged page is proposed; the others are not, and are counted as such.
    const candidates = page.getByTestId("candidate");
    await expect(candidates).toHaveCount(1);
    const candidate = candidates.first();
    await expect(candidate).toContainText(REMARKS.b[0] as string);
    await expect(candidate).toContainText(t("across.novelty.location.page", { page: 1 }));
    await expect(candidate).toContainText(c.across.novelty.reliability.partial);
    await expect(candidate).toContainText(c.across.novelty.state.proposed);
    await expect(candidate.getByTestId("passage")).toContainText("La note traite du réseau");
    // The passage compared opens the source viewer (audit of 1.2).
    const viewer = page.getByRole("complementary", { name: t("source.title") });
    await candidate.getByRole("button", { name: t("source.open") }).click();
    await expect(viewer).toBeVisible({ timeout: 30_000 });
    await page.keyboard.press("Escape");
    await expect(viewer).toHaveCount(0);
    await expect(
      main.getByText(
        t("across.novelty.notProposed", {
          earlier: 1,
          otherDocument: 1,
          noLocation: 1,
          modified: 1,
          absent: 0,
          noText: 0,
        }),
      ),
    ).toBeVisible();
    await expect(main.getByText(c.across.novelty.notCompared.drawing)).toBeVisible();
    await expect(main.getByText(c.across.novelty.notCompared.firstIndex)).toHaveCount(1);
    await expect(main.getByText(c.across.reRaised.none)).toBeVisible();

    // A person confirms: then, and only then, it is counted.
    await candidate.getByRole("button", { name: c.across.novelty.confirm, exact: true }).click();
    await expect(candidate).toContainText(c.across.novelty.state.confirmed);
    await expect(main.getByText(t("across.counts.newOnUnchanged", { count: 1 }))).toBeVisible();

    // A person links the remark sent for rework to its occurrence on index B.
    const linked = await p.owner.db.from("thread_link").insert({
      project_id: p.projectId,
      from_comment_id: p.a.a1,
      to_comment_id: p.b.b4,
      decision: "confirmed",
    });
    if (linked.error) throw new Error(linked.error.message);
    await go(page, `/projects/${p.projectId}/across`);
    await expect(main.getByText(t("across.counts.reRaised", { count: 1 }))).toBeVisible();
    const rows = page.getByTestId("re-raised").locator("tbody tr");
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText(REMARKS.a[0] as string);
    await expect(rows.first()).toContainText("BE Exemple");
    await expect(page.getByTestId("re-raised-per-party")).toHaveText("BE Exemple: 1");

    // No verdict word in what the screen itself writes (remark texts are quoted, so left out).
    let own = (await main.textContent()) ?? "";
    for (const quoted of [...REMARKS.a, ...REMARKS.b]) own = own.split(quoted).join(" ");
    expect(findBannedWords(own)).toEqual([]);
  });
}
