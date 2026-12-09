import { randomUUID } from "node:crypto";
import { expect, type Page, test } from "@playwright/test";
import { translatePlural } from "../../src/i18n";
import { en, type Messages } from "../../src/i18n/en";
import { fr } from "../../src/i18n/fr";
import { newUser, storedAt } from "../db/helpers";
import { deposit, must, newEntry, TODAY } from "../db/register-setup";
import { expandMenu } from "./menu";
import { passSecondFactor } from "./second-factor";

// Audit lot 4b (J11): a sheet returned for two documents shows each entry the remarks its return
// holds, names the ones kept there without being about it, and counts the others of the file.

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
  test(`a sheet returned for two documents: each entry its own remarks, the others counted (${locale})`, async ({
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
    const entries: Record<string, string> = {};
    for (const code of ["MET-001", "MET-002"]) {
      entries[code] = await newEntry(owner.db, projectId, code, { kind: "method_statement" });
      await deposit({ owner, checker, approver }, entries[code] ?? "", "A");
    }
    const remarks: [string, string | null][] = [
      ["Compléter le cartouche.", null],
      ["Reprendre le phasage.", "MET-001"],
      ["Préciser le levage.", "MET-002"],
      ["Document non reçu.", "MET-009"],
      ["Indice à confirmer.", "MET-009"],
    ];
    const sheet = await must(
      owner.db.rpc("import_review_return", {
        p_project_id: projectId,
        p_file_name: "visa-methodes.xlsx",
        ...storedAt(projectId),
        p_source_entry_count: remarks.length,
        p_skipped_entries: [],
        p_comments: remarks.map(([text, reviewed], i) => ({
          ordinal: i + 1,
          anchor: { kind: "cell", sheet: "Visa", cell: `C${i + 3}` },
          original_text: text,
          reviewed_document: reviewed,
        })),
        p_document_code: "MET-001",
        p_revision: "A",
        p_review_code: "VAO",
        p_returned_on: TODAY,
        p_type: "review_sheet",
      }),
    );
    await must(
      owner.db.rpc("attach_review_return", {
        p_document_id: sheet,
        p_document_code: "MET-002",
        p_revision: "A",
        p_review_code: "VAO",
        p_returned_on: TODAY,
      }),
    );

    const detail = page.getByRole("region", { name: c.register.detailLabel, exact: true });
    const open = async (code: string) => {
      await page.goto(`/projects/${projectId}/register?entry=${entries[code]}`);
      await expect(detail).toBeVisible();
    };
    await open("MET-001");
    await expect(detail.getByTestId("remark")).toHaveCount(4);
    await expect(detail.getByTestId("remark").first()).toContainText("Compléter le cartouche.");
    await expect(detail.getByTestId("remark-names")).toHaveText([
      c.register.otherRemarks.names.replace("{document}", "MET-009"),
      c.register.otherRemarks.names.replace("{document}", "MET-009"),
    ]);
    await expect(detail.getByTestId("other-remarks-elsewhere")).toHaveText(
      translatePlural(locale, "register.otherRemarks.elsewhere", 1),
    );
    await expect(detail.getByTestId("other-remarks-with-first")).toHaveCount(0);

    await open("MET-002");
    await expect(detail.getByTestId("remark")).toHaveCount(1);
    await expect(detail.getByTestId("remark")).toContainText("Préciser le levage.");
    await expect(detail.getByTestId("remark-names")).toHaveCount(0);
    await expect(detail.getByTestId("other-remarks-elsewhere")).toHaveText(
      translatePlural(locale, "register.otherRemarks.elsewhere", 1),
    );
    await expect(detail.getByTestId("other-remarks-with-first")).toHaveText(
      translatePlural(locale, "register.otherRemarks.withFirst", 3),
    );
  });
}
