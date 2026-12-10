import { randomUUID } from "node:crypto";
import { expect, type Page, test } from "@playwright/test";
import { type Locale, translate } from "../../src/i18n";
import { piece } from "../db/access-setup";
import { newUser } from "../db/helpers";
import { must, newEntry, TODAY } from "../db/register-setup";
import { issuedLink, join } from "./join";
import { expandMenu } from "./menu";
import { passSecondFactor } from "./second-factor";

// R13: create the party → invite its account (link copied) → send an order with a package →
// the office acknowledges it → a piece of the package is revised → both sides see the alert.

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

const inDays = (days: number) => {
  const d = new Date(`${TODAY}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

for (const locale of ["en", "fr"] as const) {
  test(`an order reaches the design office, which acknowledges it, and a revised piece alerts both sides (${locale})`, async ({
    page,
    context,
  }) => {
    test.setTimeout(360_000);
    const t = (key: Parameters<typeof translate>[1], values?: Record<string, string | number>) =>
      translate(locale, key, values);
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);

    // A project with work package DES, its CCTP and one deliverable of DES.
    const owner = await newUser();
    const projectName = `E2E ${randomUUID().slice(0, 8)}`;
    const { id: projectId } = await must(
      owner.db.from("project").insert({ name: projectName }).select("id").single(),
    );
    const wp = await must(
      owner.db.rpc("create_work_package", {
        p_project_id: projectId,
        p_code: "DES",
        p_name: "Smoke",
        p_trade: "smoke_control",
      }),
    );
    const cctp = await piece(owner.db, projectId, "cctp", [wp], "Objet du lot.");
    const fileName = async (id: string) =>
      (await must(owner.db.from("document").select("file_name").eq("id", id).single())).file_name;
    const cctpName = await fileName(cctp);
    const entryId = await newEntry(owner.db, projectId, "NDC-DES-01", { work_package_id: wp });

    // The party, and its account invited with DES: the link is copied, or e-mailed when the server
    // sends e-mail.
    await signIn(page, locale, owner);
    await page.goto(`/projects/${projectId}/parties`);
    await page.waitForLoadState("networkidle");
    const office = `BE Exemple ${randomUUID().slice(0, 4)}`;
    await page.getByLabel(t("parties.newParty")).fill(office);
    await page.getByRole("button", { name: t("parties.create") }).click();
    const card = page.getByRole("region", { name: office });
    const email = `e2e-${randomUUID()}@example.test`;
    await card.getByLabel(t("parties.email")).fill(email);
    await card.getByLabel("DES Smoke").check();
    await card.getByRole("button", { name: t("parties.review") }).click();
    const list = card.getByRole("region", { name: t("parties.activation.title") });
    await expect(list.getByText(cctpName)).toBeVisible();
    await list.getByRole("button", { name: t("parties.activation.confirm") }).click();
    const { link, mail } = await issuedLink(card, locale, email);
    if (!mail) {
      await card.getByRole("button", { name: t("parties.link.copy") }).click();
      await expect(card.getByRole("button", { name: t("parties.link.copied") })).toBeVisible();
      expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/\/join\?token=/);
    }

    // The invitation grants nothing until accepted (R31): the office's account opens it and joins
    // the project, whose work package it now holds, before anything is ordered from it.
    const { secret, password } = await join(page, locale, link);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("office.title"));
    await signIn(page, locale, owner);

    // The office produces the deliverable.
    await page.goto(`/projects/${projectId}/register?entry=${entryId}`);
    await page.waitForLoadState("networkidle");
    await page.getByText(t("register.more"), { exact: true }).click();
    await page.getByLabel(t("register.office.producedBy")).selectOption({ label: office });
    page.once("dialog", (dialog) => void dialog.accept());
    await page.getByRole("button", { name: t("register.office.assign") }).click();
    await expect(page.getByLabel(t("register.office.producedBy"))).toHaveValue(/.+/);

    // We send the order: the deliverable due in three weeks, the CCTP as its package.
    await expandMenu(page, { name: t("orders.open"), exact: true });
    await page.getByRole("link", { name: t("orders.open"), exact: true }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("orders.title"));
    await page.waitForLoadState("networkidle");
    await page.getByRole("button", { name: t("orders.new") }).click();
    const form = page.getByRole("form", { name: t("orders.new") });
    await form.getByLabel(t("orders.party"), { exact: true }).selectOption({ label: office });
    const entryLabel = "NDC-DES-01 Note NDC-DES-01";
    await form.getByLabel(entryLabel, { exact: true }).check();
    await form.getByLabel(t("orders.due", { code: entryLabel })).fill(inDays(21));
    await form.getByLabel(cctpName).check();
    await form.getByLabel(t("orders.instructions")).fill("Note de désenfumage, hypothèses citées.");
    await form.getByLabel(t("orders.formatLabels.dwg")).check();
    await expect(form.getByLabel(t("orders.formatLabels.pdf_text_layer"))).toBeChecked();
    await form.getByLabel(t("orders.clause")).check();
    await form.getByRole("button", { name: t("orders.send") }).click();
    const ours = page.getByRole("article", {
      name: `${t("orders.number", { number: 1 })} · ${office}`,
    });
    await expect(ours.getByTestId("order-piece")).toContainText(cctpName);
    await expect(ours.getByTestId("ack")).toHaveText(t("orders.waiting"));

    // The office's account sees its order on its view.
    await signIn(page, locale, { email, password, secret });
    await page.getByRole("link", { name: projectName }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("office.title"));
    await page.waitForLoadState("networkidle");
    const theirs = page.getByRole("article", { name: t("orders.number", { number: 1 }) });
    await expect(theirs.getByTestId("order-entry")).toContainText("NDC-DES-01");
    await expect(theirs.getByTestId("order-piece")).toContainText(cctpName);
    await theirs.getByRole("button", { name: t("office.accept") }).click();
    await expect(theirs.getByTestId("clause")).toHaveText(t("orders.clauseStates.accepted"));
    await theirs.getByRole("button", { name: t("office.acknowledge") }).click();
    await expect(theirs.getByTestId("ack")).toContainText(
      t("orders.acknowledged", { date: "" }).trim(),
    );
    // The clause accepted, its deposit asks for the hours spent.
    await expect(
      page.getByRole("article", { name: "Note NDC-DES-01" }).getByLabel(t("office.hours")),
    ).toBeVisible();

    // A new revision of the CCTP is imported; we record it against the packaged one.
    const revised = await piece(owner.db, projectId, "cctp", [], "Objet du lot, indice B.");
    expect(
      (
        await owner.db.rpc("link_document_work_package", {
          p_document_id: revised,
          p_work_package_id: wp,
          p_confirm_external: true,
        })
      ).error,
    ).toBeNull();
    const revisedName = await fileName(revised);
    await signIn(page, locale, owner);
    await page.goto(`/projects/${projectId}/orders`);
    await page.waitForLoadState("networkidle");
    await expect(ours.getByTestId("ack")).toContainText(
      t("orders.acknowledged", { date: "" }).trim(),
    );
    await expect(ours.getByTestId("clause")).toHaveText(t("orders.clauseStates.accepted"));
    await ours
      .getByLabel(t("orders.newRevision", { piece: cctpName }))
      .selectOption({ label: revisedName });
    await ours.getByRole("button", { name: t("orders.record") }).click();
    const alert = t("orders.changed", { piece: cctpName });
    await expect(ours.getByTestId("order-changed")).toHaveText(alert);
    // Nothing was resent: the package is the one that was sent.
    await expect(ours.getByTestId("order-piece")).toHaveCount(1);

    // The office sees the same alert, naming the piece it was sent.
    await signIn(page, locale, { email, password, secret });
    await page.getByRole("link", { name: projectName }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("office.title"));
    await expect(theirs.getByTestId("order-changed")).toHaveText(alert);
    await expect(theirs.getByTestId("order-piece")).toHaveCount(1);
  });
}
