import { randomUUID } from "node:crypto";
import { expect, type Page, test } from "@playwright/test";
import { translate, translatePlural } from "../../src/i18n";
import { findBannedWords } from "../../src/i18n/banned-words";
import { sha256 } from "../../src/lib/specification/import.server";
import { AMOUNT_MASK } from "../../src/lib/tender/amounts";
import { importTenderDrop, type TenderDecision } from "../../src/lib/tender/import.server";
import { setTenderModelSetting } from "../../src/lib/tender/items.server";
import { newUser, ownerSql } from "../db/helpers";
import { buildOfferFile, OFFER_ITEMS } from "../fixtures/tender";
import { expandMenu } from "./menu";
import { type Account, signIn } from "./tender-seed";

// R90: the offer assumptions register, on fabricated pieces. While the deployment's setting is
// off the screen takes entries by hand and says that nothing is sent to a model; an item with no
// written source is shown as stated by a person, never as a citation; once a deployment
// administrator turns the setting on, the owner sees a quote before anything is sent, confirms a
// cap, and gets proposals a person validates; no amount shows; an account that does not read the
// tender file gets no such screen.

const OPERATOR = "E2E operator";

async function seed(owner: Account) {
  const created = await owner.db
    .from("project")
    .insert({ name: `E2E ${randomUUID().slice(0, 8)}` })
    .select("id")
    .single();
  if (created.error) throw new Error(created.error.message);
  const projectId = created.data.id;
  const wp = await owner.db.rpc("create_work_package", {
    p_project_id: projectId,
    p_code: "CVC90",
    p_name: "Lot CVC90",
    p_trade: "hvac",
  });
  if (wp.error) throw new Error(wp.error.message);
  const files = await buildOfferFile();
  const paths = [OFFER_ITEMS.memo, OFFER_ITEMS.quote];
  const decisions: TenderDecision[] = paths.map((path) => ({
    sha256: sha256(files[path] as Uint8Array),
    kind: path === OFFER_ITEMS.memo ? "technical_memo" : "supplier_quote",
    standing: "internal",
    workPackageIds: path === OFFER_ITEMS.memo ? [wp.data] : [],
  }));
  const imported = await importTenderDrop(
    owner.db,
    projectId,
    paths.map((path) => ({ path, bytes: files[path] as Uint8Array })),
    decisions,
  );
  if (!imported.ok || imported.outcomes.some((o) => !o.ok))
    throw new Error(`tender import: ${JSON.stringify(imported)}`);
  return projectId;
}

async function setting(admin: Account, on: boolean) {
  const set = await setTenderModelSetting(admin.db, on, OPERATOR);
  if (!set.ok) throw new Error(`setting: ${set.error}`);
}

async function hydrated(page: Page, label: string) {
  await expect(page.getByLabel(label).first()).toBeEnabled();
}

for (const locale of ["en", "fr"] as const) {
  test(`offer assumptions register (${locale})`, async ({ page }) => {
    test.setTimeout(300_000);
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
      // --- The setting is off: entries by hand only ---------------------------------------------
      await signIn(page, owner, locale);
      await page.goto(`/projects/${projectId}/today`);
      await expandMenu(page, { name: t("tender.items.open"), exact: true });
      await page.getByRole("link", { name: t("tender.items.open"), exact: true }).click();
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("tender.items.title"));
      await hydrated(page, t("language.label"));
      const content = page.locator("#content");
      await expect(content.getByText(t("tender.statement"))).toBeVisible();
      const panel = page.getByTestId("tender-items-model");
      await expect(panel).toHaveAttribute("data-on", "false");
      await expect(panel).toContainText(t("tender.items.model.off"));
      await expect(page.getByTestId("tender-items-quote")).toHaveCount(0);
      await expect(page.getByTestId("tender-items-none")).toHaveText(t("tender.items.empty"));

      // An item with no written source: stated by the person, today, and not a citation.
      const add = page.getByTestId("tender-item-add");
      await add.locator("summary").click();
      await add.getByTestId("tender-item-kind").selectOption("assumption");
      const statedText =
        locale === "fr"
          ? "La grue du gros œuvre reste à disposition du lot."
          : "The main contractor's crane stays available to the package.";
      await add.getByTestId("tender-item-text").fill(statedText);
      await add.getByTestId("tender-item-add-save").click();
      const items = page.getByTestId("tender-item");
      await expect(items).toHaveCount(1);
      const stated = items.filter({ hasText: statedText });
      await expect(stated.getByTestId("tender-item-stated")).toContainText(owner.email);
      await expect(stated.getByTestId("tender-item-stated")).toContainText(
        locale === "fr" ? "pas une citation" : "not a citation",
      );
      await expect(stated.getByTestId("tender-item-citation")).toHaveCount(0);
      await expect(stated.locator("blockquote")).toHaveCount(0);
      await expect(stated.getByTestId("tender-item-status")).toHaveText(
        t("tender.items.statuses.proposed"),
      );

      // A passage the piece does not write is refused; an amount is refused; the exact passage
      // is kept and shown as a citation of its piece.
      await add.getByTestId("tender-item-add-piece").selectOption({ label: OFFER_ITEMS.memo });
      await add.getByTestId("tender-item-kind").selectOption("exclusion");
      const exclusionText =
        locale === "fr" ? "Percements des voiles béton non compris." : "Core drilling left out.";
      await add.getByTestId("tender-item-text").fill(exclusionText);
      await add
        .getByTestId("tender-item-add-passage")
        .fill("Les percements dans les dalles sont exclus de l'offre.");
      await add.getByTestId("tender-item-add-save").click();
      await expect(add.getByText(t("tender.items.errors.passageNotFound"))).toBeVisible();
      await add.getByTestId("tender-item-add-passage").fill(OFFER_ITEMS.exclusion);
      await add.getByTestId("tender-item-text").fill(`${exclusionText} 1 200 € HT`);
      await add.getByTestId("tender-item-add-save").click();
      await expect(add.getByText(t("tender.items.errors.amount"))).toBeVisible();
      await expect(items).toHaveCount(1);
      await add.getByTestId("tender-item-text").fill(exclusionText);
      await add.getByTestId("tender-item-add-save").click();
      await expect(items).toHaveCount(2);
      const exclusion = items.filter({ hasText: exclusionText });
      await expect(exclusion.getByTestId("tender-item-citation")).toContainText(OFFER_ITEMS.memo);
      await expect(exclusion.locator("blockquote")).toHaveText(OFFER_ITEMS.exclusion);
      await expect(exclusion.getByTestId("tender-item-stated")).toHaveCount(0);

      // The person validates the stated item: it stays shown as stated.
      await stated.getByText(t("tender.items.decide.open"), { exact: true }).click();
      await stated.getByTestId("tender-item-validate").click();
      await expect(
        items.filter({ hasText: statedText }).getByTestId("tender-item-status"),
      ).toHaveText(t("tender.items.statuses.validated"));
      await expect(
        items.filter({ hasText: statedText }).getByTestId("tender-item-citation"),
      ).toHaveCount(0);

      // --- A deployment administrator turns the setting on --------------------------------------
      await signIn(page, admin, locale);
      await page.goto("/settings/model");
      const switchBox = page.getByTestId("tender-model-setting");
      await expect(switchBox).toHaveAttribute("data-enabled", "false");
      await hydrated(page, t("language.label"));
      await switchBox.getByTestId("tender-model-setting-operator").fill(OPERATOR);
      await switchBox.getByRole("button", { name: t("tender.items.setting.turnOn") }).click();
      await expect(switchBox).toHaveAttribute("data-enabled", "true");
      await expect(page.getByTestId("tender-model-setting-state")).toContainText(OPERATOR);

      // --- The owner: a quote first, a cap, then proposals ---------------------------------------
      await signIn(page, owner, locale);
      await page.goto(`/projects/${projectId}/tender-assumptions`);
      await hydrated(page, t("language.label"));
      await expect(panel).toHaveAttribute("data-on", "true");
      await expect(panel).toContainText(t("tender.items.model.on"));
      for (const box of await page.getByTestId("tender-items-run-piece").all()) await box.check();
      await page.getByTestId("tender-items-quote").click();
      const quote = page.getByTestId("tender-items-quote-shown");
      await expect(quote).toContainText(t("tender.items.model.quoteTitle"));
      await expect(quote).toContainText(t("tender.items.model.noCost"));
      const calls = Number(await quote.getAttribute("data-calls"));
      expect(calls).toBeGreaterThanOrEqual(4);
      await expect(quote).toContainText(translatePlural(locale, "tender.items.model.calls", calls));
      // The quote sent nothing: no run, and the register still holds the two entries by hand.
      await expect(page.getByTestId("tender-items-run")).toHaveCount(0);
      await expect(items).toHaveCount(2);
      // A cap above the quote cannot be confirmed.
      await page.getByTestId("tender-items-cap").fill(String(calls + 1));
      await expect(page.getByTestId("tender-items-start")).toBeDisabled();
      await page.getByTestId("tender-items-cap").fill(String(calls));
      await page.getByTestId("tender-items-start").click();
      await expect(page.getByTestId("tender-items-run-ended")).toHaveAttribute(
        "data-reason",
        "done",
        { timeout: 120_000 },
      );
      await expect(page.getByTestId("tender-items-run-ended")).toHaveText(
        t("tender.items.model.ended.done"),
      );

      // Assumption, reserve, variant, option, supplier's condition; the exclusion is known.
      const proposals = page.locator('[data-testid="tender-item"][data-origin="llm"]');
      await expect(proposals).toHaveCount(5);
      for (const proposal of await proposals.all()) {
        await expect(proposal).toHaveAttribute("data-status", "proposed");
        await expect(proposal.getByTestId("tender-item-by-model")).toBeVisible();
        await expect(proposal.getByTestId("tender-item-indicative")).toHaveText(
          t("validation.featureIndicative"),
        );
        await expect(proposal.getByTestId("tender-item-citation")).toBeVisible();
        await expect(proposal.getByTestId("tender-item-stated")).toHaveCount(0);
      }
      await expect(items).toHaveCount(7);
      for (const passage of [OFFER_ITEMS.decoy, OFFER_ITEMS.plain])
        await expect(content.getByText(passage)).toHaveCount(0);
      // The option's passage is shown without its amount, and no amount shows anywhere.
      const option = page.locator('[data-testid="tender-item"][data-kind="option"]');
      await expect(option.locator("blockquote")).toContainText(AMOUNT_MASK);
      const shown = (await content.textContent()) ?? "";
      for (const amount of OFFER_ITEMS.amounts) expect(shown).not.toMatch(amount);
      expect(findBannedWords(shown)).toEqual([]);

      // A person validates a proposal; the counts by status follow.
      const reserve = page.locator('[data-testid="tender-item"][data-kind="reserve"]');
      await reserve.getByText(t("tender.items.decide.open"), { exact: true }).click();
      await reserve.getByTestId("tender-item-validate").click();
      await expect(reserve).toHaveAttribute("data-status", "validated");
      await expect(reserve.getByTestId("tender-item-by-model")).toBeVisible();
      await expect(page.getByTestId("tender-items-count-validated")).toHaveAttribute(
        "data-count",
        "2",
      );
      await expect(page.getByTestId("tender-items-count-proposed")).toHaveAttribute(
        "data-count",
        "5",
      );
      await page.getByTestId("tender-items-count-validated").click();
      await expect(page).toHaveURL(/status=validated/);
      await expect(items).toHaveCount(2);

      // --- The handover sheet lists what a person validated, stated items as stated ---------------
      await page.goto(`/projects/${projectId}/tender-handover`);
      await expect(page.getByTestId("tender-handover-items-proposed")).toHaveAttribute(
        "data-count",
        "5",
      );
      await expect(page.getByTestId("tender-handover-item-stated")).toHaveCount(1);
      await expect(page.getByTestId("tender-handover-item-stated")).toContainText(owner.email, {
        useInnerText: false,
      });
      await expect(page.getByTestId("tender-handover-item-citation")).toHaveCount(1);
      const sheet = (await content.textContent()) ?? "";
      expect(sheet).toContain(OFFER_ITEMS.reserve);
      expect(sheet).not.toContain(OFFER_ITEMS.variant);
      for (const amount of OFFER_ITEMS.amounts) expect(sheet).not.toMatch(amount);

      // --- The sampled audit draws what the model proposed, and what it kept nothing of ----------
      await page.goto(`/projects/${projectId}/tender-audit`);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("tender.audit.title"));
      await hydrated(page, t("language.label"));
      await expect(page.getByTestId("tender-audit-with-misses")).toHaveText(
        t("tender.audit.withMisses"),
      );
      await page.getByRole("button", { name: t("sampledAudit.draw"), exact: true }).click();
      await expect(page).toHaveURL(/audit=[0-9a-f-]{36}/);
      const drawn = page.getByTestId("tender-audit-item");
      const drawnProposals = page.locator(
        '[data-testid="tender-audit-item"][data-type="proposal"]',
      );
      const drawnFragments = page.locator(
        '[data-testid="tender-audit-item"][data-type="fragment"]',
      );
      // The five items of the model, the validated one included, each as the model wrote it.
      await expect(drawnProposals).toHaveCount(5);
      await expect(
        page.locator('[data-testid="tender-audit-item"][data-type="finding"]'),
      ).toHaveCount(0);
      const fragments = await drawnFragments.count();
      expect(fragments).toBeGreaterThan(0);
      await expect(drawn).toHaveCount(5 + fragments);
      for (const card of await drawn.all()) {
        await expect(card.getByTestId("tender-audit-indicative")).toHaveText(
          t("validation.featureIndicative"),
        );
        await expect(card.getByTestId("tender-audit-verdict")).toHaveText(
          t("sampledAudit.notReviewed"),
        );
      }
      // A proposed item takes the three verdicts; a fragment, whether it writes an item or not.
      await expect(drawnProposals.first().locator("fieldset button")).toHaveCount(3);
      await expect(drawnFragments.first().locator("fieldset button")).toHaveCount(2);
      await expect(
        page
          .locator('[data-testid="tender-audit-item"][data-kind="option"]')
          .getByTestId("tender-audit-passage"),
      ).toContainText(AMOUNT_MASK);
      const audited = (await content.textContent()) ?? "";
      for (const amount of OFFER_ITEMS.amounts) expect(audited).not.toMatch(amount);
      expect(audited).toContain(OFFER_ITEMS.plain);
      expect(findBannedWords(audited)).toEqual([]);
      // One fragment did write an item, the others did not: a rate of misses, once all are judged.
      const nothing = page.locator(
        '[data-testid="tender-audit-estimate"] tr[data-subject="tender_offer_items"][data-stratum="no_gap"]',
      );
      await expect(nothing.locator("td").first()).toHaveText(t("tender.audit.offerItems"));
      await expect(nothing.locator("td").nth(1)).toHaveText(t("tender.audit.itemStrata.no_gap"));
      await expect(nothing.getByTestId("tender-audit-rate")).toHaveText(
        t("sampledAudit.incomplete", { reviewed: 0, drawn: fragments }),
      );
      for (let index = 0; index < fragments; index++) {
        const verdict = index === 0 ? "missed" : "agreed";
        await drawnFragments
          .nth(index)
          .getByRole("button", { name: t(`sampledAudit.verdicts.${verdict}`), exact: true })
          .click();
        await expect(drawnFragments.nth(index).getByTestId("tender-audit-verdict")).toHaveText(
          t(`sampledAudit.verdicts.${verdict}`),
        );
      }
      await expect(nothing.getByTestId("tender-audit-rate")).toContainText(
        t("sampledAudit.measures.miss"),
      );

      // --- A member who does not read the tender file: no screen, no entry in the menu ----------
      await signIn(page, member, locale);
      await page.goto(`/projects/${projectId}/tender-assumptions`);
      await expect(page.getByText("Not Found")).toBeVisible();
      await expect(page.getByRole("heading", { name: t("tender.items.title") })).toHaveCount(0);
      await page.goto(`/projects/${projectId}/today`);
      await expandMenu(page, { name: t("contract.open"), exact: true });
      // No entry leads to the tender file's section, so none of its tabs can be reached.
      await expect(page.locator('a[data-section="tender"]')).toHaveCount(0);
      await expect(
        page.getByRole("link", { name: t("tender.items.open"), exact: true }),
      ).toHaveCount(0);
      // And the deployment's setting is not theirs to see.
      await page.goto("/settings/model");
      await expect(page.getByTestId("tender-model-setting")).toHaveCount(0);
    } finally {
      await setting(admin, false);
    }
  });
}
