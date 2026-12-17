import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { type Locale, translate } from "../../src/i18n";
import { importExecutionFile } from "../../src/lib/execution/import.server";
import { addExternal, piece } from "../db/access-setup";
import { projectWithAirVelocity } from "../db/checks-setup";
import { type Db, newUser } from "../db/helpers";
import { event, newEntry } from "../db/register-setup";
import { NOTE_PDF } from "../fixtures/calc-notes";
import { passSecondFactor } from "./second-factor";
import { unexplained } from "./tour-help";

// The first-visit tours of the simple interface's screens (docs/UI-SIMPLE.md, "Guided tours"):
// Add documents and Documents for a project lead, the check of a note for a contributor, its
// approval for an approver. Each screen offers its tour once; every control a person sees there,
// at every stage, has its help sentence; the help mode explains the approval without approving;
// "Replay the tour" replays the screen's own tour. Desktop and phone, with accessibility checks.

type Who = { email: string; password: string; secret: string; db: Db };

test.skip(process.env.E2E_BASE_URL !== undefined, "seeds accounts and reads the local database");

async function signIn(page: Page, locale: Locale, who: Who) {
  const t = (key: Parameters<typeof translate>[1]) => translate(locale, key);
  await page.context().clearCookies();
  await page.goto("/login");
  const language = page.getByLabel(translate("en", "language.label"));
  // The first visit after the dev server starts compiles the page: hydration can take a while.
  await expect(language).toBeEnabled({ timeout: 30_000 });
  await language.selectOption(locale);
  await expect(page.locator("html")).toHaveAttribute("lang", locale);
  await page.getByLabel(t("auth.email")).fill(who.email);
  await page.getByLabel(t("auth.password")).fill(who.password);
  await page.getByRole("button", { name: t("auth.signIn"), exact: true }).click();
  await passSecondFactor(page, locale, who.secret);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("projects.title"));
}

async function expectAccessible(page: Page) {
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(" ")}`)).toEqual([]);
}

/** The simple interface, with the tours offered (the suite's deployment offers none by itself). */
async function simpleWithTours(who: Who) {
  const { error } = await who.db
    .from("person_preference")
    .upsert({ ui_mode: "simple", tours_off: false }, { onConflict: "user_id" });
  if (error) throw new Error(error.message);
}

/** Every control seen on the screen has its sentence, on a desktop and on a phone. */
async function explainedEverywhere(page: Page) {
  expect(await unexplained(page)).toEqual([]);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await unexplained(page)).toEqual([]);
  await page.setViewportSize({ width: 1280, height: 800 });
}

/** Goes through a tour offered by itself: its length, each bubble, then done. */
async function takeOfferedTour(page: Page, locale: Locale, total: number) {
  const t = (key: Parameters<typeof translate>[1], values?: Record<string, string | number>) =>
    translate(locale, key, values);
  const offer = page.getByTestId("tour-offer");
  await expect(offer).toContainText(t("tour.offer.screenTitle"));
  await page.getByTestId("tour-start").click();
  const bubble = page.getByTestId("tour-bubble");
  for (let step = 1; step <= total; step++) {
    await expect(bubble).toContainText(t("tour.counter", { step, total }));
    await expect(page.getByTestId("tour-spotlight")).toBeVisible();
    await page.getByTestId("tour-next").click();
  }
  await expect(bubble).toHaveCount(0);
}

test("each simple screen explains itself, and offers its tour once (fr)", async ({ page }) => {
  test.setTimeout(420_000);
  const locale = "fr";
  const t = (key: Parameters<typeof translate>[1], values?: Record<string, string | number>) =>
    translate(locale, key, values);

  const [owner, checker, approver] = await Promise.all([newUser(), newUser(), newUser()]);
  const { projectId } = await projectWithAirVelocity(owner.db);
  for (const [who, role] of [
    [checker, "producer"],
    [approver, "approver"],
  ] as const) {
    const granted = await owner.db.rpc("grant_role", {
      p_project_id: projectId,
      p_email: who.email,
      p_role: role,
    });
    if (granted.error) throw new Error(granted.error.message);
  }
  const entryId = await newEntry(owner.db, projectId, "NDC-TOUR", { kind: "calculation_note" });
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
  await Promise.all([owner, checker, approver].map(simpleWithTours));

  // --- Add documents, for the project lead: the origin first, the tour once.
  await signIn(page, locale, owner);
  await page.goto(`/projects/${projectId}`);
  await expect(page.getByTestId("simple-add")).toBeVisible();
  await takeOfferedTour(page, locale, 2);
  await expectAccessible(page);
  await page.reload();
  await expect(page.getByTestId("simple-add")).toBeVisible();
  await expect(page.getByTestId("tour-offer")).toHaveCount(0);
  await explainedEverywhere(page);
  for (const origin of ["contract", "manager", "office", "unknown"]) {
    await page.goto(`/projects/${projectId}?origin=${origin}`);
    await expect(page.getByTestId("simple-add")).toBeVisible();
    await explainedEverywhere(page);
  }

  // --- Documents: the search box, the assistant, the list; the search's results.
  await page.goto(`/projects/${projectId}/register`);
  await expect(page.getByTestId("simple-find")).toBeVisible();
  await takeOfferedTour(page, locale, 3);
  await explainedEverywhere(page);
  await page.goto(`/projects/${projectId}/register?panel=add`);
  await expect(page.getByTestId("simple-find")).toBeVisible();
  await explainedEverywhere(page);
  await page.goto(`/projects/${projectId}/search?q=vitesse`);
  await expect(page.getByRole("status").first()).toBeVisible();
  await expect(page.getByTestId("tour-offer")).toHaveCount(0);
  await page.getByText(t("simple.find.refine")).click();
  await explainedEverywhere(page);
  await expectAccessible(page);

  // --- The check of a note, for a contributor: its tour, then every stage explained.
  await signIn(page, locale, checker);
  await page.goto(`/projects/${projectId}/register?entry=${entryId}`);
  const screen = page.getByTestId("simple-decision");
  await expect(screen.getByTestId("simple-read-note")).toBeVisible();
  await expect(page.getByTestId("tour-offer")).toContainText(t("tour.offer.screenTitle"));
  await page.getByTestId("tour-start").click();
  await expect(page.getByTestId("tour-bubble")).toContainText(t("tour.screens.verify.document"));
  await takeRest(page, 3);
  await explainedEverywhere(page);
  await screen.getByRole("button", { name: t("simple.decision.returnIt") }).click();
  await explainedEverywhere(page);
  await screen.getByRole("button", { name: t("simple.decision.returnIt") }).click();

  await screen.getByRole("button", { name: t("simple.decision.verify.read") }).click();
  const value = screen.getByTestId("simple-value");
  await expect(value).toBeVisible();
  await value.getByRole("button", { name: t("simple.decision.verify.correct") }).click();
  await explainedEverywhere(page);
  await expectAccessible(page);
  let decided = 0;
  while (await value.isVisible()) {
    const before = `${await value.getAttribute("aria-label")}|${await value.getByTestId("simple-value-read").textContent()}`;
    await value.getByRole("button").first().click();
    await expect
      .poll(async () =>
        (await value.isVisible())
          ? `${await value.getAttribute("aria-label")}|${await value.getByTestId("simple-value-read").textContent()}`
          : "done",
      )
      .not.toBe(before);
    decided += 1;
    if (decided > 60) throw new Error("the values never ran out");
  }

  const calc = screen.getByTestId("simple-calc");
  await expect(calc).toBeVisible();
  await calc.getByRole("button", { name: t("simple.decision.verify.calcByMe") }).click();
  await explainedEverywhere(page);
  let settled = 0;
  while (await calc.isVisible()) {
    const before = `${await calc.getAttribute("aria-label")}|${await calc.locator("p").first().textContent()}`;
    if (!(await calc.getByLabel(t("notes.reason")).isVisible()))
      await calc.getByRole("button", { name: t("notes.notApplicable") }).click();
    await calc.getByLabel(t("notes.reason")).fill("Sans objet pour ce réseau.");
    await calc.getByRole("button", { name: t("simple.decision.verify.calcSave") }).click();
    await expect
      .poll(async () =>
        (await calc.isVisible())
          ? `${await calc.getAttribute("aria-label")}|${await calc.locator("p").first().textContent()}`
          : "done",
      )
      .not.toBe(before);
    settled += 1;
    if (settled > 60) throw new Error("the calculations never ran out");
  }

  const results = screen.getByTestId("simple-results");
  const checklist = screen.getByTestId("simple-checklist");
  await expect(results.or(checklist)).toBeVisible();
  if (await checklist.isVisible()) {
    await explainedEverywhere(page);
    await checklist
      .getByRole("button", { name: t("simple.decision.verify.checklistLater") })
      .click();
  }
  await expect(results).toBeVisible();
  await explainedEverywhere(page);
  const verify = screen.getByRole("button", { name: t("simple.decision.verify.verify") });
  await verify.click();
  const reason = screen.getByLabel(t("register.actions.verifyReason"));
  const verified = screen.getByTestId("simple-verified");
  await expect(reason.or(verified)).toBeVisible();
  if (await reason.isVisible()) {
    await explainedEverywhere(page);
    await reason.fill("Les passages restants ne portent aucune valeur de dimensionnement.");
    await verify.click();
  }
  await expect(verified).toBeVisible();
  await explainedEverywhere(page);

  // --- The approval, for another person: its tour, the help mode that runs nothing, the replay.
  await signIn(page, locale, approver);
  await page.goto(`/projects/${projectId}/register?entry=${entryId}`);
  await expect(page.getByTestId("simple-checker")).toContainText(checker.email);
  await expect(page.getByTestId("tour-offer")).toContainText(t("tour.offer.screenTitle"));
  await page.getByTestId("tour-start").click();
  await expect(page.getByTestId("tour-bubble")).toContainText(t("tour.screens.approve.who"));
  await takeRest(page, 3);
  await explainedEverywhere(page);
  await expectAccessible(page);

  await page.getByTestId("tour-help-button").click();
  await page.getByTestId("tour-explain").click();
  await expect(page.getByTestId("tour-help-banner")).toBeVisible();
  await page.getByRole("button", { name: t("simple.decision.approve.approve") }).click();
  await expect(page.getByTestId("tour-bubble")).toContainText(t("tour.help.approve"));
  await expect(page.getByTestId("simple-approved")).toHaveCount(0);
  await page.getByTestId("tour-help-quit").click();

  await page.getByTestId("tour-help-button").click();
  await page.getByTestId("tour-replay").click();
  await expect(page.getByTestId("tour-bubble")).toContainText(t("tour.screens.approve.who"));
  await page.getByTestId("tour-skip").click();
  await expect(page.getByTestId("tour-bubble")).toHaveCount(0);

  await page.getByTestId("tour-help-button").click();
  await page.getByTestId("tour-mine-open").click();
  const approve = page.getByTestId("tour-mine-approve");
  await expect(approve.getByRole("button")).toHaveText(t("tour.mine.replay"));
  await expect(page.getByTestId("tour-mine-documents")).toContainText(t("tour.mine.onScreen"));
  await expect(page.getByTestId("tour-mine-documents").getByRole("button")).toHaveCount(0);
  await expectAccessible(page);
  await page.keyboard.press("Escape");

  // On a phone: the bubble above the bar of shortcuts, every control explained.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByTestId("tour-help-button").click();
  await page.getByTestId("tour-replay").click();
  await expect(page.getByTestId("tour-bubble")).toBeVisible();
  await expectAccessible(page);
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 1280, height: 800 });

  await page.getByRole("button", { name: t("simple.decision.approve.approve") }).click();
  await expect(page.getByTestId("simple-approved")).toBeVisible();
  await explainedEverywhere(page);
});

const must = <T>(r: { data: T; error: { message: string } | null }): NonNullable<T> => {
  if (r.error || r.data === null || r.data === undefined)
    throw new Error(r.error?.message ?? "no data");
  return r.data as NonNullable<T>;
};

test("a design office's To do and Add explain themselves (fr)", async ({ page }) => {
  test.setTimeout(240_000);
  const locale = "fr";
  const t = (key: Parameters<typeof translate>[1], values?: Record<string, string | number>) =>
    translate(locale, key, values);
  const [owner, office] = await Promise.all([newUser(), newUser()]);
  const name = `E2E ${Math.random().toString(36).slice(2, 10)}`;
  const projectId = must(await owner.db.from("project").insert({ name }).select("id").single()).id;
  const wp = must(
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
  const cctp = await piece(owner.db, projectId, "cctp", [wp], "Le lot CVC fixe les gaines.");
  await addExternal(owner.db, party, office.email, [wp]);
  const entryId = await newEntry(owner.db, projectId, "NDC-BE-TOUR", { work_package_id: wp });
  must(await owner.db.rpc("assign_register_entry", { p_entry_id: entryId, p_party_id: party }));
  const due = new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10);
  must(
    await owner.db.rpc("send_order", {
      p_party_id: party,
      p_entries: [{ entry_id: entryId, due_on: due }],
      p_instructions: "Note de calcul des débits.",
      p_formats: ["pdf_text_layer"],
      p_document_ids: [cctp],
    }),
  );
  must(
    await owner.db.rpc("ask_question", {
      p_party_id: party,
      p_body: "Quel débit retenir ?",
      p_due_on: due,
      p_entry_id: entryId,
    }),
  );
  await simpleWithTours(office);

  // Its To do: the welcome of a design office, ending on what is expected of it.
  await signIn(page, locale, office);
  await page.getByRole("link", { name }).click();
  await expect(page).toHaveURL(/\/office$/);
  await expect(page.getByTestId("simple-office")).toBeVisible();
  const offer = page.getByTestId("tour-offer");
  await expect(offer).toContainText(t("tour.offer.title", { roles: t("tour.audience.office") }));
  await page.getByTestId("tour-start").click();
  await expect(page.getByTestId("tour-bubble")).toContainText(t("tour.welcome.todayOffice"));
  for (let step = 1; step < 4; step++) await page.getByTestId("tour-next").click();
  await expect(page.getByTestId("tour-bubble")).toContainText(t("tour.welcome.cardOffice"));
  await page.getByTestId("tour-next").click();
  await expect(page.getByTestId("tour-bubble")).toHaveCount(0);
  await explainedEverywhere(page);
  await expectAccessible(page);

  // Add: its own tour once, every control explained.
  await page
    .getByRole("banner")
    .getByRole("link", { name: t("simple.nav.addOne") })
    .click();
  await expect(page.getByTestId("simple-office-add")).toBeVisible();
  await takeOfferedTour(page, locale, 2);
  await explainedEverywhere(page);
  await expectAccessible(page);

  // Documents: the search box (no assistant for a design office here).
  await page.goto(`/projects/${projectId}/search?q=gaines`);
  await expect(page.getByTestId("simple-find")).toBeVisible();
  await page.getByText(t("simple.find.refine")).click();
  await explainedEverywhere(page);
});

/** The rest of a tour already started on its first bubble: each Next until it closes. */
async function takeRest(page: Page, total: number) {
  for (let step = 1; step <= total; step++) {
    await expect(page.getByTestId("tour-bubble")).toContainText(`${step} / ${total}`);
    await page.getByTestId("tour-next").click();
  }
  await expect(page.getByTestId("tour-bubble")).toHaveCount(0);
}
