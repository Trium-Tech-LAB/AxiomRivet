import { randomUUID } from "node:crypto";
import { expect, type Page, test } from "@playwright/test";
import { type Locale, translate } from "../../src/i18n";
import { findBannedWords } from "../../src/i18n/banned-words";
import { en, type Messages } from "../../src/i18n/en";
import { fr } from "../../src/i18n/fr";
import type { newUser } from "../db/helpers";
import { PLANTED, recurringProjects } from "../db/recurring-setup";
import { event } from "../db/register-setup";
import { expandMenu } from "./menu";
import { passSecondFactor } from "./second-factor";

// R37b: planted similar remarks of two projects proposed as one group, confirmed and named by a
// person, turned into a checklist item, and that item marked by the checker at verification.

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
  test(`recurring remarks: propose, confirm, checklist at verification (${locale})`, async ({
    page,
  }) => {
    test.setTimeout(240_000);
    const t = (key: Parameters<typeof translate>[1], values?: Record<string, string | number>) =>
      translate(locale, key, values);
    const p = await recurringProjects();
    const themeName = `Calorifuge ${locale}`;
    // Checklist items are the deployment's: a run's own text finds its own item.
    const itemText = `Calorifuge des gaines indiqué (${locale}, ${randomUUID().slice(0, 8)})`;

    await signIn(page, locale, c, p.owner);
    await expandMenu(page, { name: c.nav.recurring, exact: true });
    await page.getByRole("link", { name: c.nav.recurring, exact: true }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(c.recurring.title);
    const main = page.getByRole("main");
    // The suite runs in both search modes (CI runs it again with SEARCH_MODE=hybrid).
    await expect(
      main.getByText(
        process.env.SEARCH_MODE === "hybrid" ? c.recurring.vectors.used : c.recurring.vectors.off,
      ),
    ).toBeVisible();
    await expect(main.getByText(c.recurring.themes.none)).toBeVisible();

    // The planted pair is proposed as one group, the dissimilar remark is not.
    const proposal = page.getByTestId("proposal").filter({ hasText: PLANTED.first });
    await expect(proposal).toHaveCount(1);
    await expect(proposal).toContainText(PLANTED.second);
    await expect(proposal).toContainText(
      t("recurring.proposals.spans", { deliverables: 2, projects: 2 }),
    );
    await expect(page.getByTestId("proposal").filter({ hasText: PLANTED.other })).toHaveCount(0);

    // A person names and confirms it: only then is it counted.
    await proposal.getByLabel(c.recurring.proposals.name).fill(themeName);
    await proposal.getByRole("button", { name: c.recurring.proposals.confirm }).click();
    const theme = page.getByTestId("theme").filter({ hasText: themeName });
    await expect(theme).toContainText(
      t("recurring.themes.counts", { occurrences: 2, deliverables: 2, projects: 2 }),
    );
    await expect(page.getByTestId("proposal").filter({ hasText: PLANTED.first })).toHaveCount(0);

    // Turned into a checklist item.
    await theme.getByLabel(c.recurring.checklist.text).fill(itemText);
    await theme.getByRole("button", { name: c.recurring.themes.toChecklist }).click();
    await expect(page.getByTestId("checklist")).toContainText(itemText);

    // No verdict word in what the screen itself writes (remark texts are quoted, so left out).
    let own = (await main.textContent()) ?? "";
    for (const quoted of [...Object.values(PLANTED), themeName, itemText])
      own = own.split(quoted).join(" ");
    expect(findBannedWords(own)).toEqual([]);

    // At verification, the checker sees it and marks it; the mark is the checker's.
    const drafted = await event(p.owner.db, p.atVerification, "drafted", { index: "A" });
    if (drafted.error) throw new Error(drafted.error.message);
    await signIn(page, locale, c, p.checker);
    await go(page, `/projects/${p.p1}/register?entry=${p.atVerification}`);
    const checklist = page.getByTestId("entry-checklist");
    const line = checklist.getByRole("listitem").filter({ hasText: itemText });
    await expect(line.getByTestId("checklist-mark")).toHaveText(c.entryChecklist.marks.cleared);
    await line.getByRole("button", { name: c.entryChecklist.marks.handled, exact: true }).click();
    await expect(line.getByTestId("checklist-mark")).toHaveText(c.entryChecklist.marks.handled);
    await expect(line.getByTestId("checklist-marked-by")).toHaveText(
      t("entryChecklist.markedBy", { mark: c.entryChecklist.marks.handled, who: p.checker.email }),
    );
    const marks = await p.checker.db.from("checklist_tick").select("mark, decided_by");
    expect(marks.data).toContainEqual({ mark: "handled", decided_by: p.checker.userId });
  });
}
