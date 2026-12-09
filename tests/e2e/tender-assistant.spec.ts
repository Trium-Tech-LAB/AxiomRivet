import { randomUUID } from "node:crypto";
import { expect, type Page, test } from "@playwright/test";
import { translate } from "../../src/i18n";
import { findBannedWords } from "../../src/i18n/banned-words";
import { sha256 } from "../../src/lib/specification/import.server";
import { importTenderDrop } from "../../src/lib/tender/import.server";
import { setTenderModelSetting } from "../../src/lib/tender/items.server";
import { newUser, ownerSql } from "../db/helpers";
import { buildOfferAssistantFile, OFFER_ASSISTANT } from "../fixtures/tender";
import { type Account, signIn } from "./tender-seed";

// R92b: the offer as a source group of the assistant. While the deployment's setting is off the
// screen says so and offers nothing; once it is on, a reader of the tender file ticks the box for
// one question, the box is clear again for the next, and the answer is listed apart, each
// citation of the offer labelled internal or submitted with its piece and date, no amount and no
// verdict word on the page. A question asked without the box lands in the assistant's own list.
// A member who does not read the tender file sees nothing of it. The project has no contract
// piece, so the deterministic stand-in (LLM_PROVIDER=simulated) quotes the offer's passages.

const OPERATOR = "E2E Operator";
const QUESTION = "Quel est le débit nominal de la CTA-01 ?";

async function seed(owner: Account) {
  const created = await owner.db
    .from("project")
    .insert({ name: `E2E ${randomUUID().slice(0, 8)}` })
    .select("id")
    .single();
  if (created.error) throw new Error(created.error.message);
  const projectId = created.data.id;
  const files = await buildOfferAssistantFile();
  const paths = [OFFER_ASSISTANT.memo, OFFER_ASSISTANT.letter];
  const imported = await importTenderDrop(
    owner.db,
    projectId,
    paths.map((path) => ({ path, bytes: files[path] as Uint8Array })),
    [
      {
        sha256: sha256(files[OFFER_ASSISTANT.memo] as Uint8Array),
        kind: "technical_memo",
        standing: "internal",
        datedOn: OFFER_ASSISTANT.memoDate,
      },
      {
        sha256: sha256(files[OFFER_ASSISTANT.letter] as Uint8Array),
        kind: "offer_letter",
        standing: "submitted",
        datedOn: OFFER_ASSISTANT.letterDate,
      },
    ],
  );
  if (!imported.ok || imported.outcomes.some((o) => !o.ok))
    throw new Error(`tender import: ${JSON.stringify(imported)}`);
  return projectId;
}

async function setting(admin: Account, on: boolean) {
  const set = await setTenderModelSetting(admin.db, on, OPERATOR);
  if (!set.ok) throw new Error(`setting: ${set.error}`);
}

async function noAmountNorVerdict(page: Page) {
  const text = (await page.locator("#content").textContent()) ?? "";
  for (const amount of OFFER_ASSISTANT.amounts) expect(text).not.toMatch(amount);
  expect(findBannedWords(text)).toEqual([]);
}

for (const locale of ["en", "fr"] as const) {
  test(`the offer as a source of the assistant (${locale})`, async ({ page }) => {
    test.setTimeout(240_000);
    const t = (key: Parameters<typeof translate>[1], values?: Record<string, string | number>) =>
      translate(locale, key, values);
    const [owner, admin, member] = await Promise.all([newUser(), newUser(), newUser()]);
    ownerSql(`insert into public.deployment_admin_grant (user_id, action, display_name,
      granted_by_name) values ('${admin.userId}', 'grant', 'E2E Admin', 'E2E operator')`);
    const projectId = await seed(owner);
    const granted = await owner.db.rpc("grant_role", {
      p_project_id: projectId,
      p_email: member.email,
      p_role: "checker",
    });
    if (granted.error) throw new Error(granted.error.message);
    await setting(admin, false);
    try {
      // --- The setting is off: the screen says so, and offers nothing ---------------------------
      await signIn(page, owner, locale);
      await page.goto(`/projects/${projectId}/assistant`);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("assistant.title"));
      await expect(page.getByTestId("offer-source-off")).toHaveText(
        t("tender.offerAssistant.settingOff"),
      );
      await expect(page.getByTestId("offer-source")).toHaveCount(0);
      await expect(page.getByTestId("offer-history")).toContainText(
        t("tender.offerAssistant.none"),
      );

      // --- On: the box is offered, off by default ------------------------------------------------
      await setting(admin, true);
      await page.reload();
      const box = page.getByTestId("offer-source");
      await expect(box).toBeEnabled();
      await expect(box).not.toBeChecked();
      await expect(page.getByLabel(t("tender.offerAssistant.include"))).toBeVisible();
      const ask = page.getByRole("button", { name: t("assistant.ask"), exact: true });
      await expect(ask).toBeEnabled();

      // Without the box: the assistant's own list, nothing of the offer.
      await page.getByRole("textbox", { name: t("assistant.question") }).fill(QUESTION);
      await ask.click();
      await expect(page.getByTestId("assistant-exchange")).toHaveCount(1);
      await expect(page.getByTestId("assistant-exchange")).not.toContainText(OFFER_ASSISTANT.mark);
      await expect(page.getByTestId("offer-exchange")).toHaveCount(0);

      // With the box, for this question only.
      await page.getByRole("textbox", { name: t("assistant.question") }).fill(QUESTION);
      await box.check();
      await ask.click();
      const exchange = page.getByTestId("offer-exchange");
      await expect(exchange).toHaveCount(1, { timeout: 60_000 });
      await expect(box).not.toBeChecked();
      await expect(page.getByTestId("assistant-exchange")).toHaveCount(1);
      await expect(exchange).toContainText(QUESTION);
      await expect(exchange).toContainText(t("assistant.indicative"));
      const citations = exchange.getByTestId("offer-citation");
      await expect(citations.first()).toBeVisible();
      const labels = exchange.getByTestId("offer-citation-label");
      await expect(
        labels.filter({ hasText: t("tender.offerAssistant.label.internal") }).first(),
      ).toContainText(OFFER_ASSISTANT.memo);
      await expect(
        labels.filter({ hasText: t("tender.offerAssistant.label.submitted") }).first(),
      ).toContainText(OFFER_ASSISTANT.letter);
      // The priced sentence is cited with its amount masked.
      await expect(citations.filter({ hasText: "[…]" }).first()).toBeVisible();
      await expect(page.getByTestId("offer-history")).toContainText(
        t("tender.offerAssistant.title"),
      );
      await noAmountNorVerdict(page);

      // --- A member who does not read the tender file: nothing of it -----------------------------
      await signIn(page, member, locale);
      await page.goto(`/projects/${projectId}/assistant`);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("assistant.title"));
      await expect(page.getByRole("textbox", { name: t("assistant.question") })).toBeVisible();
      await expect(page.getByTestId("offer-source")).toHaveCount(0);
      await expect(page.getByTestId("offer-source-off")).toHaveCount(0);
      await expect(page.getByTestId("offer-history")).toHaveCount(0);
      const text = (await page.locator("#content").textContent()) ?? "";
      expect(text).not.toContain(OFFER_ASSISTANT.mark);
    } finally {
      await setting(admin, false);
    }
  });
}
