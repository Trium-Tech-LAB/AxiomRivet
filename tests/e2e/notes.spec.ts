import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, type Page, test } from "@playwright/test";
import { type Locale, translate, translatePlural } from "../../src/i18n";
import { importExecutionFile } from "../../src/lib/execution/import.server";
import { projectWithAirVelocity } from "../db/checks-setup";
import { newUser } from "../db/helpers";
import { event, newEntry } from "../db/register-setup";
import { NOTE_PDF } from "../fixtures/calc-notes";
import { passSecondFactor } from "./second-factor";

// R19: the internal note's inventory is proposed, one item is validated and checked by a rule,
// and the note's counts follow; never a single verdict on the note.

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

const VELOCITY = "Vitesse maximale admise en gaine principale";

for (const locale of ["en", "fr"] as const) {
  test(`a note's inventory is proposed, decided and checked (${locale})`, async ({ page }) => {
    test.setTimeout(240_000);
    const t = (key: Parameters<typeof translate>[1], values?: Record<string, string | number>) =>
      translate(locale, key, values);

    const owner = await newUser();
    const { projectId } = await projectWithAirVelocity(owner.db);
    const entryId = await newEntry(owner.db, projectId, "NDC-E2E", { kind: "calculation_note" });
    const drafted = await event(owner.db, entryId, "drafted", { index: "A" });
    if (drafted.error) throw new Error(drafted.error.message);
    const bytes = new Uint8Array(
      readFileSync(fileURLToPath(new URL(`../fixtures/files/${NOTE_PDF.file}`, import.meta.url))),
    );
    const imported = await importExecutionFile(
      owner.db,
      projectId,
      { name: NOTE_PDF.file, type: "application/pdf", bytes },
      { entryId, index: "A" },
    );
    if (!imported.ok) throw new Error(imported.error);

    await signIn(page, locale, owner);
    await page.goto(`/projects/${projectId}/notes`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("notes.title"));
    await expect(page.getByText(t("notes.notProves"))).toBeVisible();
    const note = page.getByTestId("note");
    await expect(note.getByText(t("notes.noInventory"))).toBeVisible();

    await note.getByRole("button", { name: t("notes.propose") }).click();
    await expect(note.getByTestId("inventory-run")).toBeVisible();
    await expect(note.getByTestId("item-proposed").first()).toBeVisible();
    await expect(note.getByText(t("notes.pendingBlock"))).toBeVisible();
    // Audit lot 4 (J8): the passages with a number, and those the run examined.
    await expect(note.getByTestId("note-coverage")).toContainText(/\d+/);

    const item = note.getByRole("listitem", { name: VELOCITY });
    await item.getByRole("button", { name: t("notes.validate"), exact: true }).click();
    await expect(item.getByText(t("notes.states.validated"))).toBeVisible();

    await item.getByLabel(t("notes.rule")).selectOption("threshold");
    await item.getByLabel(t("notes.object")).fill("Gaine principale");
    await item.getByRole("button", { name: t("notes.createCheck") }).click();
    await expect(item.getByText(t("notes.states.awaiting_run"))).toBeVisible();
    await item.getByRole("button", { name: t("checks.run") }).click();
    await expect(item.getByText(t("notes.states.checked"))).toBeVisible();
    await expect(item.getByTestId("item-check")).toContainText(t("checks.states.violated"));
    await expect(item.getByTestId("item-check")).toContainText(t("checks.assurance.formal_proof"));
    // "1,250 m³/h" reads two ways: no plain validation is offered, one button per reading, each
    // written so that it reads one way in the interface's language.
    const leak = note.getByRole("listitem", { name: "Débit de fuite admis par volet" });
    await expect(note.getByTestId("item-ambiguous")).toHaveCount(1);
    await expect(leak.getByTestId("item-ambiguous")).toHaveText(t("notes.ambiguous"));
    await expect(leak.getByRole("button", { name: t("notes.validate"), exact: true })).toHaveCount(
      0,
    );
    const decimal = locale === "fr" ? "1,25" : "1.25";
    await expect(
      leak.getByRole("button", { name: t("notes.readAs", { value: decimal, unit: "m3/h" }) }),
    ).toBeVisible();
    await leak
      .getByRole("button", { name: t("notes.readAs", { value: "1250", unit: "m3/h" }) })
      .click();
    await expect(leak.getByText(t("notes.states.validated"))).toBeVisible();
    await expect(leak.getByText("1250 m3/h")).toBeVisible();
    await expect(page.getByTestId("item-ambiguous")).toHaveCount(0);

    const [checkedCount = ""] = t("notes.counts", {
      checked: 1,
      reviewed: 0,
      notApplicable: 0,
      pending: 0,
      rejected: 0,
    }).split(" \u00b7 ");
    await expect(note.getByTestId("note-counts")).toContainText(checkedCount);

    // Audit lot 4 (J7): the register entry of the note counts its checks by the state they show
    // and says what its approval waits for.
    await page.goto(`/projects/${projectId}/register?entry=${entryId}`);
    await expect(page.getByLabel(t("language.label"))).toBeEnabled();
    const checks = page.getByTestId("note-checks");
    await expect(checks.getByTestId("note-checks-violated")).toHaveText(
      `${t("checks.states.violated")}${t("register.noteChecks.count", { count: 1 })}`,
    );
    await expect(checks.getByTestId("note-checks-blocking")).toHaveText(
      translatePlural(locale, "register.noteChecks.blocking", 1),
    );
  });

  test(`a calculation the model missed is added by hand (${locale})`, async ({ page }) => {
    test.setTimeout(240_000);
    const t = (key: Parameters<typeof translate>[1], values?: Record<string, string | number>) =>
      translate(locale, key, values);
    const owner = await newUser();
    const { projectId } = await projectWithAirVelocity(owner.db);
    const entryId = await newEntry(owner.db, projectId, "NDC-MAN");
    const drafted = await event(owner.db, entryId, "drafted", { index: "A" });
    if (drafted.error) throw new Error(drafted.error.message);
    const bytes = new Uint8Array(
      readFileSync(fileURLToPath(new URL(`../fixtures/files/${NOTE_PDF.file}`, import.meta.url))),
    );
    const imported = await importExecutionFile(
      owner.db,
      projectId,
      { name: NOTE_PDF.file, type: "application/pdf", bytes },
      { entryId, index: "A" },
    );
    if (!imported.ok) throw new Error(imported.error);

    await signIn(page, locale, owner);
    await page.goto(`/projects/${projectId}/notes`);
    await expect(page.getByLabel(t("language.label"))).toBeEnabled();
    const note = page.getByTestId("note");
    await note.getByRole("button", { name: t("notes.add.open") }).click();
    const form = note.getByTestId("note-add-item");
    await form.getByLabel(t("notes.add.quantity")).fill("Température de soufflage en hiver");
    await form.getByLabel(t("notes.add.value")).fill("19");
    await form.getByLabel(t("notes.add.unit")).fill("°C");
    // A passage the note does not contain is refused.
    await form.getByLabel(t("notes.add.passage")).fill("Température de soufflage en été");
    await form.getByRole("button", { name: t("notes.add.submit") }).click();
    await expect(form.getByText(t("notes.errors.passage"))).toBeVisible();
    await form.getByLabel(t("notes.add.passage")).fill("Température de soufflage en hiver");
    await form.getByRole("button", { name: t("notes.add.submit") }).click();
    await expect(form).toHaveCount(0);

    const item = note.getByRole("listitem", { name: "Température de soufflage en hiver" });
    await expect(item.getByText(t("notes.states.proposed"))).toBeVisible();
    await expect(item.getByText(t("notes.fromModel"))).toHaveCount(0);
    await item.getByRole("button", { name: t("notes.validate"), exact: true }).click();
    await expect(item.getByText(t("notes.states.validated"))).toBeVisible();
    const rows = await owner.db.from("note_item").select("origin, model, status").order("seq");
    expect(rows.data).toEqual([
      { origin: "manual", model: null, status: "proposed" },
      { origin: "manual", model: null, status: "validated" },
    ]);
  });
}
