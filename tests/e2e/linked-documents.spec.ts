import { randomUUID } from "node:crypto";
import { expect, type Page, test } from "@playwright/test";
import { en, type Messages } from "../../src/i18n/en";
import { fr } from "../../src/i18n/fr";
import { importExecutionFile } from "../../src/lib/execution/import.server";
import { fixtureBytes, settleInventory } from "../db/deposit-setup";
import { newUser } from "../db/helpers";
import { event, importReturn, newEntry, TODAY } from "../db/register-setup";
import { NOTE_PDF } from "../fixtures/calc-notes";
import { expandMenu } from "./menu";
import { passSecondFactor } from "./second-factor";

// R12a: from the "Linked documents" menu entry, a person confirms a template's proposal and adds a
// link by hand; the note's deposited index flags the linked drawing, whose panel clears it; a
// remark on the note sorted to rework lists its possible impacts, kept by a person.

type Account = Awaited<ReturnType<typeof newUser>>;

async function signIn(page: Page, locale: "en" | "fr", c: Messages, who: Account) {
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

const ok = async (query: PromiseLike<{ error: { message: string } | null }>) =>
  expect((await query).error).toBeNull();

const fill = (text: string, values: Record<string, string>) =>
  text.replace(/\{(\w+)\}/g, (_, k: string) => values[k] ?? "");

for (const [locale, c] of [
  ["en", en],
  ["fr", fr],
] as const) {
  test(`linked documents: links, flags and possible impacts (${locale})`, async ({ page }) => {
    test.setTimeout(240_000);
    const [owner, checker, approver] = await Promise.all([newUser(), newUser(), newUser()]);
    const { data: project } = await owner.db
      .from("project")
      .insert({ name: `E2E ${randomUUID().slice(0, 8)}` })
      .select("id")
      .single();
    const projectId = project?.id ?? "";
    for (const [who, role] of [
      [checker, "checker"],
      [approver, "approver"],
    ] as const)
      await ok(
        owner.db.rpc("grant_role", { p_project_id: projectId, p_email: who.email, p_role: role }),
      );
    const note = await newEntry(owner.db, projectId, "NDC-LK-01");
    const drawing = async (code: string) =>
      (
        await owner.db
          .from("register_entry")
          .insert({ project_id: projectId, code, title: `Plan ${code}`, kind: "drawing" })
          .select("id")
          .single()
      ).data?.id ?? "";
    const schematic = await drawing("SCH-LK-01");
    await drawing("PLN-LK-02");

    // The menu entry, a chosen document, a template proposal confirmed, a link added by hand.
    await signIn(page, locale, c, owner);
    await page.goto(`/projects/${projectId}/register`);
    await expandMenu(page, { name: c.links.open });
    await page.getByRole("link", { name: c.links.open }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(c.links.title);
    await page.waitForLoadState("networkidle");
    await page
      .getByLabel(c.links.choose, { exact: true })
      .selectOption({ label: "NDC-LK-01 · Note NDC-LK-01" });
    const panel = page.getByTestId("links-panel");
    await expect(panel.getByTestId("link-proposal")).toHaveCount(2);
    await panel
      .getByTestId("link-proposal")
      .filter({ hasText: "SCH-LK-01" })
      .getByRole("button", { name: c.links.confirm })
      .click();
    await expect(panel.getByTestId("entry-link")).toHaveCount(1);
    await expect(panel.getByTestId("entry-link")).toContainText(c.links.kinds.sizes);
    await panel.getByLabel(c.links.kind).selectOption({ label: c.links.kinds.refers_to });
    await panel.getByLabel(c.links.target).selectOption({ label: "PLN-LK-02 · Plan PLN-LK-02" });
    await panel.getByRole("button", { name: c.links.submit }).click();
    await expect(panel.getByTestId("entry-link")).toHaveCount(2);
    await expect(panel.getByTestId("link-proposal")).toHaveCount(1);

    // The note's index A is deposited: the schematic's panel shows the flag until a person clears it.
    // A calculation note's index is verified once its file is read and inventoried.
    await ok(event(owner.db, note, "drafted", { index: "A" }));
    const read = await importExecutionFile(
      owner.db,
      projectId,
      { name: NOTE_PDF.file, type: "", bytes: fixtureBytes(NOTE_PDF.file) },
      { entryId: note, index: "A" },
    );
    if (!read.ok) throw new Error(read.error);
    await settleInventory(checker.db, read.documentId);
    for (const [db, kind, extra] of [
      [checker.db, "verified", {}],
      [approver.db, "approved", {}],
      [owner.db, "deposited", { on: TODAY }],
    ] as const)
      await ok(event(db, note, kind, extra));
    await page.goto(`/projects/${projectId}/register?entry=${schematic}`);
    await page.waitForLoadState("networkidle");
    const flag = page.getByTestId("entry-flag");
    await expect(flag).toContainText(
      fill(c.links.flag, { code: "NDC-LK-01", index: "A", kind: c.links.kinds.sizes }),
    );
    await page.getByTestId("entry-link").getByRole("link").click();
    await expect(page.getByTestId("links-panel")).toContainText("SCH-LK-01");
    await page.goto(`/projects/${projectId}/register?entry=${schematic}`);
    await page.waitForLoadState("networkidle");
    await flag.getByRole("button", { name: c.links.outcomes.checked }).click();
    await expect(flag).toHaveCount(0);
    await expect(page.getByTestId("links-panel")).toContainText(c.links.noFlags);

    // A remark on the note, sorted to rework, lists the two linked drawings; a person keeps one.
    const doc = await importReturn(owner.db, projectId, "NDC-LK-01", "A", "VAO", [
      "Revoir le débit.",
    ]);
    const { data: remarks } = await owner.db.from("comment").select("id").eq("document_id", doc);
    await ok(
      owner.db.rpc("sort_remarks", {
        p_comment_ids: (remarks ?? []).map((r) => r.id),
        p_action: "rework",
      }),
    );
    await page.goto(`/projects/${projectId}/register?entry=${note}`);
    await page.waitForLoadState("networkidle");
    const impacts = page.getByTestId("remark").getByTestId("possible-impact");
    await expect(impacts).toHaveCount(2);
    const first = impacts.filter({ hasText: "SCH-LK-01" });
    await first.getByRole("button", { name: c.register.sort.keep }).click();
    await expect(first.getByTestId("impact-decision")).toHaveText(c.register.sort.kept);
  });
}
