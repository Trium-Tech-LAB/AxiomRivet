import { randomUUID } from "node:crypto";
import { expect, type Page, test } from "@playwright/test";
import ExcelJS from "exceljs";
import { en, type Messages } from "../../src/i18n/en";
import { fr } from "../../src/i18n/fr";
import { newUser } from "../db/helpers";
import { event, importReturn, newEntry, TODAY } from "../db/register-setup";
import { expandMenu } from "./menu";
import { passSecondFactor } from "./second-factor";

// R12b: our checker returns an index with its cause, we do not accept a remark of the project
// manager with its cause; both appear under "Refusals", filtered by cause and by document, and the
// export holds exactly the filtered rows.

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

for (const [locale, c] of [
  ["en", en],
  ["fr", fr],
] as const) {
  test(`refusals: a returned index and a remark not accepted, filtered and exported (${locale})`, async ({
    page,
  }) => {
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
    // One note awaiting its verification, one at the client with a remark we answer.
    const note = await newEntry(owner.db, projectId, "NDC-RF-01");
    await ok(event(owner.db, note, "drafted", { index: "A" }));
    const plan = await newEntry(owner.db, projectId, "PLN-RF-02", { kind: "drawing" });
    for (const [db, kind, extra] of [
      [owner.db, "drafted", { index: "B" }],
      [checker.db, "verified", {}],
      [approver.db, "approved", {}],
      [owner.db, "deposited", { on: TODAY }],
    ] as const)
      await ok(event(db, plan, kind, extra));
    const doc = await importReturn(owner.db, projectId, "PLN-RF-02", "B", "VAO", [
      "Ajouter un caisson en toiture.",
    ]);
    const { data: remarks } = await owner.db.from("comment").select("id").eq("document_id", doc);
    await ok(
      owner.db.rpc("sort_remarks", {
        p_comment_ids: (remarks ?? []).map((r) => r.id),
        p_action: "reply_only",
      }),
    );

    // The checker returns the note's index A with its cause.
    await signIn(page, locale, c, checker);
    await page.goto(`/projects/${projectId}/register?entry=${note}`);
    // Typed before hydration, a controlled field would be emptied by it.
    await page.waitForLoadState("networkidle");
    await page
      .getByLabel(c.refusals.columns.cause)
      .selectOption({ label: c.refusals.causes.calculation_to_redo });
    await page.getByLabel(c.register.actions.reason).fill("Bilan des débits");
    await page.getByRole("button", { name: c.register.actions.returnIt }).click();
    await expect(page.getByTestId("cause")).toHaveText(c.refusals.causes.calculation_to_redo);

    // We do not accept the project manager's remark on the plan.
    await signIn(page, locale, c, owner);
    await page.goto(`/projects/${projectId}/register?entry=${plan}`);
    await page.waitForLoadState("networkidle");
    const remark = page.getByTestId("remark");
    await remark.getByText(c.refusals.notAccepted).click();
    await remark
      .getByLabel(c.refusals.columns.cause)
      .selectOption({ label: c.refusals.causes.outside_contract });
    await remark.getByLabel(c.refusals.columns.note).fill("Hors CCTP");
    await remark.getByRole("button", { name: c.refusals.record }).click();
    await expect(remark.getByTestId("not-accepted")).toContainText(
      c.refusals.causes.outside_contract,
    );

    // Both kinds in one list, from the menu.
    await expandMenu(page, { name: c.refusals.open });
    await page.getByRole("link", { name: c.refusals.open }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(c.refusals.title);
    await page.waitForLoadState("networkidle");
    const rows = page.getByTestId("refusal");
    await expect(rows).toHaveCount(2);
    await page
      .getByLabel(c.refusals.columns.cause)
      .selectOption({ label: c.refusals.causes.outside_contract });
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText("Ajouter un caisson en toiture.");
    await expect(rows.first().getByTestId("refusal-index")).toHaveText("B");
    await page.getByRole("link", { name: c.refusals.clear }).click();
    await expect(rows).toHaveCount(2);
    await page
      .getByLabel(c.refusals.columns.document, { exact: true })
      .selectOption({ label: "Note NDC-RF-01 · NDC-RF-01" });
    await expect(rows).toHaveCount(1);
    await expect(rows.first().getByTestId("refusal-cause")).toHaveText(
      c.refusals.causes.calculation_to_redo,
    );

    // The export holds exactly the filtered row.
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: c.refusals.export.button }).click();
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(await (await download).path());
    const sheet = workbook.worksheets[0];
    expect(sheet?.rowCount).toBe(2);
    expect(sheet?.getRow(2).getCell(3).text).toBe(c.refusals.causes.calculation_to_redo);
    expect(sheet?.getRow(2).getCell(6).text).toBe("NDC-RF-01");

    // The line opens the document at its index.
    await rows.first().getByRole("link", { name: c.refusals.show }).click();
    await expect(page.getByTestId("entry-NDC-RF-01")).toBeVisible();
    await expect(page.getByTestId("our-return")).toContainText("Bilan des débits");
  });
}
