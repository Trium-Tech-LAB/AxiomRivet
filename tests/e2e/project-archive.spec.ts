import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { unzipSync } from "fflate";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { type Locale, translate } from "../../src/i18n";
import { recordIndexWithFile } from "../../src/lib/execution/import.server";
import { outcome } from "../../src/lib/workflow/workflow";
import { newUser } from "../db/helpers";
import { event, must, newEntry } from "../db/register-setup";
import { passSecondFactor } from "./second-factor";

// R103 (Done when): in both languages, the owner asks for the archive of the project from its
// page and downloads its parts: the rows with the manifest in the active locale, then the
// stored files under their digest.

async function drawing(text: string) {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  pdf.addPage([842, 595]).drawText(text, { x: 60, y: 60, size: 10, font });
  return new Uint8Array(await pdf.save());
}

async function seed() {
  const owner = await newUser();
  const project = await must(
    owner.db
      .from("project")
      .insert({ name: `E2E ${randomUUID().slice(0, 8)}` })
      .select("id")
      .single(),
  );
  const entry = await newEntry(owner.db, project.id, "CVC-PLN-401", { kind: "drawing" });
  const bytes = await drawing(`Plan de principe CVC-PLN-401 IND A ${randomUUID()}`);
  const recorded = await recordIndexWithFile(
    owner.db,
    project.id,
    { name: "CVC-PLN-401_IndA.pdf", type: "application/pdf", bytes },
    { entryId: entry, index: "A" },
    async () => outcome((await event(owner.db, entry, "drafted", { index: "A" })).error),
  );
  if (!recorded.ok) throw new Error(String(recorded.error));
  return { owner, projectId: project.id, sha: createHash("sha256").update(bytes).digest("hex") };
}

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

async function downloaded(page: Page, click: () => Promise<void>) {
  const download = page.waitForEvent("download");
  await click();
  return unzipSync(new Uint8Array(readFileSync(await (await download).path())));
}

for (const locale of ["en", "fr"] as const) {
  test(`archive of a project (${locale})`, async ({ page }) => {
    test.setTimeout(180_000);
    const t = (key: Parameters<typeof translate>[1], vars?: Record<string, string | number>) =>
      translate(locale, key, vars);
    const { owner, projectId, sha } = await seed();
    await signIn(page, locale, owner);
    await page.goto(`/projects/${projectId}/settings`);
    const panel = page.getByRole("region", { name: t("archive.title") });
    await expect(panel.getByText(t("archive.none"))).toBeVisible();
    await panel.getByRole("button", { name: t("archive.request") }).click();

    const rows = await downloaded(page, () =>
      panel.getByRole("button", { name: t("archive.download", { part: 0 }) }).click(),
    );
    const manifest = new TextDecoder().decode(rows[`MANIFEST.${locale}.md`]);
    expect(manifest).toContain(t("archive.manifest.title"));
    expect(Object.keys(rows)).toContain("data/register_entry.jsonl");

    const files = await downloaded(page, () =>
      panel.getByRole("button", { name: t("archive.download", { part: 1 }) }).click(),
    );
    expect(Object.keys(files)).toContain(`files/${sha}`);
    expect(new TextDecoder().decode(files.SHA256SUMS)).toContain(sha);
  });
}
