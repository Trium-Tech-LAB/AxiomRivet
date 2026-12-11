import { randomUUID } from "node:crypto";
import { expect, type Page, test } from "@playwright/test";
import { translate } from "../../src/i18n";
import { findBannedWords } from "../../src/i18n/banned-words";
import { importSpecificationFile, sha256 } from "../../src/lib/specification/import.server";
import { holdsAmount } from "../../src/lib/tender/amounts";
import { importTenderDrop } from "../../src/lib/tender/import.server";
import { setTenderModelSetting } from "../../src/lib/tender/items.server";
import { file, writeRequirement } from "../db/datasheet-setup";
import { newUser, ownerSql } from "../db/helpers";
import { expandMenu } from "./menu";
import { type Account, signIn } from "./tender-seed";

// R91: the equipment priced in the quotes of the tender file, on the fabricated quotes of the
// datasheet bench. A person records what the quote says of itself and links it to the lines it
// prices; while the deployment's setting is off nothing is compared and nothing is sent; once it
// is on, the comparison shows gaps and questions in the wording of a datasheet's rows, labelled
// as indicative, and they are findings of the tender register; a quote of a smoke control
// package keeps possible gaps only; no amount shows on any screen; the end of a quote's validity
// is a deadline of the readers of the tender file and of nobody else.

const OPERATOR = "E2E operator";
const QUOTES = { cta: "quote-cta-01.docx", ved: "quote-ved-01-en.docx" } as const;
/** The digits of the prices the two fabricated quotes write. */
const PRICES = ["18 450", "2 150", "1 740", "21 930", "26 316", "6 579", "9,800", "7,150"];

function daysFromToday(days: number) {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());
  const date = new Date(`${today}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

async function seed(owner: Account) {
  const created = await owner.db
    .from("project")
    .insert({ name: `E2E ${randomUUID().slice(0, 8)}` })
    .select("id")
    .single();
  if (created.error) throw new Error(created.error.message);
  const projectId = created.data.id;
  const pack = async (code: string, trade: "hvac" | "smoke_control") => {
    const wp = await owner.db.rpc("create_work_package", {
      p_project_id: projectId,
      p_code: code,
      p_name: `Lot ${code}`,
      p_trade: trade,
    });
    if (wp.error) throw new Error(wp.error.message);
    return wp.data;
  };
  const wp = { CVC: await pack("CVC", "hvac"), DES: await pack("DES", "smoke_control") };
  const cctp = await importSpecificationFile(owner.db, projectId, file("datasheet-cctp.docx"));
  if (!cctp.ok) throw new Error(cctp.error);
  for (const key of ["R01", "R03", "R05", "R06", "R07", "R08", "R09", "R10", "R11", "R12"])
    await writeRequirement(owner.db, cctp.documentId, key, wp);
  for (const key of ["R18", "R19", "R31", "R32", "R33", "R34"])
    await writeRequirement(owner.db, cctp.documentId, key, wp);
  for (const [tag, designation, workPackage] of [
    ["CTA-01", "Centrale de traitement d'air", wp.CVC],
    ["VEX-02", "Ventilateur d'extraction", wp.CVC],
    ["VED-01", "Ventilateur de désenfumage", wp.DES],
  ] as const) {
    const line = await owner.db.rpc("record_equipment_line", {
      p_work_package_id: workPackage,
      p_tag: tag,
      p_designation: designation,
    });
    if (line.error) throw new Error(line.error.message);
  }
  const files = [QUOTES.cta, QUOTES.ved].map((name) => ({
    path: `Devis/${name}`,
    bytes: file(name).bytes,
  }));
  const imported = await importTenderDrop(
    owner.db,
    projectId,
    files,
    files.map((f) => ({
      sha256: sha256(f.bytes),
      kind: "supplier_quote" as const,
      standing: "internal" as const,
      workPackageIds: [],
    })),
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
  test(`equipment priced in the quotes (${locale})`, async ({ page }) => {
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
      // --- The setting is off: a person records and links, nothing is compared ------------------
      await signIn(page, owner, locale);
      await page.goto(`/projects/${projectId}/today`);
      await expandMenu(page, { name: t("tender.quotes.open"), exact: true });
      await page.getByRole("link", { name: t("tender.quotes.open"), exact: true }).click();
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("tender.quotes.title"));
      await hydrated(page, t("language.label"));
      const content = page.locator("#content");
      await expect(content.getByText(t("tender.handover.export.internal")).first()).toBeVisible();
      const quotes = page.getByTestId("tender-quote");
      await expect(quotes).toHaveCount(2);
      const cta = quotes.filter({ hasText: QUOTES.cta });
      const ved = quotes.filter({ hasText: QUOTES.ved });
      await expect(cta.getByTestId("tender-quote-setting-off")).toHaveText(
        t("tender.quotes.comparison.settingOff"),
      );
      await expect(page.getByTestId("tender-quote-run")).toHaveCount(0);
      await expect(cta.getByTestId("tender-quote-not-compared")).toBeVisible();

      // What the rules read in the quote's text fills the form; nothing is recorded yet.
      await expect(cta.getByTestId("tender-quote-detail-none")).toBeVisible();
      await expect(cta.getByTestId("tender-quote-proposal")).toHaveText(
        t("tender.quotes.detail.proposal"),
      );
      const form = cta.getByTestId("tender-quote-detail-form");
      const reference = form.getByLabel(t("tender.quotes.detail.supplierReference"));
      await expect(reference).toHaveValue("FAB-DV-2041");
      await expect(form.getByLabel(t("tender.quotes.detail.quotedOn"))).toHaveValue("2026-03-12");
      await expect(form.getByLabel(t("tender.quotes.detail.validUntil"))).toHaveValue("2026-06-10");
      // An amount is refused as a reference.
      await reference.fill("18 450,00 € HT");
      await form.getByRole("button", { name: t("tender.quotes.detail.record") }).click();
      await expect(cta.getByText(t("tender.quotes.errors.invalid"))).toBeVisible();
      await expect(cta.getByTestId("tender-quote-detail")).toHaveCount(0);
      // The person corrects the validity: ten days from today.
      const validUntil = daysFromToday(10);
      await reference.fill("FAB-DV-2041");
      await form.getByLabel(t("tender.quotes.detail.validUntil")).fill(validUntil);
      await form.getByRole("button", { name: t("tender.quotes.detail.record") }).click();
      const detail = cta.getByTestId("tender-quote-detail");
      await expect(detail).toContainText("FAB-DV-2041");
      await expect(detail).toContainText(validUntil);
      await expect(detail).toContainText(owner.email);

      // The tags the quote names are proposed; a person links them.
      await expect(cta.getByTestId("tender-quote-lines-none")).toBeVisible();
      const proposed = cta.getByTestId("tender-quote-proposed-lines");
      await expect(proposed).toContainText("CTA-01");
      await expect(proposed).toContainText("VEX-02");
      await expect(proposed).not.toContainText("VED-01");
      const lines = cta.getByTestId("tender-quote-line");
      await proposed
        .getByRole("button", { name: t("tender.quotes.lines.link"), exact: true })
        .first()
        .click();
      await expect(lines).toHaveCount(1);
      await proposed
        .getByRole("button", { name: t("tender.quotes.lines.link"), exact: true })
        .first()
        .click();
      await expect(lines).toHaveCount(2);
      await expect(cta.getByTestId("tender-quote-proposed-lines")).toHaveCount(0);
      // Linked, and still not compared: the setting is off.
      await expect(page.getByTestId("tender-quote-run")).toHaveCount(0);

      // --- A deployment administrator turns the setting on (its screen: the R90 spec) -----------
      await setting(admin, true);
      await page.reload();
      await hydrated(page, t("language.label"));
      await expect(page.getByTestId("tender-quote-setting-off")).toHaveCount(0);
      // Only a linked quote is compared.
      await expect(ved.getByTestId("tender-quote-run")).toHaveCount(0);
      await cta.getByTestId("tender-quote-run").click();
      const comparison = cta.getByTestId("tender-quote-comparison");
      await expect(comparison).toBeVisible({ timeout: 120_000 });
      await expect(comparison.getByTestId("tender-quote-indicative")).toHaveText(
        t("validation.featureIndicative"),
      );
      await expect(cta.getByTestId("tender-quote-fire-safety")).toHaveCount(0);
      // The flow priced under the requirement: a gap, in the wording of a datasheet's rows, with
      // the passage of the quote and the passage of the requirement.
      const rows = cta.getByTestId("tender-quote-row");
      const flow = rows.filter({ hasText: "2 900 m³/h" });
      await expect(flow).toHaveAttribute("data-flag", "gap");
      await expect(flow.getByText(t("datasheets.flags.gap"), { exact: true })).toBeVisible();
      await expect(flow).toContainText("3 200 m³/h");
      expect(await cta.locator('[data-testid="tender-quote-row"][data-flag="gap"]').count()).toBe(
        3,
      );
      // No amount on the screen, and no verdict word.
      const shown = (await content.textContent()) ?? "";
      expect(holdsAmount(shown)).toBe(false);
      for (const digits of PRICES) expect(shown).not.toContain(digits);
      expect(findBannedWords(shown)).toEqual([]);

      // --- A quote of the smoke control package: possible gaps only ------------------------------
      await ved
        .getByTestId("tender-quote-proposed-lines")
        .getByRole("button", { name: t("tender.quotes.lines.link"), exact: true })
        .first()
        .click();
      await expect(ved.getByTestId("tender-quote-line")).toHaveCount(1);
      await expect(ved.getByTestId("tender-quote-fire-safety")).toHaveText(
        t("tender.quotes.comparison.fireSafety"),
      );
      await ved.getByTestId("tender-quote-run").click();
      await expect(ved.getByTestId("tender-quote-comparison")).toBeVisible({ timeout: 120_000 });
      await expect(ved.locator('[data-testid="tender-quote-row"][data-flag="within"]')).toHaveCount(
        0,
      );
      const smoke = (await content.textContent()) ?? "";
      expect(holdsAmount(smoke)).toBe(false);
      for (const digits of PRICES) expect(smoke).not.toContain(digits);

      // --- The gaps are findings of the tender register, for a person to sort -------------------
      await content.getByRole("link", { name: t("tender.quotes.register"), exact: true }).click();
      await expect(page).toHaveURL(/tender-register\?pass=priced_equipment/);
      await expect(
        page.locator('[data-testid="tender-register-finding"][data-kind="priced_value_differs"]'),
      ).not.toHaveCount(0);
      const register = (await content.textContent()) ?? "";
      expect(register).toContain(t("tender.findingKinds.priced_value_differs"));
      expect(holdsAmount(register)).toBe(false);
      expect(findBannedWords(register)).toEqual([]);

      // --- The handover sheet lists the equipment priced ----------------------------------------
      await page.goto(`/projects/${projectId}/tender-handover`);
      const priced = page.locator('details[data-figure="priced_equipment"]');
      const counts = await priced.getByTestId("tender-handover-count").allTextContents();
      expect(counts.map(Number).reduce((a, b) => a + b, 0)).toBe(3);
      const sheet = (await content.textContent()) ?? "";
      expect(sheet).toContain("FAB-DV-2041");
      expect(holdsAmount(sheet)).toBe(false);

      // --- The end of the validity is a deadline of the readers, and of nobody else -------------
      await page.goto("/deadlines");
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("deadlines.title"));
      await expect(content.getByText(t("deadlines.quotesValidity"))).toBeVisible();
      await expect(content.getByText(t("deadlines.quoteValidUntil"))).toBeVisible();
      await expect(content).toContainText(validUntil);

      await signIn(page, member, locale);
      await page.goto("/deadlines");
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("deadlines.title"));
      await expect(content.getByText(t("deadlines.quotesValidity"))).toHaveCount(0);
      await expect(content.getByText(QUOTES.cta)).toHaveCount(0);
      // No screen and no entry in the menu.
      await page.goto(`/projects/${projectId}/tender-quotes`);
      await expect(page.getByText("Not Found")).toBeVisible();
      await expect(page.getByRole("heading", { name: t("tender.quotes.title") })).toHaveCount(0);
      await page.goto(`/projects/${projectId}/today`);
      await expandMenu(page, { name: t("contract.open"), exact: true });
      // No entry leads to the tender file's section, so none of its tabs can be reached.
      await expect(page.locator('a[data-section="tender"]')).toHaveCount(0);
      await expect(
        page.getByRole("link", { name: t("tender.quotes.open"), exact: true }),
      ).toHaveCount(0);
    } finally {
      await setting(admin, false);
    }
  });
}
