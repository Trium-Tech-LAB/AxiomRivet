import { randomUUID } from "node:crypto";
import { expect, type Page } from "@playwright/test";
import { type Locale, translate } from "../../src/i18n";
import { importSpecificationFile, sha256 } from "../../src/lib/specification/import.server";
import { recordTenderPair, runTenderComparison } from "../../src/lib/tender/compare.server";
import { importTenderDrop, type TenderDecision } from "../../src/lib/tender/import.server";
import type { newUser } from "../db/helpers";
import { AS_PRICED, buildSignedPieces, buildTenderFile } from "../fixtures/tender";
import { passSecondFactor } from "./second-factor";

// What the specs of R89 and R89b start from: an account signed in, and a project whose tender
// file was compared with its signed baseline (seven findings), on fabricated pieces.

export type Account = Awaited<ReturnType<typeof newUser>>;
export const SIGNED = { cctp: "CCTP CVC indice B.docx", dpgf: "DPGF CVC signé.xlsx" } as const;

export async function signIn(page: Page, who: Account, locale: Locale) {
  const t = (key: Parameters<typeof translate>[1]) => translate(locale, key);
  await page.context().clearCookies();
  await page.goto("/login");
  const language = page.getByLabel(translate("en", "language.label"));
  await expect(language).toBeEnabled();
  await language.selectOption(locale);
  await expect(page.locator("html")).toHaveAttribute("lang", locale);
  await expect(page.getByLabel(t("language.label"))).toBeEnabled();
  await page.getByLabel(t("auth.email")).fill(who.email);
  await page.getByLabel(t("auth.password")).fill(who.password);
  await page.getByRole("button", { name: t("auth.signIn"), exact: true }).click();
  await passSecondFactor(page, locale, who.secret);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("projects.title"));
}

export async function seedComparison(owner: Account, code: string) {
  const created = await owner.db
    .from("project")
    .insert({ name: `E2E ${randomUUID().slice(0, 8)}` })
    .select("id")
    .single();
  if (created.error) throw new Error(created.error.message);
  const projectId = created.data.id;
  const wp = await owner.db.rpc("create_work_package", {
    p_project_id: projectId,
    p_code: code,
    p_name: `Lot ${code}`,
    p_trade: "hvac",
  });
  if (wp.error) throw new Error(wp.error.message);
  const fixture = await buildTenderFile();
  const paths = [AS_PRICED.cctp, AS_PRICED.dpgf, AS_PRICED.drawing];
  const kinds = ["cctp", "dpgf", "drawing"] as const;
  const decisions: TenderDecision[] = paths.map((path, i) => ({
    sha256: sha256(fixture.files[path] as Uint8Array),
    kind: "tender_document",
    standing: "internal",
    pieceKind: kinds[i],
    index: path === AS_PRICED.cctp ? "A" : null,
    workPackageIds: path === AS_PRICED.drawing ? [] : [wp.data],
    rows:
      path === AS_PRICED.dpgf ? { sheet: AS_PRICED.sheet, mapping: AS_PRICED.tenderMapping } : null,
  }));
  const imported = await importTenderDrop(
    owner.db,
    projectId,
    paths.map((path) => ({ path, bytes: fixture.files[path] as Uint8Array })),
    decisions,
  );
  if (!imported.ok || imported.outcomes.some((o) => !o.ok))
    throw new Error(`tender import: ${JSON.stringify(imported)}`);
  const pieceOf = (path: string) =>
    (imported.outcomes.find((o) => o.path === path && o.ok) as { pieceId: string }).pieceId;

  const signed = await buildSignedPieces();
  const contract = async (name: string, bytes: Uint8Array, options: object) => {
    const done = await importSpecificationFile(
      owner.db,
      projectId,
      { name, type: "application/octet-stream", bytes },
      { workPackageIds: [wp.data], ...options } as never,
    );
    if (!done.ok) throw new Error(done.error);
    return done.documentId;
  };
  const cctp = await contract(SIGNED.cctp, signed.cctp, { kind: "cctp" });
  const dpgf = await contract(SIGNED.dpgf, signed.dpgf, {
    kind: "dpgf",
    dpgf: { sheet: AS_PRICED.sheet, mapping: AS_PRICED.baselineMapping },
  });
  for (const [path, decision, documentId] of [
    [AS_PRICED.cctp, "paired", cctp],
    [AS_PRICED.dpgf, "paired", dpgf],
    [AS_PRICED.drawing, "no_counterpart", null],
  ] as const) {
    const paired = await recordTenderPair(owner.db, pieceOf(path), decision, documentId);
    if (!paired.ok) throw new Error(`pair: ${paired.error}`);
  }
  const reading = await runTenderComparison(
    owner.db,
    projectId,
    new Date().toISOString().slice(0, 10),
  );
  if (!reading.ok) throw new Error(`comparison: ${reading.error}`);
  return projectId;
}
