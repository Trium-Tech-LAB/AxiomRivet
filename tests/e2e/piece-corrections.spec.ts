import { randomUUID } from "node:crypto";
import { expect, type Page, test } from "@playwright/test";
import { type Locale, translate } from "../../src/i18n";
import { addExternal, piece } from "../db/access-setup";
import { newUser } from "../db/helpers";
import { must } from "../db/register-setup";
import { passSecondFactor } from "./second-factor";

// Audit of 1.7, lot 5 (J3): from the contract screen, an administrator corrects what was recorded
// wrongly: the kind of a piece (confirming the design office that will read it), an index
// replaced by a later one, a piece detached from its work package, a piece taken out of the
// baseline and put back, the trade of a work package. Both languages.

type Account = Awaited<ReturnType<typeof newUser>>;
type Key = Parameters<typeof translate>[1];

async function signIn(page: Page, locale: Locale, who: Account) {
  const t = (key: Key) => translate(locale, key);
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

for (const locale of ["en", "fr"] as const) {
  test(`an administrator corrects pieces and a work package from the contract screen (${locale})`, async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const t = (key: Key, vars?: Record<string, string | number>) => translate(locale, key, vars);
    const [owner, office] = await Promise.all([newUser(), newUser()]);
    const { id: projectId } = await must(
      owner.db
        .from("project")
        .insert({ name: `E2E ${randomUUID().slice(0, 8)}` })
        .select("id")
        .single(),
    );
    const wp = (code: string) =>
      must(
        owner.db.rpc("create_work_package", {
          p_project_id: projectId,
          p_code: code,
          p_name: `Lot ${code}`,
          p_trade: "hvac",
        }),
      );
    const A = await wp("A");
    await wp("B");
    const earlier = await piece(owner.db, projectId, "cctp", [A], "Gaines du lot A, indice A.");
    const later = await piece(owner.db, projectId, "cctp", [], "Gaines du lot A, indice B.");
    const ccap = await piece(owner.db, projectId, "ccap", [A], "Clauses du lot A.");
    const partyId = await must(
      owner.db.rpc("create_party", { p_project_id: projectId, p_name: "BE Exemple" }),
    );
    await addExternal(owner.db, partyId, office.email, [A]);
    const names = new Map(
      (
        await must(owner.db.from("document").select("id, file_name").eq("project_id", projectId))
      ).map((d) => [d.id, d.file_name]),
    );
    const file = (id: string) => names.get(id) as string;
    const reads = async (id: string) =>
      (await must(office.db.from("document").select("id").eq("id", id))).length === 1;
    expect(await reads(ccap)).toBe(false);

    await signIn(page, locale, owner);
    await page.goto(`/projects/${projectId}/contract`);
    await expect(page.getByLabel(t("language.label")).first()).toBeEnabled();
    const row = (id: string) => page.getByRole("row").filter({ hasText: file(id) });
    const toggle = (id: string) =>
      page
        .getByRole("button", { name: t("contract.corrections.openFor", { file: file(id) }) })
        .click();
    const panel = page.getByTestId("piece-corrections");
    const reason = (form: string, text: string) =>
      panel
        .getByTestId(`correction-${form}`)
        .getByLabel(t("contract.corrections.reason"))
        .fill(text);

    // 1. The kind: a CCAP that is a technical note, which the design office of lot A will read.
    await toggle(ccap);
    const kind = panel.getByTestId("correction-kind");
    await kind.getByLabel(t("contract.kind")).selectOption("technical_note");
    await reason("kind", "Imported as the wrong kind");
    await kind.getByRole("button", { name: t("contract.corrections.kindSubmit") }).click();
    await expect(panel.getByRole("status")).toContainText(
      t("contract.corrections.kindExposure", { parties: "BE Exemple" }),
    );
    expect(await reads(ccap)).toBe(false);
    await panel
      .getByRole("button", { name: t("contract.corrections.kindExposureConfirm") })
      .click();
    await expect(row(ccap)).toContainText(t("pieceKinds.technical_note"));
    expect(await reads(ccap)).toBe(true);

    // 2. Out of the baseline with its reason, then back.
    await reason("withdraw", "Not part of the signed set");
    await panel
      .getByTestId("correction-withdraw")
      .getByRole("button", { name: t("contract.corrections.withdrawSubmit") })
      .click();
    await expect(row(ccap).getByTestId("piece-withdrawn")).toContainText(
      t("contract.corrections.because", { reason: "Not part of the signed set" }),
    );
    await reason("put-back", "Signed after all");
    await panel
      .getByTestId("correction-put-back")
      .getByRole("button", { name: t("contract.corrections.putBackSubmit") })
      .click();
    await expect(row(ccap).getByTestId("piece-withdrawn")).toHaveCount(0);
    await toggle(ccap);
    await expect(panel).toHaveCount(0);

    // 3. A later index replaces the earlier one, which is then detached from its work package.
    await toggle(earlier);
    const replace = panel.getByTestId("correction-replace");
    await replace
      .getByLabel(t("contract.corrections.replaceBy"))
      .selectOption({ label: file(later) });
    await replace.getByRole("button", { name: t("contract.corrections.replaceSubmit") }).click();
    await expect(row(earlier).getByTestId("piece-withdrawn")).toContainText(
      t("contract.corrections.replacedBy", { file: file(later) }),
    );
    const detach = panel.getByTestId("correction-detach");
    await detach.getByLabel(t("contract.corrections.detachFrom")).selectOption({ label: "A" });
    await reason("detach", "Linked to the wrong work package");
    await detach.getByRole("button", { name: t("contract.corrections.detachSubmit") }).click();
    await expect(panel.getByRole("status")).toContainText(t("contract.corrections.confirmCommon"));
    await panel
      .getByRole("button", { name: t("contract.corrections.confirmCommonSubmit") })
      .click();
    await expect(row(earlier)).toContainText(t("contract.common"));
    await expect(detach).toHaveCount(0);
    expect(await reads(earlier)).toBe(false);

    // 4. The trade of a work package.
    await page
      .getByRole("button", { name: t("contract.corrections.trade", { code: "B" }) })
      .click();
    const trade = page.getByTestId("correction-trade");
    await trade.getByLabel(t("contract.trade")).selectOption("piping");
    await trade.getByLabel(t("contract.corrections.reason")).fill("Entered as the wrong trade");
    await trade.getByRole("button", { name: t("contract.corrections.tradeSubmit") }).click();
    await expect(page.getByRole("row").filter({ hasText: "Lot B" })).toContainText(
      t("trades.piping"),
    );
    await expect(trade).toHaveCount(0);
  });
}
