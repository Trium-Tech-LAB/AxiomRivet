import { expect, type Page, test } from "@playwright/test";
import { type Locale, translate } from "../../src/i18n";
import { readCalculationNote } from "../../src/lib/calc-note/read";
import { runCheck } from "../../src/lib/checks/run.server";
import { importExecutionFile } from "../../src/lib/execution/import.server";
import { done, ok, projectWithAirVelocity } from "../db/checks-setup";
import { newUser, serviceClient } from "../db/helpers";
import { event, newEntry } from "../db/register-setup";
import { CARRY_A, CARRY_B, carryNote } from "../fixtures/carry-notes";
import { passSecondFactor } from "./second-factor";

// R96: a note's decided lines carried over to its next index by a person, and a check computed
// again by the engine on the new index.

async function signIn(
  page: Page,
  locale: Locale,
  who: { email: string; password: string; secret: string },
) {
  const t = (key: Parameters<typeof translate>[1]) => translate(locale, key);
  await page.context().clearCookies();
  await page.goto("/login");
  const language = page.getByLabel(translate("en", "language.label"));
  // A dev server that has just started compiles the page on its first visit.
  await expect(language).toBeEnabled({ timeout: 30_000 });
  await language.selectOption(locale);
  await expect(page.locator("html")).toHaveAttribute("lang", locale);
  await page.getByLabel(t("auth.email")).fill(who.email);
  await page.getByLabel(t("auth.password")).fill(who.password);
  await page.getByRole("button", { name: t("auth.signIn"), exact: true }).click();
  await passSecondFactor(page, locale, who.secret);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("projects.title"));
}

for (const locale of ["en", "fr"] as const) {
  test(`a note's decided lines are carried over to its next index (${locale})`, async ({
    page,
  }) => {
    test.setTimeout(240_000);
    const t = (key: Parameters<typeof translate>[1], values?: Record<string, string | number>) =>
      translate(locale, key, values);

    const owner = await newUser();
    const { projectId, requirementId } = await projectWithAirVelocity(owner.db);
    // Returning a note for revision is a checker's action.
    const checker = await newUser();
    ok(
      await owner.db.rpc("grant_role", {
        p_project_id: projectId,
        p_email: checker.email,
        p_role: "checker",
      }),
    );
    const entryId = await newEntry(owner.db, projectId, "NDC-CR", { kind: "calculation_note" });
    const imported = async (index: string, rows: typeof CARRY_A) => {
      if (index !== "A")
        done(await event(checker.db, entryId, "verification_returned", { reason: "Revise G2" }));
      done(await event(owner.db, entryId, "drafted", { index }));
      const r = await importExecutionFile(
        owner.db,
        projectId,
        { name: `note-${index}.xlsx`, type: "", bytes: await carryNote(index, rows) },
        { entryId, index },
      );
      if (!r.ok) throw new Error(r.error);
      return r.documentId;
    };
    const docA = await imported("A", CARRY_A);
    // Index A's inventory, decided: every row, and a check on G1's velocity, computed.
    const reading = await readCalculationNote(await carryNote("A", CARRY_A));
    const fragments = ok(
      await owner.db.from("fragment").select("id, ordinal, text").eq("document_id", docA),
    );
    let g1 = "";
    for (const value of reading.values) {
      const fragment = fragments.find((f) => f.ordinal === value.fragment);
      if (!fragment) throw new Error("no fragment");
      const rowId = ok(
        await owner.db.rpc("propose_note_item", {
          p_document_id: docA,
          p_quantity: value.label ?? "",
          p_value: value.value,
          p_unit: value.unit ?? "",
          p_inputs: [],
          p_fragment_id: fragment.id,
          p_passage: fragment.text.slice(
            0,
            fragment.text.indexOf(value.passage) + value.passage.length,
          ),
        }),
      );
      ok(await owner.db.rpc("decide_note_item", { p_revises_id: rowId, p_status: "validated" }));
      if (value.label === "Vitesse en gaine G1")
        g1 = ok(
          await owner.db.from("note_item").select("item_id").eq("id", rowId).single(),
        ).item_id;
    }
    const check = ok(
      await owner.db.rpc("create_note_check", {
        p_item_id: g1,
        p_requirement_id: requirementId,
        p_rule: "threshold",
        p_object_label: "Gaine G1",
        p_input_name: "value",
      }),
    );
    expect((await runCheck(owner.db, serviceClient(), owner.userId, check)).ok).toBe(true);
    await imported("B", CARRY_B);

    await signIn(page, locale, owner);
    await page.goto(`/projects/${projectId}/notes`);
    await expect(page.getByLabel(t("language.label"))).toBeEnabled();
    const noteB = page.getByRole("region", { name: "NDC-CR B" });
    await noteB.getByRole("button", { name: t("notes.carry.open", { index: "A" }) }).click();
    const panel = noteB.getByTestId("note-carry");
    await expect(panel.getByText(t("notes.carry.caution"))).toBeVisible();
    await expect(panel.getByTestId("carry-unchanged").getByRole("listitem")).toHaveCount(6);
    await expect(panel.getByTestId("carry-changed").getByRole("listitem")).toHaveCount(2);
    await expect(panel.getByTestId("carry-gone").getByRole("listitem")).toHaveCount(1);
    // Nothing of B exists before the confirmation.
    await expect(noteB.getByTestId("item-carried")).toHaveCount(0);

    await panel.getByLabel(t("notes.carry.selectAll")).check();
    await panel.getByRole("button", { name: t("notes.carry.carry", { count: 6 }) }).click();
    await expect(noteB.getByTestId("item-carried")).toHaveCount(6);
    await expect(noteB.getByTestId("item-carried").first()).toContainText(
      t("notes.carriedFrom", { index: "A" }),
    );

    // The check is set up again and the engine computes it on index B.
    await panel.getByRole("button", { name: t("notes.carry.setUp") }).click();
    // The panel reads both files again after the action: allow for that reading.
    await expect(panel.getByText(t("notes.carry.checkReasons.set_up"))).toBeVisible({
      timeout: 30_000,
    });
    const line = noteB.getByRole("listitem", { name: "Vitesse en gaine G1" });
    await expect(line.getByText(t("notes.states.checked"))).toBeVisible();
  });
}
