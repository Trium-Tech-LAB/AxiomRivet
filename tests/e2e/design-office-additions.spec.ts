import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, type Page, test } from "@playwright/test";
import { en } from "../../src/i18n/en";
import { fr } from "../../src/i18n/fr";
import { addExternal } from "../db/access-setup";
import { newUser } from "../db/helpers";
import { NOTE_PDF } from "../fixtures/calc-notes";
import { passSecondFactor } from "./second-factor";

// R143: a design office adds a document of its own with its first index; the server reads it on
// arrival and analyses it without a click, and the office sees the outcome, the form check and
// the analyses; we refuse it with a reason, and the office reads the refusal. In both languages.

type Account = Awaited<ReturnType<typeof newUser>>;

const fixture = (name: string) =>
  readFileSync(fileURLToPath(new URL(`../fixtures/files/${name}`, import.meta.url)));

const must = <T>(r: { data: T; error: { message: string } | null }): NonNullable<T> => {
  if (r.error || r.data === null || r.data === undefined)
    throw new Error(r.error?.message ?? "no data");
  return r.data as NonNullable<T>;
};

for (const [locale, c] of [
  ["fr", fr],
  ["en", en],
] as const) {
  async function signIn(page: Page, who: Account) {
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

  test(`${locale}: a design office adds a document, read on arrival, then refused by us`, async ({
    page,
  }) => {
    test.setTimeout(300_000);
    const [owner, office] = await Promise.all([newUser(), newUser()]);
    const name = `E2E ${randomUUID().slice(0, 8)}`;
    const projectId = must(
      await owner.db.from("project").insert({ name }).select("id").single(),
    ).id;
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

    // The office adds its note with index A.
    await signIn(page, office);
    await page.getByRole("link", { name }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(c.office.title);
    const form = page.getByRole("form", { name: c.office.add.open });
    await form.getByLabel(c.office.add.code).fill("NDC-BE-01");
    await form.getByLabel(c.office.add.title).fill("Note de calcul ventilation");
    await form.getByLabel(c.office.add.kind).selectOption("calculation_note");
    await form.getByLabel(c.office.file).setInputFiles({
      name: NOTE_PDF.file,
      mimeType: "application/pdf",
      buffer: fixture(NOTE_PDF.file),
    });
    await form.getByRole("button", { name: c.office.add.submit }).click();
    await expect(form.getByText(c.office.add.done)).toBeVisible({ timeout: 60_000 });

    // Read on arrival: the office sees the outcome and the form check, as an automatic analysis.
    const card = page.getByRole("article", { name: "Note de calcul ventilation" });
    await expect(card.getByTestId("office-added")).toHaveText(c.office.added.pending);
    await expect(card.getByTestId("office-reading-outcome")).toHaveAttribute(
      "data-outcome",
      "read",
    );
    await expect(card.getByTestId("office-reading")).toContainText(c.office.reading.label);
    await expect(card.getByTestId("form-check")).toBeVisible();
    // Analysed without a click: the checks of the note's tables ran within the deposit's
    // request; the model's inventory follows in the queue.
    const analyses = card.getByTestId("office-analyses");
    await expect(analyses).toContainText(c.office.reading.label);
    await expect(
      analyses.locator('[data-testid="office-analysis"][data-kind="note_tables"]'),
    ).toHaveAttribute("data-state", /^(done|not_applicable)$/);
    await expect(
      analyses.locator('[data-testid="office-analysis"][data-kind="note_inventory"]'),
    ).toHaveCount(1);

    // We refuse it, with a reason.
    await signIn(page, owner);
    await page.goto(`/projects/${projectId}/register`);
    await page.waitForLoadState("networkidle");
    const added = page.getByTestId("register-addition");
    await expect(added).toContainText("NDC-BE-01");
    await expect(added).toContainText(c.register.additions.pending);
    // Ours: the same runs, marked automatic on deposit.
    await expect(page.getByTestId("arrival-analyses")).toContainText(c.office.analyses.auto);
    await added.getByRole("button", { name: c.register.additions.refuse }).click();
    await added.getByLabel(c.register.additions.reason).fill("Hors commande");
    await added.getByRole("button", { name: c.register.additions.refuse }).click();
    await expect(added).toContainText(
      c.register.additions.refusedBadge.replace("{reason}", "Hors commande"),
    );

    // The office reads the refusal; the entry has left its work.
    await signIn(page, office);
    await page.goto(`/projects/${projectId}/office`);
    await page.waitForLoadState("networkidle");
    await expect(page.getByTestId("office-refused")).toContainText("Hors commande");
    await expect(page.getByRole("article", { name: "Note de calcul ventilation" })).toHaveCount(0);
  });
}
