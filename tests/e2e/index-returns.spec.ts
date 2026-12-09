import { randomUUID } from "node:crypto";
import { expect, type Page, test } from "@playwright/test";
import { translatePlural } from "../../src/i18n";
import { en, type Messages } from "../../src/i18n/en";
import { fr } from "../../src/i18n/fr";
import { newUser, storedAt } from "../db/helpers";
import { deposit, must, newEntry, TODAY } from "../db/register-setup";
import { expandMenu } from "./menu";
import { passSecondFactor } from "./second-factor";

// Audit lot 4b, part 2 (J11): an index returned by two files shows both, says which one decides,
// lists the remarks of both with their file, and offers to add another returned file.

async function start(page: Page, locale: "en" | "fr", c: Messages) {
  const owner = await newUser();
  await page.context().clearCookies();
  await page.goto("/login");
  await expect(page.getByLabel(en.language.label)).toBeEnabled();
  await page.getByLabel(en.language.label).selectOption(locale);
  await expect(page.getByLabel(c.language.label)).toBeEnabled();
  await page.getByLabel(c.auth.email).fill(owner.email);
  await page.getByLabel(c.auth.password).fill(owner.password);
  await page.getByRole("button", { name: c.auth.signIn, exact: true }).click();
  await passSecondFactor(page, locale, owner.secret);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(c.projects.title);
  await page.getByLabel(c.projects.name).fill(`E2E ${randomUUID().slice(0, 8)}`);
  await page.getByRole("button", { name: c.projects.create }).click();
  await expandMenu(page, { name: c.register.open });
  await expect(page.getByRole("link", { name: c.register.open })).toBeVisible();
  const projectId = /projects\/([0-9a-f-]{36})/.exec(page.url())?.[1] ?? "";
  return { projectId, owner };
}

for (const [locale, c] of [
  ["en", en],
  ["fr", fr],
] as const) {
  test(`an index returned by two files: both listed, the file received last decides (${locale})`, async ({
    page,
  }) => {
    test.setTimeout(240_000);
    const { projectId, owner } = await start(page, locale, c);
    const [checker, approver] = await Promise.all([newUser(), newUser()]);
    for (const [who, role] of [
      [checker, "checker"],
      [approver, "approver"],
    ] as const)
      await must(
        owner.db.rpc("grant_role", { p_project_id: projectId, p_email: who.email, p_role: role }),
      );
    for (const [code, meaning] of [
      ["VSO", "accepted"],
      ["REF", "refused"],
    ] as const)
      await must(
        owner.db
          .from("review_code_meaning")
          .insert({ project_id: projectId, code, meaning })
          .select("id"),
      );
    const entryId = await newEntry(owner.db, projectId, "MET-010", { kind: "method_statement" });
    await deposit({ owner, checker, approver }, entryId, "A");
    const returned = (fileName: string, code: string, remarks: string[]) =>
      must(
        owner.db.rpc("import_review_return", {
          p_project_id: projectId,
          p_file_name: fileName,
          ...storedAt(projectId),
          p_source_entry_count: remarks.length,
          p_skipped_entries: [],
          p_comments: remarks.map((text, i) => ({
            ordinal: i + 1,
            anchor: { kind: "cell", sheet: "Visa", cell: `C${i + 3}` },
            original_text: text,
          })),
          p_document_code: "MET-010",
          p_revision: "A",
          p_review_code: code,
          p_returned_on: TODAY,
          p_type: "review_sheet",
        }),
      );
    await returned("visa-bureau-de-controle.xlsx", "REF", ["Revoir le dimensionnement."]);

    const detail = page.getByRole("region", { name: c.register.detailLabel, exact: true });
    const open = async () => {
      await page.goto(`/projects/${projectId}/register?entry=${entryId}`);
      await expect(detail).toBeVisible();
    };
    await open();
    const files = detail.getByTestId("index-returns");
    await expect(files.getByRole("heading")).toHaveText(
      translatePlural(locale, "register.indexReturns.title", 1),
    );
    await expect(files.getByTestId("index-return")).toHaveCount(1);
    await expect(files.getByTestId("index-return-deciding")).toHaveCount(0);
    await expect(detail.getByTestId("remark-file")).toHaveCount(0);
    await expect(files.getByText(c.register.indexReturns.add)).toBeVisible();

    // A second reviewer accepts the same index afterwards, with two remarks: its file decides.
    await returned("visa-architecte.xlsx", "VSO", [
      "Compléter le cartouche.",
      "Préciser le levage.",
    ]);
    await open();
    await expect(files.getByRole("heading")).toHaveText(
      translatePlural(locale, "register.indexReturns.title", 2),
    );
    await expect(files.getByTestId("index-return")).toHaveCount(2);
    await expect(files.getByTestId("index-return").nth(0)).toContainText(
      "visa-bureau-de-controle.xlsx",
    );
    await expect(files.getByTestId("index-return").nth(0)).toContainText(
      c.register.indexReturns.code.replace("{code}", "REF"),
    );
    await expect(
      files.getByTestId("index-return").nth(0).getByTestId("index-return-deciding"),
    ).toHaveCount(0);
    const deciding = files.getByTestId("index-return").nth(1);
    await expect(deciding).toContainText("visa-architecte.xlsx");
    await expect(deciding).toContainText(c.register.indexReturns.code.replace("{code}", "VSO"));
    await expect(deciding.getByTestId("index-return-deciding")).toHaveText(
      c.register.indexReturns.deciding,
    );
    await expect(files).toContainText(c.register.indexReturns.rule);
    await expect(detail.getByTestId("remark")).toHaveCount(3);
    await expect(detail.getByTestId("remark-file")).toHaveText([
      c.register.indexReturns.from.replace("{file}", "visa-bureau-de-controle.xlsx"),
      c.register.indexReturns.from.replace("{file}", "visa-architecte.xlsx"),
      c.register.indexReturns.from.replace("{file}", "visa-architecte.xlsx"),
    ]);
  });
}
