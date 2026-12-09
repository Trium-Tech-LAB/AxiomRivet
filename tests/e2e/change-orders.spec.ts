import { fileURLToPath } from "node:url";
import { expect, type Page, test } from "@playwright/test";
import { type Locale, translate } from "../../src/i18n";
import { en, type Messages } from "../../src/i18n/en";
import { fr } from "../../src/i18n/fr";
import { runCheck } from "../../src/lib/checks/run.server";
import { ductCheck, projectWithAirVelocity } from "../db/checks-setup";
import { newUser, serviceClient } from "../db/helpers";
import { CHANGE_ORDER_DOCX } from "../fixtures/baseline";
import { expandMenu } from "./menu";
import { passSecondFactor } from "./second-factor";

// R35 (step 45 of docs/PLAN-v3.md): a change order imported, submitted and accepted with an
// effective date in the past, the decisions it makes retroactive listed, a requirement amended
// from its passage, the check that used the earlier value turned to revalidate, and the contract
// read at a date X as recorded at a time T. The project, its validated requirement and its
// satisfied check are seeded from the owner's account; everything after is done in the browser.

test.skip(process.env.E2E_BASE_URL !== undefined, "seeds accounts and reads the local database");

const fixture = (name: string) =>
  fileURLToPath(new URL(`../fixtures/files/${name}`, import.meta.url));

const day = (offset: number) => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
};

type User = Awaited<ReturnType<typeof newUser>>;

/** Loads a page and waits for hydration, so that no input is lost. */
async function go(page: Page, path: string) {
  await page.goto(path);
  await expect(
    // The interface language select comes first, before any piece's text language.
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
  test(`change order amends the contract from its effective date (${locale})`, async ({ page }) => {
    test.setTimeout(180_000);
    const t = (key: Parameters<typeof translate>[1], values?: Record<string, string | number>) =>
      translate(locale, key, values);
    const owner = await newUser();
    const s = await projectWithAirVelocity(owner.db);
    const { checkId } = await ductCheck(owner.db, s.projectId, s.requirementId);
    await runCheck(owner.db, serviceClient(), owner.userId, checkId);
    const project = `/projects/${s.projectId}`;

    await signIn(page, locale, c, owner);
    await go(page, project);
    await expandMenu(page, { name: c.changeOrders.open });
    await page.getByRole("link", { name: c.changeOrders.open }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(c.changeOrders.title);
    await expect(page.getByText(c.changeOrders.none)).toBeVisible();
    await expect(page.getByLabel(c.language.label)).toBeEnabled();

    // 1. Import the change order with its number.
    const importForm = page.getByRole("form", { name: c.changeOrders.importTitle });
    await importForm.getByLabel(c.changeOrders.file).setInputFiles(fixture(CHANGE_ORDER_DOCX.file));
    await importForm.getByLabel(c.changeOrders.number).fill(CHANGE_ORDER_DOCX.number);
    await importForm.getByRole("button", { name: c.changeOrders.importSubmit }).click();
    await expect(
      page.getByRole("status").filter({ hasText: c.changeOrders.imported }),
    ).toBeVisible();
    const title = t("changeOrders.numbered", { number: CHANGE_ORDER_DOCX.number });
    const card = page.getByRole("article", { name: title });
    await expect(card).toBeVisible();
    await expect(card.getByText(c.changeOrders.noStatus)).toBeVisible();

    // 2. Submitted, then accepted from ten days ago. Only the allowed next statuses are offered.
    const record = async (status: "submitted" | "accepted", effectiveOn?: string) => {
      const form = card.getByRole("form", {
        name: t("changeOrders.recordTitle", { number: CHANGE_ORDER_DOCX.number }),
      });
      await form.getByLabel(c.changeOrders.newStatus).selectOption(status);
      if (effectiveOn) await form.getByLabel(c.changeOrders.effectiveOn).fill(effectiveOn);
      await form.getByLabel(c.changeOrders.reason).fill(`Recorded ${status}`);
      await form.getByRole("button", { name: c.changeOrders.recordSubmit }).click();
      await expect(card.getByRole("cell", { name: `Recorded ${status}` })).toBeVisible();
    };
    await expect(
      card.getByLabel(c.changeOrders.newStatus).locator("option", {
        hasText: c.changeOrders.statuses.accepted,
      }),
    ).toHaveCount(0);
    await record("submitted");
    const beforeAcceptance = new Date().toISOString();
    await page.waitForTimeout(1100);
    await record("accepted", day(-10));
    await expect(card.getByText(c.changeOrders.statuses.accepted).first()).toBeVisible();

    // 3. Retroactive: the requirement decision and the check result were recorded after its
    // effective date and before it was known.
    const retroactive = card.getByTestId("retroactive");
    await expect(retroactive).toContainText(c.changeOrders.retroactiveKinds.check_result);
    await expect(retroactive).toContainText(c.changeOrders.retroactiveKinds.requirement_version);

    // 4. Amend the validated requirement from the change order's passage.
    const amend = card.getByRole("form", {
      name: t("changeOrders.amendTitle", { number: CHANGE_ORDER_DOCX.number }),
    });
    const requirement = amend.getByLabel(c.changeOrders.requirement);
    await requirement.selectOption({ index: 1 });
    const fragment = amend.getByLabel(c.changeOrders.fragment);
    const option = fragment.locator("option").filter({ hasText: "2.1" });
    await fragment.selectOption((await option.first().getAttribute("value")) ?? "");
    // A passage that is not in the chosen passage is refused.
    await amend.getByLabel(c.changeOrders.passage).fill("ne dépasse pas 2 m/s");
    await amend.getByLabel(new RegExp(`^${c.changeOrders.threshold}`)).fill("2,5");
    await amend.getByRole("button", { name: c.changeOrders.amendSubmit }).click();
    await expect(
      page.getByRole("status").filter({ hasText: c.changeOrders.errors.passageNotInFragment }),
    ).toBeVisible();
    await amend.getByLabel(c.changeOrders.passage).fill(CHANGE_ORDER_DOCX.passage);
    await amend.getByRole("button", { name: c.changeOrders.amendSubmit }).click();
    await expect(
      page.getByRole("status").filter({ hasText: c.changeOrders.amended }),
    ).toBeVisible();

    // 5. The check that used 3 m/s is to revalidate, its reason naming the change order.
    await go(page, `${project}/checks`);
    const badge = page.getByTestId("check-revalidate");
    await expect(badge).toBeVisible();
    await expect(badge).toContainText(CHANGE_ORDER_DOCX.number);

    // 6. The requirement says which change order amended it.
    await go(page, `${project}/requirements`);
    await page
      .getByRole("navigation", { name: c.requirements.list })
      .getByRole("button")
      .filter({ hasText: c.requirements.status.validated })
      .first()
      .click();
    await expect(page.getByTestId("requirement-change-order")).toContainText(
      t("requirements.amendedBy", { number: CHANGE_ORDER_DOCX.number }),
    );

    // 7. The contract read at X, as recorded at T: in force from its effective date, and not
    // as recorded before its acceptance.
    const inForce = async (search: string) => {
      await go(page, `${project}/contract?${search}`);
      const row = page.getByRole("row").filter({ hasText: CHANGE_ORDER_DOCX.file });
      await expect(row.getByRole("cell").nth(1)).toHaveText(title);
      // Columns: file, kind, reference, language, effective date, in force.
      return (await row.getByRole("cell").nth(5).textContent())?.trim();
    };
    expect(await inForce(`on=${day(0)}`)).toBe(c.contract.yes);
    expect(await inForce(`on=${day(-11)}`)).toBe(c.contract.no);
    expect(await inForce(`on=${day(0)}&at=${encodeURIComponent(beforeAcceptance)}`)).toBe(
      c.contract.no,
    );
    await expect(page.getByRole("status").filter({ hasText: "UTC" })).toBeVisible();

    // 8. The change order withdraws the requirement; withdrawn, it is still offered, marked,
    // and validating a version from a change order brings it back (it is not withdrawn twice).
    await go(page, `${project}/change-orders`);
    const cite = async () => {
      await requirement.selectOption({ index: 1 });
      await fragment.selectOption((await option.first().getAttribute("value")) ?? "");
      await amend.getByLabel(c.changeOrders.passage).fill(CHANGE_ORDER_DOCX.passage);
    };
    await cite();
    await amend.getByLabel(c.changeOrders.effects.withdraw).check();
    await amend.getByRole("button", { name: c.changeOrders.withdrawSubmit }).click();
    await expect(
      page.getByRole("status").filter({ hasText: c.changeOrders.withdrawn }),
    ).toBeVisible();
    await expect(requirement.locator("option").nth(1)).toContainText(c.changeOrders.withdrawnMark);
    await cite();
    await expect(amend.getByTestId("amend-brings-back")).toBeVisible();
    await expect(amend.getByLabel(c.changeOrders.effects.withdraw)).toHaveCount(0);
    await amend.getByLabel(new RegExp(`^${c.changeOrders.threshold}`)).fill("2,5");
    await amend.getByRole("button", { name: c.changeOrders.amendSubmit }).click();
    await expect(
      page.getByRole("status").filter({ hasText: c.changeOrders.amended }),
    ).toBeVisible();
    await expect(requirement.locator("option").nth(1)).not.toContainText(
      c.changeOrders.withdrawnMark,
    );
  });
}
