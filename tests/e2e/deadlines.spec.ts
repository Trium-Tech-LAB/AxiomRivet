import { expect, type Page, test } from "@playwright/test";
import type { Locale } from "../../src/i18n";
import { en, type Messages } from "../../src/i18n/en";
import { fr } from "../../src/i18n/fr";
import { newUser } from "../db/helpers";
import { must, newEntry } from "../db/register-setup";
import { passSecondFactor } from "./second-factor";

// R46: my deadlines across my projects, each line naming its project and opening its item, in
// both languages. Fabricated codes only.

test.skip(process.env.E2E_BASE_URL !== undefined, "seeds accounts and reads the local database");

type User = Awaited<ReturnType<typeof newUser>>;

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
  test(`my deadlines name their project and open their item (${locale})`, async ({ page }) => {
    test.setTimeout(120_000);
    const me = await newUser();
    const project = async (name: string, code: string) => {
      const id = (await must(me.db.from("project").insert({ name }).select("id").single())).id;
      await newEntry(me.db, id, code, { planned_on: "2026-01-05" });
      return id;
    };
    await project("Deadlines one", "01-NDC-LATE");
    const two = await project("Deadlines two", "02-NDC-LATE");
    await signIn(page, locale, c, me);

    await page.goto("/deadlines");
    await expect(page.getByLabel(c.language.label)).toBeEnabled();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(c.deadlines.title);
    const late = page.getByTestId("deadlines-documents_late").getByTestId("deadline");
    await expect(late).toHaveCount(2);
    const line = late.filter({ hasText: "02-NDC-LATE" });
    await expect(line).toContainText("Deadlines two");
    await line.getByRole("link").click();
    await expect(page).toHaveURL(new RegExp(`/projects/${two}/register\\?entry=`));
  });
}
