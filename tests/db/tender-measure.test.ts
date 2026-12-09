import { beforeAll, describe, expect, it } from "vitest";
import { importSpecificationFile, sha256 } from "@/lib/specification/import.server";
import { recordTenderPair, runTenderComparison } from "@/lib/tender/compare.server";
import { runTenderCoverage } from "@/lib/tender/coverage.server";
import { importTenderDrop, type TenderDecision } from "@/lib/tender/import.server";
import { decideOfferItem, offerItems, recordOfferItem } from "@/lib/tender/items.server";
import { readTenderRegister, triageTenderFinding } from "@/lib/tender/register.server";
import { MeasureInputError } from "../../evals/lib/owner-session";
import { formatTender, tenderCounts } from "../../evals/lib/tender-counts";
import { AS_PRICED, buildSignedPieces, buildTenderFile } from "../fixtures/tender";
import { type AccessProject, accessProject } from "./access-setup";
import { ownerSql } from "./helpers";

// R93: `pnpm measure <project> --tender-file` reads the tender file under the owner's own rights
// and prints counts only: no file name, no passage, no article number, no designation, no amount.

let t: AccessProject;
const TODAY = new Date().toISOString().slice(0, 10);
const NAMES = ["CCTP CVC indice B.docx", "DPGF CVC signé.xlsx"];

async function contractPiece(name: string, bytes: Uint8Array, options: object) {
  const imported = await importSpecificationFile(
    t.owner.db,
    t.projectId,
    { name, type: "application/octet-stream", bytes },
    options as never,
  );
  if (!imported.ok) throw new Error(imported.error);
  return imported.documentId;
}

beforeAll(async () => {
  t = await accessProject();
  const fixture = await buildTenderFile();
  const paths = [AS_PRICED.cctp, AS_PRICED.dpgf];
  const decisions: TenderDecision[] = paths.map((path) => ({
    sha256: sha256(fixture.files[path] as Uint8Array),
    kind: path === AS_PRICED.dpgf ? "pricing_study" : "tender_document",
    standing: "internal",
    pieceKind: path === AS_PRICED.dpgf ? null : "cctp",
    index: null,
    workPackageIds: [t.wp.A],
    rows:
      path === AS_PRICED.dpgf ? { sheet: AS_PRICED.sheet, mapping: AS_PRICED.tenderMapping } : null,
  }));
  const imported = await importTenderDrop(
    t.owner.db,
    t.projectId,
    paths.map((path) => ({ path, bytes: fixture.files[path] as Uint8Array })),
    decisions,
  );
  if (!imported.ok || imported.outcomes.some((o) => !o.ok))
    throw new Error(`tender import: ${JSON.stringify(imported)}`);
  const id = (path: string) =>
    (imported.outcomes.find((o) => o.path === path && o.ok) as { pieceId: string }).pieceId;
  const pieces = await buildSignedPieces();
  const cctp = await contractPiece(NAMES[0] as string, pieces.cctp, {
    kind: "cctp",
    workPackageIds: [t.wp.A],
  });
  await contractPiece(NAMES[1] as string, pieces.dpgf, {
    kind: "dpgf",
    workPackageIds: [t.wp.A],
    dpgf: { sheet: AS_PRICED.sheet, mapping: AS_PRICED.baselineMapping },
  });
  expect(await recordTenderPair(t.owner.db, id(AS_PRICED.cctp), "paired", cctp)).toEqual({
    ok: true,
  });
  const compared = await runTenderComparison(t.owner.db, t.projectId, TODAY);
  if (!compared.ok) throw new Error(compared.error);
  const covered = await runTenderCoverage(t.owner.db, t.projectId, TODAY);
  if (!covered.ok) throw new Error(covered.error);

  // One finding sorted by a person, one offer item entered and rejected.
  const register = await readTenderRegister(t.owner.db, t.projectId, { change: undefined });
  const first = register.findings[0];
  if (!first) throw new Error("the fixture produced no finding");
  expect(
    await triageTenderFinding(t.owner.db, {
      findingId: first.id,
      status: "dismissed",
      reason: "legitimate_difference",
      note: null,
    }),
  ).toEqual({ ok: true });
  const item = {
    kind: "assumption" as const,
    text: "La grue du gros œuvre reste à disposition.",
    workPackageIds: [] as string[],
    article: "",
    equipmentTag: "",
  };
  expect(
    await recordOfferItem(t.owner.db, t.projectId, { ...item, pieceId: null, passage: "" }),
  ).toEqual({ ok: true });
  const [entered] = await offerItems(t.owner.db, t.projectId);
  if (!entered) throw new Error("no item");
  expect(await decideOfferItem(t.owner.db, entered.id, "rejected", item)).toEqual({ ok: true });
}, 240_000);

describe("the M-tender counts", () => {
  it("count what the tender file holds, as the database holds it", async () => {
    const counts = await tenderCounts(t.owner.db, t.projectId);
    const sql = (query: string) => Number(ownerSql(query));
    const where = `where project_id = '${t.projectId}'`;
    expect(counts.piecesByKind.pricing_study?.pieces).toBe(1);
    expect(counts.piecesByKind.tender_document?.pieces).toBe(1);
    expect(
      Object.values(counts.piecesByKind.pricing_study?.priceStates ?? {}).reduce(
        (a, b) => a + b,
        0,
      ),
    ).toBe(
      sql(
        `select count(*) from public.tender_fragment ${where} and price_state is not null and piece_id in (select id from public.tender_piece where kind = 'pricing_study')`,
      ),
    );
    expect(counts.readingsByPass).toEqual({ documents_as_priced: 1, pricing_coverage: 1 });
    expect(Object.values(counts.pairsByState).reduce((a, b) => a + b, 0)).toBe(
      sql(
        `select count(*) from public.tender_reading_pair p join public.tender_reading r on r.id = p.reading_id ${where.replace("project_id", "r.project_id")} and r.pass = 'documents_as_priced'`,
      ),
    );
    const findings = Object.values(counts.triage).reduce((n, k) => n + k.findings, 0);
    expect(findings).toBe(
      sql(`select count(distinct (pass, finding_key)) from public.tender_finding ${where}`),
    );
    expect(Object.values(counts.triage).reduce((n, k) => n + k.dismissed, 0)).toBe(1);
    expect(counts.medianHoursToTriage).not.toBeNull();
    expect(counts.pricingRows?.rows).toBeGreaterThan(0);
    // The count the coverage reading stored, present (the reading is recorded after R93).
    expect(counts.pricingRows?.matched).toBe(
      sql(
        `select (counts ->> 'pricing_rows_matched')::int from public.tender_reading ${where} and pass = 'pricing_coverage'`,
      ),
    );
    expect(counts.pricingRows?.matched).not.toBeNull();
    expect(counts.items).toEqual({ person: { rejected: 1 } });
    expect(counts.runs.runs).toBe(0);
  });

  it("print no name, passage, article, designation or amount of the file", async () => {
    const out = formatTender(await tenderCounts(t.owner.db, t.projectId)).join("\n");
    const leaks = [
      ...NAMES,
      AS_PRICED.cctp,
      AS_PRICED.dpgf,
      "Gaine",
      "grue",
      "€",
      ...ownerSql(
        `select string_agg(distinct coalesce(article, ''), '|') from public.tender_fragment where project_id = '${t.projectId}' and article ~ '[.]'`,
      )
        .split("|")
        .filter((a) => a.length > 2),
    ];
    for (const leak of leaks) expect(out).not.toContain(leak);
    // Every line is a name followed by counts, states and shares.
    for (const line of out.split("\n"))
      expect(line).toMatch(/^[a-z_/ ()]+:( [a-z_]+)?[ ,0-9a-z_.()/;-]*$/);
  });

  it("are refused to an account that does not read the tender file", async () => {
    await expect(tenderCounts(t.checker.db, t.projectId)).rejects.toThrow(MeasureInputError);
  });
});
