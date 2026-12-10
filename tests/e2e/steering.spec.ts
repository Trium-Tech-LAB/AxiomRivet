import { expect, type Page, test } from "@playwright/test";
import { type Locale, translatePlural } from "../../src/i18n";
import { findBannedWords } from "../../src/i18n/banned-words";
import { en, type Messages } from "../../src/i18n/en";
import { fr } from "../../src/i18n/fr";
import { newUser } from "../db/helpers";
import { must, newEntry } from "../db/register-setup";
import { passSecondFactor } from "./second-factor";

// R41: the steering view counts per work package, each figure opening its list, the alerts each
// opening its item, the windows set by a manager; no verdict word, no percentage, in both
// languages. Fabricated codes only.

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
  test(`steering: figures open their lists, alerts open their items (${locale})`, async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const owner = await newUser();
    const projectId = (
      await must(owner.db.from("project").insert({ name: "Steering" }).select("id").single())
    ).id;
    const create = (code: string) =>
      must(
        owner.db.rpc("create_work_package", {
          p_project_id: projectId,
          p_code: code,
          p_name: code,
          p_trade: "hvac",
        }),
      );
    const cvc = await create("07");
    const smoke = await create("08");
    await newEntry(owner.db, projectId, "07-NDC-LATE", {
      work_package_id: cvc,
      planned_on: "2026-01-05",
    });
    await newEntry(owner.db, projectId, "08-PLN-NEXT", {
      work_package_id: smoke,
      planned_on: "2099-01-05",
    });
    await newEntry(owner.db, projectId, "00-LST-COMMON");
    await signIn(page, locale, c, owner);

    await page.goto(`/projects/${projectId}/steering`);
    await expect(page.getByLabel(c.language.label)).toBeEnabled();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(c.steering.title);

    // Per package, the total, and the column of no package.
    await expect(page.getByTestId(`figure-documents_late-${cvc}`)).toHaveText("1");
    await expect(page.getByTestId(`figure-documents_late-${smoke}`)).toHaveText("0");
    await expect(page.getByTestId("figure-documents_late-all")).toHaveText("1");
    await expect(page.getByTestId("figure-documents_to_do-none")).toHaveText("1");
    await expect(page.getByTestId("figure-documents_to_do-all")).toHaveText("3");

    // A figure opens the list it counts.
    await page.getByTestId(`figure-documents_to_do-${smoke}`).click();
    const list = page.getByTestId("steering-list");
    await expect(list.getByRole("listitem")).toHaveCount(1);
    await expect(list).toContainText("08-PLN-NEXT");
    await page.getByTestId("figure-documents_to_do-all").click();
    await expect(list.getByRole("listitem")).toHaveCount(3);

    // R44: the alerts of every package side by side, each count opening its list.
    await expect(page.getByTestId(`alert-count-late_document-${cvc}`)).toHaveText("1");
    await expect(page.getByTestId(`alert-count-late_document-${smoke}`)).toHaveText("0");
    await expect(page.getByTestId("alert-count-late_document-all")).toHaveText("1");
    await page.getByTestId(`alert-count-late_document-${smoke}`).click();
    await expect(page).toHaveURL(/alert=late_document/);
    await expect(page.locator('[data-testid="alert"]')).toHaveCount(0);
    await page.getByTestId(`alert-count-late_document-${cvc}`).click();

    // The alert of the late document opens it in the register.
    const alert = page.locator('[data-testid="alert"][data-alert="late_document"]');
    await expect(alert).toHaveCount(1);
    await expect(alert).toContainText(c.steering.alerts.kinds.late_document);
    await alert.getByRole("link").click();
    await expect(page).toHaveURL(/\/register\?entry=/);

    // A manager sets the window of remarks due soon: it is kept. The line it labels counts
    // nothing in this project, so the table leaves it out (lines at zero are not shown).
    await page.goto(`/projects/${projectId}/steering`);
    await expect(page.getByLabel(c.language.label)).toBeEnabled();
    await page.getByLabel(c.steering.settings.dueSoonDays).fill("12");
    await page.getByRole("button", { name: c.steering.settings.save }).click();
    await page.reload();
    await expect(page.getByLabel(c.language.label)).toBeEnabled();
    await expect(page.getByLabel(c.steering.settings.dueSoonDays)).toHaveValue("12");
    await expect(
      page.getByRole("rowheader", { name: translatePlural(locale, "steering.dueSoon", 12) }),
    ).toHaveCount(0);

    // No verdict word and no percentage on the screen.
    const text = (await page.getByRole("main").textContent()) ?? "";
    expect(findBannedWords(text)).toEqual([]);
    expect(text).not.toContain("%");
  });
}
