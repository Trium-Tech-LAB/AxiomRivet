import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { en } from "@/i18n/en";
import { fr } from "@/i18n/fr";
import { CAUSES, filterRefusals, type RefusalFilter, type RefusalRow } from "@/lib/refusals/list";
import { exportRefusals } from "@/lib/refusals/refusals.server";

// R12b: the export holds exactly the rows the filter keeps, one per refusal, with the cause, the
// free text, the document, the index and the date. Fabricated rows.

const row = (n: number, extra: Partial<RefusalRow>): RefusalRow => ({
  id: `r${n}`,
  kind: "index_returned",
  cause: "incomplete",
  note: `Note ${n}`,
  entryId: `e${n}`,
  title: `Note de calcul ${n}`,
  entryKind: "calculation_note",
  documentCode: `NDC-${n}`,
  index: "A",
  workPackageId: "wpA",
  partyId: "X",
  at: "2026-11-10T09:00:00Z",
  remark: null,
  ...extra,
});

const ROWS: RefusalRow[] = [
  row(1, {}),
  row(2, { cause: "calculation_to_redo", at: "2026-11-20T09:00:00Z", index: "B" }),
  row(3, {
    kind: "remark_not_accepted",
    cause: "outside_contract",
    note: null,
    partyId: "internal",
    remark: { text: "Ajouter une CTA.", fragmentId: "f3", documentId: "d3" },
  }),
  row(4, { documentCode: "NDC-1", workPackageId: "wpB", at: "2026-12-01T23:30:00Z" }),
  row(5, { kind: "remark_not_accepted", cause: "other", documentCode: null, entryId: null }),
];

async function exported(filter: RefusalFilter, locale: "en" | "fr" = "en") {
  const bytes = await exportRefusals(
    filterRefusals(ROWS, filter),
    {
      packages: new Map([
        ["wpA", "A"],
        ["wpB", "B"],
      ]),
      parties: new Map([
        ["X", "BE Exemple"],
        ["internal", "Our company"],
      ]),
    },
    locale,
  );
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(bytes as unknown as ArrayBuffer);
  const sheet = workbook.worksheets[0];
  const out: string[][] = [];
  sheet?.eachRow((r) => {
    out.push((r.values as unknown[]).slice(1).map((v) => String(v ?? "")));
  });
  return out;
}

describe("the register of refusals", () => {
  it("keeps one list of causes per kind, `other` in both", () => {
    expect(CAUSES.index_returned).toHaveLength(7);
    expect(CAUSES.remark_not_accepted).toHaveLength(6);
    expect(
      CAUSES.index_returned.filter((c) =>
        (CAUSES.remark_not_accepted as readonly string[]).includes(c),
      ),
    ).toEqual(["other"]);
  });

  it("filters by kind, cause, party, work package, document and period", () => {
    const ids = (f: RefusalFilter) => filterRefusals(ROWS, f).map((r) => r.id);
    expect(ids({})).toEqual(["r1", "r2", "r3", "r4", "r5"]);
    expect(ids({ kind: "remark_not_accepted" })).toEqual(["r3", "r5"]);
    expect(ids({ cause: "calculation_to_redo" })).toEqual(["r2"]);
    expect(ids({ party: "internal" })).toEqual(["r3"]);
    expect(ids({ wp: "wpB" })).toEqual(["r4"]);
    expect(ids({ doc: "NDC-1" })).toEqual(["r1", "r4"]);
    expect(ids({ from: "2026-11-15", to: "2026-12-01" })).toEqual(["r2", "r4"]);
    expect(ids({ kind: "index_returned", doc: "NDC-1", from: "2026-11-11" })).toEqual(["r4"]);
  });

  it("exports exactly the filtered rows, with their labels in the locale of the export", async () => {
    const all = await exported({});
    expect(all).toHaveLength(1 + ROWS.length);
    expect(all[0]).toEqual([
      "Date",
      "Kind",
      "Cause",
      "Free text",
      "Document",
      "Code",
      "Index",
      "Remark",
      "Work package",
      "Party",
    ]);
    const some = await exported({ doc: "NDC-1" });
    expect(some.slice(1)).toEqual([
      [
        "2026-11-10",
        en.refusals.kinds.index_returned,
        en.refusals.causes.incomplete,
        "Note 1",
        "Note de calcul 1",
        "NDC-1",
        "A",
        "",
        "A",
        "BE Exemple",
      ],
      [
        "2026-12-01",
        en.refusals.kinds.index_returned,
        en.refusals.causes.incomplete,
        "Note 4",
        "Note de calcul 4",
        "NDC-1",
        "A",
        "",
        "B",
        "BE Exemple",
      ],
    ]);
    const remark = await exported({ kind: "remark_not_accepted", cause: "outside_contract" }, "fr");
    expect(remark.slice(1)).toEqual([
      [
        "2026-11-10",
        fr.refusals.kinds.remark_not_accepted,
        fr.refusals.causes.outside_contract,
        "",
        "Note de calcul 3",
        "NDC-3",
        "A",
        "Ajouter une CTA.",
        "A",
        "Our company",
      ],
    ]);
    expect(await exported({ cause: "presentation" })).toHaveLength(1);
  });
});
