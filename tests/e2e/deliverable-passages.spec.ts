import { expect, type Page, test } from "@playwright/test";
import { type Locale, translate } from "../../src/i18n";
import { projectWithAirVelocity } from "../db/checks-setup";
import { digest, newUser } from "../db/helpers";
import { event, newEntry } from "../db/register-setup";
import { passSecondFactor } from "./second-factor";

// R142: beside a deliverable's passage, the contract passages that deal with the same subject are
// proposed as an indicative result, and a person confirms one; nothing states an agreement.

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

test("a contract passage is proposed for a note's passage and confirmed (fr)", async ({ page }) => {
  test.setTimeout(180_000);
  const locale = "fr";
  const t = (key: Parameters<typeof translate>[1], values?: Record<string, string | number>) =>
    translate(locale, key, values);

  const owner = await newUser();
  const { projectId } = await projectWithAirVelocity(owner.db);
  const entryId = await newEntry(owner.db, projectId, "NDC-R142");
  const drafted = await event(owner.db, entryId, "drafted", { index: "A" });
  if (drafted.error) throw new Error(drafted.error.message);
  const sha = digest();
  const imported = await owner.db.rpc("import_execution_document", {
    p_project_id: projectId,
    p_file_name: "note-r140.pdf",
    p_sha256: sha,
    p_storage_path: `${projectId}/${sha}`,
    p_fragments: [
      {
        ordinal: 0,
        section_path: ["2 Réseaux"],
        article: null,
        page: 3,
        text: "Vitesse maximale admise en gaine principale retenue pour le dimensionnement : 5 m/s.",
      },
    ],
    p_entry_id: entryId,
    p_index: "A",
  });
  if (imported.error) throw new Error(imported.error.message);

  await signIn(page, locale, owner);
  await page.goto(`/projects/${projectId}/notes`);
  await expect(page.getByLabel(t("language.label"))).toBeEnabled();
  const panel = page.getByTestId("pairing-panel");
  await panel.getByText(t("pairing.title")).click();
  await expect(panel.getByText(t("pairing.similarityOnly"))).toBeVisible();
  const passage = panel.getByTestId("pairing-passage");
  await expect(passage).toHaveCount(1);
  await passage.getByRole("button", { name: t("pairing.propose") }).click();

  const proposals = passage.getByTestId("pairing-proposals");
  await expect(proposals.getByTestId("pairing-indicative")).toHaveText(
    ` · ${t("validation.featureIndicative")}`,
  );
  // The search the deployment runs (SEARCH_MODE): CI runs the suites in both modes.
  const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  await expect(
    proposals.getByText(
      new RegExp(`${escaped(t("pairing.mode.full_text"))}|${escaped(t("pairing.mode.hybrid"))}`),
    ),
  ).toBeVisible();
  const contract = proposals.getByTestId("pairing-contract");
  const first = contract.getByRole("listitem").first();
  await expect(first).toContainText("gaines principales");
  await first.getByRole("button", { name: t("pairing.confirm"), exact: true }).click();
  await expect(first.getByText(t("pairing.decisions.confirmed"))).toBeVisible();
  // The confirmed list beside the passage follows the decision without a reload.
  await expect(passage.getByText(t("pairing.confirmed"))).toBeVisible();

  // Reopened, the latest search is shown as recorded, with the decision.
  await page.reload();
  await expect(page.getByLabel(t("language.label"))).toBeEnabled();
  await panel.getByText(t("pairing.title")).click();
  await expect(passage.getByText(t("pairing.confirmed"))).toBeVisible();
  // A confirmed source is rejected from the list itself, whatever the latest search proposes.
  await passage
    .getByTestId("pairing-confirmed")
    .getByRole("button", { name: t("pairing.reject"), exact: true })
    .click();
  await expect(passage.getByTestId("pairing-confirmed")).toHaveCount(0);
  await page.reload();
  await expect(page.getByLabel(t("language.label"))).toBeEnabled();
  await panel.getByText(t("pairing.title")).click();
  await expect(passage).toHaveCount(1);
  await expect(passage.getByTestId("pairing-confirmed")).toHaveCount(0);
});
