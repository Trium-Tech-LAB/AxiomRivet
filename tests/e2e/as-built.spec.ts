import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, type Page, test } from "@playwright/test";
import { type Locale, translate } from "../../src/i18n";
import { en, type Messages } from "../../src/i18n/en";
import { fr } from "../../src/i18n/fr";
import { importExecutionFile } from "../../src/lib/execution/import.server";
import { settleInventory } from "../db/deposit-setup";
import type { newUser } from "../db/helpers";
import { deposit, importReturn, must, newEntry, registerTeam } from "../db/register-setup";
import { NOTE_PDF } from "../fixtures/calc-notes";
import { passSecondFactor } from "./second-factor";

// R45: the as-built index lists the validated revision with its code and file, the rest apart;
// the index exports as a workbook and the files as an archive, in both languages. Fabricated
// codes only.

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
  test(`as-built index: validated revisions, the rest apart, export and archive (${locale})`, async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const t = await registerTeam();
    const wp = await must(
      t.owner.db.rpc("create_work_package", {
        p_project_id: t.projectId,
        p_code: "07",
        p_name: "CVC",
        p_trade: "hvac",
      }),
    );
    await must(
      t.owner.db
        .from("review_code_meaning")
        .insert([{ project_id: t.projectId, code: "VSO", meaning: "accepted" }])
        .select("id"),
    );
    const accepted = await newEntry(t.owner.db, t.projectId, "07-NDC-001", { work_package_id: wp });
    // A calculation note's index is verified once its file is read and inventoried.
    await deposit(t, accepted, "A", undefined, async () => {
      const imported = await importExecutionFile(
        t.owner.db,
        t.projectId,
        {
          name: NOTE_PDF.file,
          type: "",
          bytes: new Uint8Array(
            readFileSync(
              fileURLToPath(new URL(`../fixtures/files/${NOTE_PDF.file}`, import.meta.url)),
            ),
          ),
        },
        { entryId: accepted, index: "A" },
      );
      if (!imported.ok) throw new Error(imported.error);
      await settleInventory(t.checker.db, imported.documentId);
    });
    await importReturn(t.owner.db, t.projectId, "07-NDC-001", "A", "VSO", []);
    await newEntry(t.owner.db, t.projectId, "07-PLN-002", { work_package_id: wp });

    await signIn(page, locale, c, t.owner);
    await page.goto(`/projects/${t.projectId}/as-built`);
    await expect(page.getByLabel(c.language.label)).toBeEnabled();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(c.asBuilt.title);

    const line = page.getByTestId("as-built-line");
    await expect(line).toHaveCount(1);
    await expect(line).toContainText("07-NDC-001");
    await expect(line).toContainText("VSO");
    await expect(line).toContainText(NOTE_PDF.file);
    await expect(line).toContainText(c.asBuilt.basis.review_code);
    const apart = page.getByTestId("as-built-apart-line");
    await expect(apart).toHaveCount(1);
    await expect(apart).toContainText("07-PLN-002");
    await expect(apart).toContainText(c.register.statuses.to_do);

    const sheet = page.waitForEvent("download");
    await page.getByRole("button", { name: c.asBuilt.export.button }).click();
    expect((await sheet).suggestedFilename()).toBe(`${c.asBuilt.export.fileName}.xlsx`);

    const archive = page.waitForEvent("download");
    await page.getByRole("button", { name: c.asBuilt.archive.button }).click();
    expect((await archive).suggestedFilename()).toBe(`${c.asBuilt.export.fileName}.zip`);
    await expect(page.getByTestId("as-built-archive")).toHaveText(
      translate(locale, "asBuilt.archive.done", { count: 1 }),
    );
  });
}
