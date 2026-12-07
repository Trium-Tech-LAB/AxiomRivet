import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, type Page, test } from "@playwright/test";
import { zipSync } from "fflate";
import { en } from "../../src/i18n/en";
import { fr } from "../../src/i18n/fr";
import { addExternal } from "../db/access-setup";
import { newUser } from "../db/helpers";
import { newEntry } from "../db/register-setup";
import { NOTE_PDF } from "../fixtures/calc-notes";
import { CCTP_NUMBERED } from "../fixtures/expected";
import { passSecondFactor } from "./second-factor";

// The three blocking bugs of the independent audit of 1.2 (2026-12-06), on a project whose
// package CVC is held by an external design office, in French as the audit ran them:
// 1. a contract piece imported into that package (one by one, and in a .zip) failed silently;
// 2. a calculation note the office deposited was never read, and could still be verified;
// 3. the office read its own CCTP as out of the contract baseline.

type Account = Awaited<ReturnType<typeof newUser>>;
const c = fr;

const fixture = (name: string) =>
  readFileSync(fileURLToPath(new URL(`../fixtures/files/${name}`, import.meta.url)));

async function signIn(page: Page, who: Account) {
  await page.context().clearCookies();
  await page.goto("/login");
  await expect(page.getByLabel(en.language.label)).toBeEnabled();
  await page.getByLabel(en.language.label).selectOption("fr");
  await expect(page.getByLabel(c.language.label)).toBeEnabled();
  await page.getByLabel(c.auth.email).fill(who.email);
  await page.getByLabel(c.auth.password).fill(who.password);
  await page.getByRole("button", { name: c.auth.signIn, exact: true }).click();
  await passSecondFactor(page, "fr", who.secret);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(c.projects.title);
}

const must = <T>(r: { data: T; error: { message: string } | null }): NonNullable<T> => {
  if (r.error || r.data === null || r.data === undefined)
    throw new Error(r.error?.message ?? "no data");
  return r.data as NonNullable<T>;
};

/** A project whose package CVC is held by a design office; `checker` is one of ours. */
async function projectWithOffice() {
  const [owner, checker, office] = await Promise.all([newUser(), newUser(), newUser()]);
  const name = `E2E ${randomUUID().slice(0, 8)}`;
  const projectId = must(await owner.db.from("project").insert({ name }).select("id").single()).id;
  must(
    await owner.db.rpc("grant_role", {
      p_project_id: projectId,
      p_email: checker.email,
      p_role: "checker",
    }),
  );
  const cvc = must(
    await owner.db.rpc("create_work_package", {
      p_project_id: projectId,
      p_code: "CVC",
      p_name: "Lot CVC",
      p_trade: "hvac",
    }),
  );
  const officeName = `BE Exemple ${randomUUID().slice(0, 4)}`;
  const party = must(
    await owner.db.rpc("create_party", { p_project_id: projectId, p_name: officeName }),
  );
  await addExternal(owner.db, party, office.email, [cvc]);
  return { owner, checker, office, projectId, name, cvc, party, officeName };
}

test("bugs 1 and 3: a CCTP imported into the office's package, then read by the office as in force", async ({
  page,
}) => {
  test.setTimeout(300_000);
  const p = await projectWithOffice();
  const piece = "cctp-cvc-be.pdf";

  // Bug 1: the import asks for the confirmation instead of failing silently.
  await signIn(page, p.owner);
  await page.goto(`/projects/${p.projectId}`);
  await page.waitForLoadState("networkidle");
  const panel = page.getByRole("region", { name: c.specification.title });
  await panel.getByLabel(c.specification.file).setInputFiles({
    name: piece,
    mimeType: "application/pdf",
    buffer: fixture(CCTP_NUMBERED.file),
  });
  await panel.getByRole("checkbox", { name: "CVC" }).check();
  await panel.getByRole("button", { name: c.specification.import }).click();
  const pending = panel.getByTestId("pending-links");
  await expect(pending).toContainText(p.officeName);
  await expect(pending).toContainText(piece);
  await pending.getByRole("button", { name: c.contract.exposureConfirm }).click();
  await expect(pending).toHaveCount(0);
  const links = must(await p.owner.db.from("document_work_package").select("work_package_id"));
  expect(links.map((l) => l.work_package_id)).toEqual([p.cvc]);

  // Bug 3: the office reads its CCTP in force, on the contract screen and in search, no date.
  await signIn(page, p.office);
  await page.goto(`/projects/${p.projectId}/contract`);
  await page.waitForLoadState("networkidle");
  await expect(page.getByTestId("dates-withheld")).toHaveText(c.contract.datesWithheld);
  const row = page.getByRole("row", { name: new RegExp(piece.replace(".", "\\.")) });
  await expect(row.getByRole("cell", { name: c.contract.yes, exact: true })).toBeVisible();
  await page.goto(`/projects/${p.projectId}/search?q=ventilation`);
  await page.waitForLoadState("networkidle");
  await expect(page.getByTestId("dates-withheld")).toHaveText(c.search.datesWithheld);
  await expect(page.getByText(piece).first()).toBeVisible();
  await expect(page.getByText(c.search.notInForce)).toHaveCount(0);
});

test("bug 1: a .zip of pieces for the office's package imports every file", async ({ page }) => {
  test.setTimeout(300_000);
  const p = await projectWithOffice();
  await signIn(page, p.owner);
  await page.goto(`/projects/${p.projectId}`);
  await page.waitForLoadState("networkidle");
  const panel = page.getByRole("region", { name: c.specification.title });
  const zip = zipSync({
    "DCE/CCTP_CVC_indA.pdf": new Uint8Array(fixture(CCTP_NUMBERED.file)),
  });
  await panel.getByLabel(c.intake.files).setInputFiles({
    name: "marche.zip",
    mimeType: "application/zip",
    buffer: Buffer.from(zip),
  });
  await expect(panel.getByRole("table", { name: c.intake.table }).getByRole("row")).toHaveCount(2);
  await panel.getByRole("button", { name: c.intake.confirm.one.replace("{count}", "1") }).click();
  await expect(
    panel.getByText(c.intake.result.replace("{imported}", "1").replace("{failed}", "0")),
  ).toBeVisible();
  const pending = panel.getByTestId("pending-links");
  await expect(pending).toContainText(p.officeName);
  // Re-verification of main: the confirmation is recorded, so a reload still asks for it.
  await page.reload();
  await page.waitForLoadState("networkidle");
  await expect(pending).toContainText(p.officeName);
  await expect(pending).toContainText("CCTP_CVC_indA.pdf");
  // One of ours without the role to link sees it listed, never "no external party reads that
  // package" (who reads it is withheld from that role), and no button it could not use.
  await signIn(page, p.checker);
  await page.goto(`/projects/${p.projectId}`);
  await page.waitForLoadState("networkidle");
  await expect(pending).toContainText("CCTP_CVC_indA.pdf");
  await expect(pending).toContainText(c.specification.pendingLinks.someone);
  await expect(pending).toContainText(c.specification.pendingLinks.byManager);
  await expect(pending.getByRole("button")).toHaveCount(0);
  await signIn(page, p.owner);
  await page.goto(`/projects/${p.projectId}`);
  await page.waitForLoadState("networkidle");
  await pending.getByRole("button", { name: c.specification.pendingLinks.leave }).click();
  await expect(pending).toHaveCount(0);
  await page.reload();
  await page.waitForLoadState("networkidle");
  await expect(panel).toBeVisible();
  await expect(pending).toHaveCount(0);
  const links = must(await p.owner.db.from("document_work_package").select("work_package_id"));
  expect(links).toEqual([]);
});

test("bug 2: a note the office deposits is read from the register before it can be verified", async ({
  page,
}) => {
  test.setTimeout(300_000);
  const p = await projectWithOffice();
  const entryId = await newEntry(p.owner.db, p.projectId, "NDC-CVC-01", { work_package_id: p.cvc });
  must(await p.owner.db.rpc("assign_register_entry", { p_entry_id: entryId, p_party_id: p.party }));

  // The office deposits index A of its note.
  await signIn(page, p.office);
  await page.getByRole("link", { name: p.name }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(c.office.title);
  const card = page.getByRole("article", { name: "Note NDC-CVC-01" });
  await card.getByLabel(c.office.file).setInputFiles({
    name: NOTE_PDF.file,
    mimeType: "application/pdf",
    buffer: fixture(NOTE_PDF.file),
  });
  await card.getByRole("button", { name: c.office.deposit.replace("{index}", "A") }).click();
  await expect(card.getByTestId("file")).toContainText(NOTE_PDF.file);

  // Our checker sees it unread and cannot verify it; the project owner, who imports, reads it.
  const entryUrl = `/projects/${p.projectId}/register?entry=${entryId}`;
  await signIn(page, p.checker);
  await page.goto(entryUrl);
  await page.waitForLoadState("networkidle");
  const unread = page.getByTestId("deposit-unread");
  await expect(unread).toContainText(c.register.office.unread);
  await expect(unread).toContainText(c.register.office.readWho);
  await page.getByRole("button", { name: c.register.actions.verify }).first().click();
  await expect(page.getByText(c.register.errors.noteNotSettled).first()).toBeVisible();

  await signIn(page, p.owner);
  await page.goto(entryUrl);
  await page.waitForLoadState("networkidle");
  await page
    .getByTestId("deposit-unread")
    .getByRole("button", { name: c.register.office.read })
    .click();
  await expect(page.getByTestId("deposit-unread")).toHaveCount(0, { timeout: 30_000 });
  const documents = must(
    await p.owner.db.from("document").select("type, index_label").eq("register_entry_id", entryId),
  );
  expect(documents).toEqual([{ type: "execution_document", index_label: "A" }]);

  // Read, it still waits for its inventory: verification stays refused until it is settled.
  await signIn(page, p.checker);
  await page.goto(entryUrl);
  await page.waitForLoadState("networkidle");
  await expect(page.getByTestId("deposit-unread")).toHaveCount(0);
  await page.getByRole("button", { name: c.register.actions.verify }).first().click();
  await expect(page.getByText(c.register.errors.noteNotSettled).first()).toBeVisible();
});

test("an in-house design office records its note with its file; it is read before it is verified", async ({
  page,
}) => {
  // Maintainer, 2026-12-06: an internal or an external design office follows the same principle.
  test.setTimeout(300_000);
  const p = await projectWithOffice();
  // No party holds this entry: our own accounts produce it.
  const entryId = await newEntry(p.owner.db, p.projectId, "NDC-CVC-02", { work_package_id: p.cvc });
  const entryUrl = `/projects/${p.projectId}/register?entry=${entryId}`;

  await signIn(page, p.owner);
  await page.goto(entryUrl);
  await page.waitForLoadState("networkidle");
  const row = page.getByTestId("entry-NDC-CVC-02");
  await row.getByLabel(c.register.actions.indexFile).setInputFiles({
    name: NOTE_PDF.file,
    mimeType: "application/pdf",
    buffer: fixture(NOTE_PDF.file),
  });
  await row.getByRole("button", { name: c.register.actions.recordIndex }).click();
  await expect
    .poll(
      async () =>
        must(
          await p.owner.db
            .from("document")
            .select("type, index_label")
            .eq("register_entry_id", entryId),
        ),
      { timeout: 30_000 },
    )
    .toEqual([{ type: "execution_document", index_label: "A" }]);

  // Read at once, it still waits for its inventory, as an external office's note does.
  await signIn(page, p.checker);
  await page.goto(entryUrl);
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: c.register.actions.verify }).first().click();
  await expect(page.getByText(c.register.errors.noteNotSettled).first()).toBeVisible();
});
