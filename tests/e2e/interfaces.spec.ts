import { expect, type Page, test } from "@playwright/test";
import { type Locale, translate } from "../../src/i18n";
import { findBannedWords } from "../../src/i18n/banned-words";
import { en, type Messages } from "../../src/i18n/en";
import { fr } from "../../src/i18n/fr";
import type { newUser } from "../db/helpers";
import { INTERFACE_TEXT, interfaceProject } from "../db/interfaces-setup";
import { importReturn } from "../db/register-setup";
import { passSecondFactor } from "./second-factor";

// R38: interfaces proposed from two fabricated CCTPs, merged and validated by a person, flagged as
// an overlap with both citations, then recorded as agreed.

test.skip(process.env.E2E_BASE_URL !== undefined, "seeds accounts and reads the local database");

type User = Awaited<ReturnType<typeof newUser>>;

async function signIn(page: Page, locale: Locale, c: Messages, who: User) {
  await page.context().clearCookies();
  await page.goto("/login");
  await expect(page.getByLabel(en.language.label)).toBeEnabled();
  await page.getByLabel(en.language.label).selectOption(locale);
  await expect(page.getByLabel(c.language.label)).toBeEnabled();
  await page.getByLabel(c.auth.email).fill(who.email);
  await page.getByLabel(c.auth.password).fill(who.password);
  await page.getByRole("button", { name: c.auth.signIn, exact: true }).click();
  await passSecondFactor(page, locale, who.secret);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(c.projects.title);
}

for (const [locale, c] of [
  ["en", en],
  ["fr", fr],
] as const) {
  test(`interfaces: propose, merge, flag, agree (${locale})`, async ({ page }) => {
    test.setTimeout(180_000);
    const t = (key: Parameters<typeof translate>[1], values?: Record<string, string | number>) =>
      translate(locale, key, values);
    const p = await interfaceProject();
    await signIn(page, locale, c, p.owner);
    await page.goto(`/projects/${p.projectId}/interfaces`);
    await expect(page.getByLabel(c.language.label)).toBeEnabled();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(c.interfaces.title);
    // R44: an account reading every package coordinates them all.
    await expect(
      page.getByRole("heading", { level: 2, name: c.interfaces.matrix.headingAll }),
    ).toBeVisible();
    const main = page.getByRole("main");

    // The model (simulated) reads the two passages; nothing is validated.
    await main.getByRole("button", { name: c.interfaces.run.button }).click();
    await expect(page.getByTestId("interfaces-run")).toHaveText(
      t("interfaces.run.done", { proposed: 2, examined: 2, refused: 0, remaining: 0 }),
    );
    const cell = page.getByTestId("interfaces-cell-07-12");
    await expect(cell).toHaveText("0 + 2");
    await cell.click();
    const items = page.getByTestId("interface-item");
    await expect(items).toHaveCount(2);
    await expect(items.first().getByTestId("interface-indicative")).toHaveText(
      c.validation.featureIndicative,
    );

    // A person merges them: the first item cites both passages, the other is rejected.
    // Each card also offers the other card's passage: find a card by its own subject.
    const bySubject = (text: string) =>
      page
        .getByTestId("interface-item")
        .filter({ has: page.getByTestId("interface-subject").getByText(text, { exact: true }) });
    const own = bySubject(INTERFACE_TEXT.own);
    await own.getByLabel(INTERFACE_TEXT.other).check();
    await own.getByRole("button", { name: c.interfaces.decide.validate }).click();
    await expect(own.getByTestId("interface-status")).toHaveText(c.interfaces.states.to_agree);
    await bySubject(INTERFACE_TEXT.other)
      .getByRole("button", { name: c.interfaces.decide.reject })
      .click();

    const merged = page.getByTestId("interface-item");
    await expect(merged).toHaveCount(1);
    await expect(page.getByTestId("interfaces-cell-07-12")).toHaveText("1 ?");
    const flag = merged.getByTestId("interface-flag-overlap");
    await expect(flag).toContainText(t("interfaces.flag.overlap", { codes: "07, 12" }));
    await expect(flag).toContainText(INTERFACE_TEXT.own);
    await expect(flag).toContainText(INTERFACE_TEXT.other);

    // Where it stands, recorded by a person.
    await merged.getByLabel(c.interfaces.follow.status).selectOption("agreed");
    await merged.getByRole("button", { name: c.interfaces.follow.record }).click();
    await expect(merged.getByTestId("interface-status")).toHaveText(c.interfaces.states.agreed);
    const status = await p.owner.db.from("interface_status").select("status, decided_by");
    expect(status.data).toEqual([{ status: "agreed", decided_by: p.owner.userId }]);

    // No verdict word in what the screen itself writes (quoted passages left out).
    let text = (await main.textContent()) ?? "";
    for (const quoted of Object.values(INTERFACE_TEXT)) text = text.split(quoted).join(" ");
    expect(findBannedWords(text)).toEqual([]);
  });

  test(`interfaces: record one by hand from a passage, link a remark (${locale})`, async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const p = await interfaceProject();
    const remark =
      "Preciser qui alimente les ventilateurs de desenfumage, en coordination avec le lot 12.";
    await importReturn(p.owner.db, p.projectId, "07-NDC-001", "A", "VAO", [remark]);
    await signIn(page, locale, c, p.owner);

    // From the search: a passage of the CCTP of package 12, no model involved.
    await page.goto(`/projects/${p.projectId}/search?q=raccordement`);
    await expect(page.getByLabel(c.language.label)).toBeEnabled();
    const hit = page.getByRole("listitem").filter({ hasText: "du lot 07 est a la charge" });
    await hit.getByRole("link", { name: c.interfaces.fromSearch }).click();
    const form = page.getByTestId("interfaces-new-item");
    await expect(form).toBeVisible();
    await expect(page.getByLabel(c.language.label)).toBeEnabled();
    await form
      .getByLabel(c.interfaces.create.sideA)
      .selectOption({ label: "07 Ventilation desenfumage" });
    await form
      .getByLabel(c.interfaces.create.sideB)
      .selectOption({ label: "12 Electricite courants forts" });
    await form
      .getByLabel(c.interfaces.subject, { exact: true })
      .fill("Alimentation des ventilateurs");
    // A passage that is not an exact quotation is refused by the database.
    const passage = form.locator("#new-item-passage");
    await expect(
      form.getByText(c.interfaces.create.passage.split("{file}")[0] as string),
    ).toBeVisible();
    await passage.fill("Le raccordement est a la charge du lot 07.");
    await form.getByRole("button", { name: c.interfaces.create.record }).click();
    await expect(form.getByRole("alert")).toBeVisible();
    await passage.fill("Le raccordement electrique des ventilateurs de desenfumage du lot 07");
    await form
      .getByLabel(c.interfaces.decide.assigns)
      .selectOption({ label: translate(locale, "interfaces.item.assigns", { code: "12" }) });
    await form.getByRole("button", { name: c.interfaces.create.record }).click();
    await expect(form).toHaveCount(0);

    const cell = page.getByTestId("interfaces-cell-07-12");
    await expect(cell).toHaveText("1");
    await cell.click();
    const item = page.getByTestId("interface-item");
    await expect(item).toHaveCount(1);
    await expect(item.getByTestId("interface-subject")).toHaveText("Alimentation des ventilateurs");
    await expect(item.getByTestId("interface-status")).toHaveText(c.interfaces.states.to_agree);
    const versions = await p.owner.db
      .from("interface_item_version")
      .select("review, origin, decided_by");
    expect(versions.data).toEqual([
      { review: "validated", origin: "human", decided_by: p.owner.userId },
    ]);

    // A remark of the project, found by words of its text, linked then unlinked.
    await item.getByLabel(c.interfaces.remarks.label).fill("alimente les ventilateurs");
    await item.getByRole("button", { name: c.interfaces.remarks.find }).click();
    const results = item.getByTestId("interface-remark-results");
    await expect(results).toContainText(remark);
    await results.getByRole("button", { name: c.interfaces.links.add }).click();
    const links = item.getByTestId("interface-links");
    await expect(links).toContainText(`${c.interfaces.links.kinds.comment}: ${remark}`);
    await links.getByRole("button", { name: c.interfaces.links.removeShort }).click();
    await expect(item.getByTestId("interface-links")).toHaveCount(0);
    const rows = await p.owner.db.from("interface_link").select("linked, decided_by").order("seq");
    expect(rows.data).toEqual([
      { linked: true, decided_by: p.owner.userId },
      { linked: false, decided_by: p.owner.userId },
    ]);
  });
}
