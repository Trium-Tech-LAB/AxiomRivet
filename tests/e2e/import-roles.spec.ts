import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { expect, type Page, test } from "@playwright/test";
import { en } from "../../src/i18n/en";
import { fr } from "../../src/i18n/fr";
import { newUser } from "../db/helpers";
import { CCAP_DOCX } from "../fixtures/baseline";
import { passSecondFactor } from "./second-factor";

// Audit of 1.7 (P1-1): imports follow the role, not the account that created the project. A
// change manager who did not create it imports a contract piece from the screen; a producer is
// told who imports what. In French, as the audit ran.

type Account = Awaited<ReturnType<typeof newUser>>;
const c = fr;

const fixture = (name: string) =>
  fileURLToPath(new URL(`../fixtures/files/${name}`, import.meta.url));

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

test("a change manager who did not create the project imports a piece; a producer is told who does", async ({
  page,
}) => {
  test.setTimeout(180_000);
  const [owner, manager, producer] = await Promise.all([newUser(), newUser(), newUser()]);
  const created = await owner.db
    .from("project")
    .insert({ name: `E2E ${randomUUID().slice(0, 8)}` })
    .select("id")
    .single();
  if (created.error) throw new Error(created.error.message);
  const projectId = created.data.id;
  for (const [who, role] of [
    [manager, "change_manager"],
    [producer, "producer"],
  ] as const) {
    const granted = await owner.db.rpc("grant_role", {
      p_project_id: projectId,
      p_email: who.email,
      p_role: role,
    });
    if (granted.error) throw new Error(granted.error.message);
  }

  const importPiece = async () => {
    await page.goto(`/projects/${projectId}`);
    // A click before hydration would be lost: the language select is enabled once hydrated.
    await expect(page.getByLabel(c.language.label).first()).toBeEnabled();
    const panel = page.getByRole("region", { name: c.specification.title });
    await panel.getByLabel(c.specification.file).setInputFiles(fixture(CCAP_DOCX.file));
    await panel.getByLabel(c.specification.kind).selectOption("ccap");
    await panel.getByRole("button", { name: c.specification.import, exact: true }).click();
    return panel;
  };

  await signIn(page, producer);
  const refused = await importPiece();
  await expect(refused.getByText(c.import.errors.forbidden)).toBeVisible();
  await expect(refused.getByRole("heading", { level: 3, name: CCAP_DOCX.file })).toHaveCount(0);

  await signIn(page, manager);
  const imported = await importPiece();
  await expect(imported.getByRole("heading", { level: 3, name: CCAP_DOCX.file })).toBeVisible();
  // Stored by the server under its digest, and read by the account that created the project.
  const stored = await owner.db
    .from("document")
    .select("sha256, storage_path")
    .eq("project_id", projectId);
  expect(stored.data).toHaveLength(1);
  expect(stored.data?.[0]?.storage_path).toBe(`${projectId}/${stored.data?.[0]?.sha256}`);
  const file = await owner.db.storage
    .from("documents")
    .download(stored.data?.[0]?.storage_path ?? "");
  expect(file.error).toBeNull();
});
