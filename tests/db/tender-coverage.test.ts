import { beforeAll, describe, expect, it, vi } from "vitest";
import { importSpecificationFile, sha256 } from "@/lib/specification/import.server";
import { readTenderCoverage, runTenderCoverage } from "@/lib/tender/coverage.server";
import { importTenderDrop, type TenderDecision } from "@/lib/tender/import.server";
import { buildCoverageFile, COVERAGE } from "../fixtures/tender";
import { type AccessProject, accessProject } from "./access-setup";
import { ownerSql, serviceClient } from "./helpers";
import { must } from "./register-setup";

// R88: the pricing coverage. A signed DPGF, a pricing study and a take-off with planted gaps:
// each gap is found or listed with its sources, what cannot be matched is counted, and no
// number of the price column comes out, in a finding or in a log line.

let t: AccessProject;
let files: Awaited<ReturnType<typeof buildCoverageFile>>;
let signedDpgf: string;
let workPackage: string;
let study: string;

const TODAY = new Date().toISOString().slice(0, 10);
const count = (query: string) => Number(ownerSql(`select count(*) from ${query}`));

async function tenderPiece(
  path: string,
  bytes: Uint8Array,
  kind: "pricing_study" | "takeoff",
  rows: NonNullable<TenderDecision["rows"]>,
  workPackageIds: string[],
) {
  const imported = await importTenderDrop(
    t.owner.db,
    t.projectId,
    [{ path, bytes }],
    [{ sha256: sha256(bytes), kind, standing: "internal", rows, workPackageIds }],
  );
  const outcome = imported.ok ? imported.outcomes[0] : undefined;
  if (!outcome?.ok) throw new Error(`tender import: ${JSON.stringify(imported)}`);
  return (outcome as { pieceId: string }).pieceId;
}

async function contractPiece(name: string, bytes: Uint8Array, workPackageId: string) {
  const imported = await importSpecificationFile(
    t.owner.db,
    t.projectId,
    { name, type: "application/octet-stream", bytes },
    {
      kind: "dpgf",
      workPackageIds: [workPackageId],
      dpgf: { sheet: COVERAGE.dpgfSheet, mapping: COVERAGE.dpgfMapping },
    },
  );
  if (!imported.ok) throw new Error(imported.error);
  return imported.documentId;
}

async function run() {
  const result = await runTenderCoverage(t.owner.db, t.projectId, TODAY);
  if (!result.ok) throw new Error(result.error);
  const view = await readTenderCoverage(t.owner.db, t.projectId);
  if (view.reading?.id !== result.readingId) throw new Error("the latest reading is not this one");
  return view.reading;
}

beforeAll(async () => {
  t = await accessProject();
  files = await buildCoverageFile();
  workPackage = await must(
    t.owner.db.rpc("create_work_package", {
      p_project_id: t.projectId,
      p_code: "CVC88",
      p_name: "Lot CVC (R88)",
      p_trade: "hvac",
    }),
  );
  signedDpgf = await contractPiece(COVERAGE.dpgf, files.dpgf, workPackage);
  study = await tenderPiece(
    COVERAGE.study,
    files.study,
    "pricing_study",
    { sheet: COVERAGE.studySheet, mapping: COVERAGE.studyMapping },
    [workPackage],
  );
  await tenderPiece(
    COVERAGE.takeoff,
    files.takeoff,
    "takeoff",
    { sheet: COVERAGE.takeoffSheet, mapping: COVERAGE.takeoffMapping },
    [workPackage],
  );
}, 240_000);

describe("the planted gaps", () => {
  let reading: Awaited<ReturnType<typeof run>>;
  const of = (kind: string) =>
    reading.findings.filter((f) => f.kind === kind && f.workPackageId === workPackage);
  const sides = (f: (typeof reading.findings)[number]) => f.sources.map((s) => s.side).sort();

  beforeAll(async () => {
    reading = await run();
  });

  it("finds the article without a pricing line, with the signed row as its source", () => {
    const missing = of("article_without_pricing_line");
    expect(missing.map((f) => f.detail.article)).toEqual([COVERAGE.withoutPricingLine]);
    expect(missing[0]?.sources).toEqual([
      { side: "baseline", name: COVERAGE.dpgf, passage: expect.stringContaining("Registre") },
    ]);
    expect(missing[0]).toMatchObject({ informative: false, pieceId: null, documentId: signedDpgf });
  });

  it("finds the row with an empty price, and lists the mention apart with its text", () => {
    const empty = of("pricing_line_without_price");
    expect(empty.map((f) => f.detail.article)).toEqual([COVERAGE.withoutPrice]);
    expect(sides(empty[0] as never)).toEqual(["baseline", "tender"]);
    expect(empty[0]).toMatchObject({ informative: false, pieceId: study });
    const mention = of("pricing_line_with_mention");
    expect(mention.map((f) => f.detail)).toEqual([
      { article: COVERAGE.mention.article, mention: COVERAGE.mention.text },
    ]);
    expect(mention[0]?.informative).toBe(true);
  });

  it("sets side by side a quantity that differs, and lists another unit kind and a quantity not read", () => {
    const differs = of("quantity_differs");
    // The pricing study by its number, the take-off by its designation.
    expect(differs.map((f) => f.detail)).toEqual([
      {
        article: COVERAGE.differs.article,
        tender_quantity: COVERAGE.differs.tender,
        tender_unit: "ml",
        baseline_quantity: COVERAGE.differs.baseline,
        baseline_unit: "ml",
      },
      {
        tender_quantity: COVERAGE.differs.tender,
        tender_unit: "ml",
        baseline_quantity: COVERAGE.differs.baseline,
        baseline_unit: "ml",
      },
    ]);
    for (const f of differs) expect(sides(f)).toEqual(["baseline", "tender"]);
    expect(differs.every((f) => !f.informative)).toBe(true);
    const units = of("quantity_units_differ");
    expect(
      units.map((f) => [f.detail.article, f.detail.tender_unit, f.detail.baseline_unit]),
    ).toEqual([[COVERAGE.otherUnitKind.article, "u", "m2"]]);
    const unread = of("pricing_quantity_not_compared");
    expect(unread.map((f) => [f.detail.article, f.detail.tender_quantity])).toEqual([
      [COVERAGE.notRead.article, COVERAGE.notRead.tender],
    ]);
    expect([...units, ...unread].every((f) => f.informative)).toBe(true);
  });

  it("lists the pricing row no article carries, as information", () => {
    const own = of("pricing_line_without_article");
    expect(own.map((f) => f.detail.article)).toEqual([COVERAGE.withoutArticle]);
    expect(own[0]).toMatchObject({ informative: true, documentId: null });
    expect(sides(own[0] as never)).toEqual(["tender"]);
  });

  it("counts what it read, and reports nothing else", () => {
    expect(reading.findings.filter((f) => f.workPackageId === workPackage)).toHaveLength(8);
    expect(reading.counts).toMatchObject({
      pricing_without_numbers: 0,
      pieces_without_work_package: 0,
      // Eight rows of the pricing study and two of the take-off carry a quantity on both sides.
      quantities_compared: 10,
      quantities_identical: 6,
      takeoff_rows: 2,
    });
  });

  it("cites only exact passages, of rows of the tender file and of pieces in force", () => {
    expect(
      count(`public.tender_finding_source s
        join public.tender_finding f on f.id = s.finding_id
        left join public.tender_fragment tf on tf.id = s.tender_fragment_id
        left join public.fragment bf on bf.id = s.fragment_id
        where f.reading_id = '${reading.id}'
          and position(s.passage in coalesce(tf.text, bf.text)) = 0`),
    ).toBe(0);
    expect(
      count(`public.tender_finding_source s join public.tender_finding f on f.id = s.finding_id
        where f.reading_id = '${reading.id}'`),
    ).toBeGreaterThan(8);
  });

  it("lets no number of the price column out, in a finding or in a log line", async () => {
    const lines: string[] = [];
    const spies = (["log", "warn", "error", "info"] as const).map((level) =>
      vi.spyOn(console, level).mockImplementation((...args) => {
        lines.push(args.map(String).join(" "));
      }),
    );
    const again = await run();
    for (const spy of spies) spy.mockRestore();
    const planted = COVERAGE.amounts.map((a) => a.replace(" ", "[[:space:]]?")).join("|");
    for (const table of ["tender_finding", "tender_finding_source", "tender_reading"])
      expect(
        count(`public.${table} x where x.project_id = '${t.projectId}'
          and to_jsonb(x)::text ~ '(${planted})'`),
      ).toBe(0);
    const out = JSON.stringify(again) + lines.join("\n");
    for (const amount of COVERAGE.amounts) expect(out).not.toContain(amount);
    // Unchanged pieces: every finding keeps its key from one reading to the next.
    const keys = (id: string) =>
      ownerSql(`select string_agg(k, ',' order by k) from (
        select kind || ':' || object_key || ':' || finding_key as k
        from public.tender_finding where reading_id = '${id}') f`);
    expect(keys(again.id)).toBe(keys(reading.id));
  });
});

describe("what a coverage reading takes from its caller", () => {
  type Cited = { id: string; text: string };
  let empty: Cited;
  let filled: Cited;
  let signedRow: Cited;
  const record = (findings: object[], more: object = {}) =>
    t.owner.db.rpc("record_tender_coverage", {
      p_project_id: t.projectId,
      p_effective_on: TODAY,
      p_findings: findings as never,
      ...more,
    });
  const source = (side: "tender" | "baseline", fragment: Cited) => ({
    side,
    fragment_id: fragment.id,
    passage: fragment.text,
  });

  beforeAll(async () => {
    const tenderRow = (state: "empty" | "filled", article: string) =>
      must(
        t.owner.db
          .from("tender_fragment")
          .select("id, text")
          .eq("piece_id", study)
          .eq("price_state", state)
          .eq("article", article)
          .single(),
      );
    empty = await tenderRow("empty", COVERAGE.withoutPrice);
    filled = await tenderRow("filled", "3.1");
    signedRow = await must(
      t.owner.db
        .from("fragment")
        .select("id, text")
        .eq("document_id", signedDpgf)
        .like("text", "3.3 %")
        .single(),
    );
  });

  it("takes a row as without a price only when its price cell is empty", async () => {
    const finding = (row: Cited) => ({
      kind: "pricing_line_without_price",
      work_package_id: workPackage,
      ref: "n:3.3",
      detail: { article: "3.3" },
      sources: [source("tender", row), source("baseline", signedRow)],
    });
    expect((await record([finding(empty)])).error).toBeNull();
    const forged = await record([finding(filled)]);
    expect(forged.error?.code).toBe("23514");
    expect(forged.error?.message).toMatch(/^finding 1:/);
    expect(JSON.stringify(forged.error)).not.toContain(filled.text.slice(0, 12));
  });

  it("takes no source that is not what its kind cites", async () => {
    const other = await accessProject();
    const elsewhere = await must(
      other.owner.db
        .from("fragment")
        .select("id, text")
        .eq("project_id", other.projectId)
        .limit(1)
        .single(),
    );
    const base = { work_package_id: workPackage, ref: "n:3.3", detail: { article: "3.3" } };
    const cases: [why: RegExp, finding: Record<string, unknown> & { kind: string }][] = [
      // A fragment of another project, as the signed side.
      [
        /a source is a passage/,
        { ...base, kind: "article_without_pricing_line", sources: [source("baseline", elsewhere)] },
      ],
      // A row of the tender file given as the signed side, and the reverse.
      [
        /a source is a passage/,
        { ...base, kind: "article_without_pricing_line", sources: [source("baseline", empty)] },
      ],
      [
        /a source is a passage/,
        { ...base, kind: "pricing_line_without_article", sources: [source("tender", signedRow)] },
      ],
      // A kind that cites the baseline only, with a tender row beside it.
      [
        /the sides its kind cites/,
        {
          ...base,
          kind: "article_without_pricing_line",
          sources: [source("baseline", signedRow), source("tender", empty)],
        },
      ],
      // A passage that is not of the fragment.
      [
        /a source is a passage/,
        {
          ...base,
          kind: "article_without_pricing_line",
          sources: [{ ...source("baseline", signedRow), passage: "Autre texte" }],
        },
      ],
      // A finding of the other pass, a work package of another project, a free reference.
      [
        /not a finding of this pass/,
        { ...base, kind: "article_changed", sources: [source("baseline", signedRow)] },
      ],
      [
        /a work package of the project/,
        {
          ...base,
          kind: "article_without_pricing_line",
          work_package_id: other.wp.A,
          sources: [source("baseline", signedRow)],
        },
      ],
      [
        /an article or a row reference/,
        {
          ...base,
          kind: "article_without_pricing_line",
          ref: "n:3.3 total 12500",
          sources: [source("baseline", signedRow)],
        },
      ],
      // A detail of the caller's making: a name, a mention, a quantity that is not the row's.
      [
        /a detail of the names/,
        {
          ...base,
          kind: "article_without_pricing_line",
          detail: { article: "3.3", unit_price: "12" },
          sources: [source("baseline", signedRow)],
        },
      ],
      [
        /a detail of the names/,
        {
          ...base,
          kind: "pricing_line_without_price",
          detail: { article: "3.3", mention: "PM" },
          sources: [source("tender", empty), source("baseline", signedRow)],
        },
      ],
      [
        /a written value is the one of the row cited/,
        {
          ...base,
          kind: "quantity_differs",
          detail: { article: "3.3", tender_quantity: "12 500,00" },
          sources: [source("tender", empty), source("baseline", signedRow)],
        },
      ],
    ];
    const before = count(`public.tender_reading where project_id = '${t.projectId}'`);
    for (const [why, refused] of cases) {
      const answer = await record([refused]);
      expect({ kind: refused.kind, code: answer.error?.code }).toEqual({
        kind: refused.kind,
        code: "23514",
      });
      expect(answer.error?.message).toMatch(why);
    }
    for (const counts of [{ montant_total_ht: 1 }, { score: 3 }]) {
      const answer = await record([], { p_counts: counts });
      expect(answer.error?.code).toBe("22023");
    }
    expect(count(`public.tender_reading where project_id = '${t.projectId}'`)).toBe(before);
  }, 120_000);
});

describe("a pricing study that follows no numbering", () => {
  it("calls no article missing, counts the study, and still sets the quantities side by side", async () => {
    const second = await must(
      t.owner.db.rpc("create_work_package", {
        p_project_id: t.projectId,
        p_code: "CVC88B",
        p_name: "Lot CVC bis (R88)",
        p_trade: "hvac",
      }),
    );
    await contractPiece("DPGF CVC bis.xlsx", files.dpgfTwin, second);
    const unnumbered = await tenderPiece(
      COVERAGE.unnumbered,
      files.unnumbered,
      "pricing_study",
      { sheet: COVERAGE.studySheet, mapping: COVERAGE.unnumberedMapping },
      [second],
    );
    const reading = await run();
    const here = reading.findings.filter((f) => f.workPackageId === second);
    // Nothing is said of an article, of an empty price or of a mention: only what a designation
    // matches, the three quantities that are not the same.
    expect(here.map((f) => f.kind).sort()).toEqual([
      "pricing_quantity_not_compared",
      "quantity_differs",
      "quantity_units_differ",
    ]);
    expect(here.every((f) => f.pieceId === unnumbered && f.detail.article === undefined)).toBe(
      true,
    );
    expect(reading.counts).toMatchObject({ pricing_without_numbers: 1 });
    // The first work package reads as before.
    expect(reading.findings.filter((f) => f.workPackageId === workPackage)).toHaveLength(8);
  }, 120_000);
});

describe("who reads the pricing coverage", () => {
  it("gives nothing to an account that does not read the tender file, and runs for no such account", async () => {
    for (const who of [t.checker, t.limited, t.do1, t.revoked]) {
      const view = await readTenderCoverage(who.db, t.projectId).catch(() => null);
      expect(view?.reading ?? null).toBeNull();
      expect(await runTenderCoverage(who.db, t.projectId, TODAY)).toEqual({
        ok: false,
        error: "forbidden",
      });
      const direct = await who.db.rpc("record_tender_coverage", {
        p_project_id: t.projectId,
        p_effective_on: TODAY,
      });
      expect(direct.error?.code).toBe("42501");
    }
    const service = await serviceClient().rpc("record_tender_coverage", {
      p_project_id: t.projectId,
      p_effective_on: TODAY,
    });
    expect(service.error?.code).toBe("42501");
  });
});
