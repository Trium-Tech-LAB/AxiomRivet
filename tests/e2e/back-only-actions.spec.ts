import { randomUUID } from "node:crypto";
import { expect, type Page, test } from "@playwright/test";
import { en } from "../../src/i18n/en";
import { fr } from "../../src/i18n/fr";
import { addExternal, piece } from "../db/access-setup";
import { newUser, ownerSql } from "../db/helpers";
import { expandMenu } from "./menu";
import { passSecondFactor } from "./second-factor";

// Actions the independent audit of 1.2 found in the database with no screen (2026-12-06): remove
// a role, rename a work package and a party, share one piece with a design office, and record a
// validator's decision on a rule. In French, as the audit ran them.

type Account = Awaited<ReturnType<typeof newUser>>;
const c = fr;

async function signIn(page: Page, who: Account) {
  await page.context().clearCookies();
  await page.goto("/login");
  await expect(page.getByLabel(en.language.label)).toBeEnabled();
  await page.getByLabel(en.language.label).selectOption("fr");
  await expect(page.getByLabel(c.language.label)).toBeEnabled();
  await page.getByLabel(c.auth.email).fill(who.email);
  await page.getByLabel(c.auth.password).fill(who.password);
  await page.getByRole("button", { name: c.auth.signIn, exact: true }).click();
  await passSecondFactor(page, "fr", who.secret);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(c.projects.title);
}

/** A click before hydration would be lost: the language select is enabled once hydrated. */
const hydrated = (page: Page) => expect(page.getByLabel(c.language.label).first()).toBeEnabled();

const must = <T>(r: { data: T; error: { message: string } | null }): NonNullable<T> => {
  if (r.error || r.data === null || r.data === undefined)
    throw new Error(r.error?.message ?? "no data");
  return r.data as NonNullable<T>;
};

const fill = (text: string, vars: Record<string, string>) =>
  text.replace(/\{(\w+)\}/g, (_, k: string) => vars[k] ?? "");

test("roles, names, shared pieces and validations have their screens", async ({ page }) => {
  test.setTimeout(240_000);
  const [owner, colleague, office] = await Promise.all([newUser(), newUser(), newUser()]);
  const name = `E2E ${randomUUID().slice(0, 8)}`;
  const projectId = must(await owner.db.from("project").insert({ name }).select("id").single()).id;
  must(
    await owner.db.rpc("grant_role", {
      p_project_id: projectId,
      p_email: colleague.email,
      p_role: "checker",
    }),
  );
  const cvc = must(
    await owner.db.rpc("create_work_package", {
      p_project_id: projectId,
      p_code: "CVC",
      p_name: "Lot CVC",
      p_trade: "hvac",
    }),
  );
  const party = must(
    await owner.db.rpc("create_party", { p_project_id: projectId, p_name: "BE Exemple" }),
  );
  await addExternal(owner.db, party, office.email, [cvc]);
  // A technical note in no work package: the office reads it only once shared.
  const note = await piece(owner.db, projectId, "technical_note", [], "Note technique commune");
  const noteName = must(
    await owner.db.from("document").select("file_name").eq("id", note).single(),
  ).file_name;
  expect(must(await office.db.from("document").select("id").eq("id", note))).toEqual([]);
  // The operator grants the validator role, as docs/DEPLOY.md says (fire safety not included).
  ownerSql(`insert into public.validator_grant (user_id, action, display_name, granted_by_name)
    values ('${owner.userId}', 'grant', 'Validateur E2E', 'Operator E2E')`);

  page.on("dialog", (dialog) => void dialog.accept());
  await signIn(page, owner);
  await page.goto(`/projects/${projectId}/settings`);
  await hydrated(page);

  // 1. Remove a role: the colleague is no longer a checker.
  const checker = page
    .getByTestId("member-role")
    .filter({ hasText: colleague.email })
    .filter({ hasText: c.workflow.roles.checker });
  await expect(checker).toHaveCount(1);
  await checker.getByRole("button", { name: c.workflow.revoke }).click();
  await expect(checker).toHaveCount(0);

  // 2. Rename a work package: its code stays.
  await expandMenu(page, { name: c.contract.open, exact: true });
  await page.getByRole("link", { name: c.contract.open, exact: true }).first().click();
  await page
    .getByRole("button", { name: fill(c.contract.renameWorkPackage, { code: "CVC" }) })
    .click();
  await page
    .getByRole("textbox", { name: fill(c.contract.renameWorkPackage, { code: "CVC" }) })
    .fill("Chauffage, ventilation");
  await page.getByRole("button", { name: c.contract.save, exact: true }).first().click();
  await expect(
    page.getByRole("cell", { name: "Chauffage, ventilation", exact: true }),
  ).toBeVisible();

  // 3. Rename the party, then share the note with it: its account now reads the note.
  await page.goto(`/projects/${projectId}/parties`);
  await hydrated(page);
  const card = page.getByRole("region", { name: "BE Exemple" });
  await card.getByRole("button", { name: c.parties.rename }).click();
  await card.getByLabel(c.parties.partyName).fill("BE Fictif");
  await card.getByRole("button", { name: c.parties.save, exact: true }).first().click();
  const renamed = page.getByRole("region", { name: "BE Fictif" });
  await expect(renamed).toBeVisible();
  const shares = renamed.getByTestId("shared-pieces");
  await expect(shares).toContainText(c.parties.shares.none);
  await shares.getByLabel(c.parties.shares.piece).selectOption({ label: noteName });
  await shares.getByRole("button", { name: c.parties.shares.share }).click();
  await expect(shares.getByTestId("shared-piece")).toHaveText(new RegExp(noteName));
  expect(must(await office.db.from("document").select("id").eq("id", note))).toEqual([
    { id: note },
  ]);

  // 4. Validations: read by everyone, decided by a validator; validated needs a scope and a
  // basis (the database refuses), fire safety needs a validator granted fire safety. The decision
  // recorded leaves the rule not validated, so other runs on this database are unchanged.
  await page.goto("/settings/validations");
  await hydrated(page);
  await expect(page.getByTestId("validator-role")).toHaveText(c.validations.you);
  await expect(
    page.getByTestId("subject-smoke_threshold-2").getByRole("button", {
      name: c.validations.decide,
    }),
  ).toHaveCount(0);
  const rule = page.getByTestId("subject-threshold-2");
  await rule.getByRole("button", { name: c.validations.decide }).click();
  await rule.getByRole("button", { name: c.validations.save }).click();
  await expect(rule.getByRole("alert")).toHaveText(c.validations.errors.scopeAndBasis);
  await rule.getByLabel(c.validations.statuses.not_validated).check();
  await rule.getByLabel(c.validations.scope).fill("Relecture partielle, essai");
  await rule.getByLabel(c.validations.basis).fill("Aucun retour relu");
  await rule.getByRole("button", { name: c.validations.save }).click();
  await expect(rule.getByTestId("validation-status")).toHaveText(
    c.validations.statuses.not_validated,
  );
  await expect(rule).toContainText("Validateur E2E");
});
