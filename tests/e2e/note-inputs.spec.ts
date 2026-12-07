import { expect, type Page, test } from "@playwright/test";
import { type Locale, translate } from "../../src/i18n";
import { importExecutionFile } from "../../src/lib/execution/import.server";
import { projectWithAirVelocity } from "../db/checks-setup";
import { newUser } from "../db/helpers";
import { event, newEntry } from "../db/register-setup";
import { noteDocx } from "../fixtures/note-docx";
import { passSecondFactor } from "./second-factor";

// R19a: a rule with two inputs is filled from two values of the note, then run and proved.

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

const FLOW = "Débit d'air soufflé";
const AREA = "Section de la gaine principale";

for (const locale of ["en", "fr"] as const) {
  test(`a check's two inputs come from two values of the note (${locale})`, async ({ page }) => {
    test.setTimeout(240_000);
    const t = (key: Parameters<typeof translate>[1], values?: Record<string, string | number>) =>
      translate(locale, key, values);

    const owner = await newUser();
    const { projectId } = await projectWithAirVelocity(owner.db);
    const entryId = await newEntry(owner.db, projectId, "NDC-IN");
    const drafted = await event(owner.db, entryId, "drafted", { index: "A" });
    if (drafted.error) throw new Error(drafted.error.message);
    const imported = await importExecutionFile(
      owner.db,
      projectId,
      {
        name: "note-gaine.docx",
        type: "",
        bytes: await noteDocx([
          "Note de calcul fictive - gaine principale",
          `${FLOW} : 3600 m³/h`,
          `${AREA} : 0,25 m²`,
        ]),
      },
      { entryId, index: "A" },
    );
    if (!imported.ok) throw new Error(imported.error);

    await signIn(page, locale, owner);
    await page.goto(`/projects/${projectId}/notes`);
    await expect(page.getByLabel(t("language.label"))).toBeEnabled();
    const note = page.getByTestId("note");
    await note.getByRole("button", { name: t("notes.propose") }).click();
    const flow = note.getByRole("listitem", { name: FLOW });
    const area = note.getByRole("listitem", { name: AREA });
    for (const item of [flow, area]) {
      await item.getByRole("button", { name: t("notes.validate"), exact: true }).click();
      await expect(item.getByText(t("notes.states.validated"))).toBeVisible();
    }

    await flow.getByLabel(t("notes.rule")).selectOption("duct_air_velocity_max");
    await flow.getByLabel(t("notes.inputName")).selectOption("flow");
    await flow.getByLabel(t("notes.object")).fill("Gaine principale");
    await flow.getByRole("button", { name: t("notes.createCheck") }).click();
    await expect(flow.getByText(t("notes.states.awaiting_run"))).toBeVisible();

    const bind = area.getByRole("form", { name: t("notes.bindTitle") });
    await bind.getByLabel(t("notes.bindInput")).fill("area");
    await bind.getByRole("button", { name: t("notes.bind") }).click();
    await expect(area.getByText(t("notes.states.awaiting_run"))).toBeVisible();
    await expect(area.getByTestId("item-check")).toContainText(
      t("notes.fills", { input: t("checks.inputs.area") }),
    );

    // 3600 m3/h over 0,25 m2 is 4 m/s, above the 3 m/s of the requirement.
    await flow.getByRole("button", { name: t("checks.run") }).click();
    for (const item of [flow, area]) {
      await expect(item.getByText(t("notes.states.checked"))).toBeVisible();
      await expect(item.getByTestId("item-check")).toContainText(t("checks.states.violated"));
      await expect(item.getByTestId("item-check")).toContainText(
        t("checks.assurance.formal_proof"),
      );
    }
  });
}
