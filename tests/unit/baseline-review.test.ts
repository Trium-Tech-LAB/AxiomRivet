import { describe, expect, it } from "vitest";
import {
  type ArticleFragment,
  compareArticles,
  type DpgfRow,
  leadingArticle,
} from "@/lib/baseline-review/articles";
import { compareRuns, triageOf } from "@/lib/baseline-review/compare";
import { citedIndices, codeOf, compareCitedIndices } from "@/lib/baseline-review/indices";
import { comparePieceList, type Piece, proposeLines } from "@/lib/baseline-review/piece-list";
import {
  MAX_PARTS,
  roomRowsNotBalanced,
  roundingAllowance,
  sheetTables,
  type TableValue,
  tableChecks,
  velocityAllowance,
} from "@/lib/baseline-review/tables";
import {
  findDifferingValues,
  namesPlace,
  type StatedRequirement,
} from "@/lib/baseline-review/values";

// R80 to R84 on fabricated values: the pure passes of the contract baseline review.

const art = (article: string | null, title: string): ArticleFragment => ({
  fragmentId: `f-${article ?? title}`,
  documentId: "cctp",
  article,
  title,
  text: `${article ?? ""} ${title}`,
});
const row = (text: string, article: string | null = null): DpgfRow => ({
  fragmentId: `r-${text}`,
  documentId: "dpgf",
  article,
  text,
  sheet: "DPGF",
  rowNumber: 1,
});

describe("R80: CCTP articles against DPGF rows", () => {
  it("reads the number a designation starts with", () => {
    expect(leadingArticle("5.2.1 CTA double flux — 1 u")).toBe("5.2.1");
    expect(leadingArticle("Art. 05.02 Réseaux")).toBe("5.2");
    expect(leadingArticle("CTA double flux")).toBeNull();
    expect(leadingArticle("2026 travaux")).toBeNull();
  });

  it("finds an article without a row and a row without an article", () => {
    const cctp = [
      art("1", "Généralités"),
      art("1.1", "Normes"),
      art("2", "Ventilation"),
      art("2.1", "Centrale de traitement d'air"),
      art("2.2", "Gaines"),
      art("2.3", "Bouches d'extraction"),
    ];
    const dpgf = [
      row("2.1 CTA — 1 u"),
      row("2.2.1 Gaines circulaires — 120 ml"),
      row("9.1 Option"),
    ];
    const result = compareArticles(cctp, dpgf);
    expect(result.gaps.map((g) => [g.kind, g.article])).toEqual([
      ["article_without_row", "2.3"],
      ["row_without_article", "9.1"],
    ]);
    // "1.1 Normes" is under a general clause: counted, never reported missing.
    expect(result.counts.generalArticles).toBe(1);
  });

  it("does not apply to a DPGF without any number", () => {
    const result = compareArticles([art("2.1", "CTA")], [row("CTA double flux")]);
    expect(result.dpgfWithoutNumbers).toBe(true);
    expect(result.gaps).toEqual([]);
  });

  it("takes the mapped article column first", () => {
    const result = compareArticles([art("2.1", "CTA")], [row("CTA double flux", "2.1")]);
    expect(result.gaps).toEqual([]);
  });
});

describe("R80: pieces listed and received", () => {
  const pieces: Piece[] = [
    { documentId: "ccap", fileName: "ccap.docx", pieceKind: "ccap", indexLabel: null },
    { documentId: "cctp", fileName: "cctp-cvc.docx", pieceKind: "cctp", indexLabel: "B" },
    {
      documentId: "note",
      fileName: "notice-acoustique.pdf",
      pieceKind: "technical_note",
      indexLabel: null,
    },
  ];

  it("proposes the lines of a list clause", () => {
    const lines = proposeLines(
      "Les pièces du marché sont :\n- le CCAP ;\n- le CCTP du lot CVC, indice C ;\n- la DPGF ;\n- les plans.",
    );
    expect(lines.map((l) => [l.pieceKind, l.indexLabel])).toEqual([
      ["ccap", null],
      ["cctp", "C"],
      ["dpgf", null],
      ["drawing", null],
    ]);
  });

  it("finds a piece not received, one not listed and an index that differs", () => {
    const lines = proposeLines("- CCAP ;\n- CCTP du lot CVC indice C ;\n- DPGF du lot CVC ;").map(
      (l, i) => ({ ...l, rank: i + 1, match: undefined }),
    );
    const { gaps } = comparePieceList(lines, pieces);
    expect(gaps.map((g) => g.kind).sort()).toEqual([
      "piece_index_differs",
      "piece_not_listed",
      "piece_not_received",
    ]);
  });

  it("a person's match decides", () => {
    const lines = [
      {
        title: "Notice",
        pieceKind: "technical_note" as const,
        indexLabel: null,
        datedOn: null,
        rank: 1,
        match: null,
      },
    ];
    const { gaps } = comparePieceList(lines, pieces);
    expect(gaps.find((g) => g.kind === "piece_not_received")).toMatchObject({ byPerson: true });
  });

  it("a collective line a person marked not received stays a gap", () => {
    const drawing: Piece = {
      documentId: "elec-plan",
      fileName: "plan-elec.pdf",
      pieceKind: "drawing",
      indexLabel: null,
    };
    const line = {
      title: "Plans CVC",
      pieceKind: "drawing" as const,
      indexLabel: null,
      datedOn: null,
      rank: 1,
    };
    // Unmatched, the collective line covers the drawings; marked "not received", it does not.
    expect(comparePieceList([{ ...line, match: undefined }], [drawing]).gaps).toEqual([]);
    const { gaps } = comparePieceList([{ ...line, match: null }], [drawing]);
    expect(gaps.map((g) => g.kind).sort()).toEqual(["piece_not_listed", "piece_not_received"]);
  });

  it("leaves to a person a total of more parts than a finding can cite", () => {
    const parts = Array.from({ length: MAX_PARTS + 1 }, (_, i) =>
      value({ value: "10", label: `Local ${i + 1}`, fragment: i + 1 }),
    );
    const total = (n: number) => value({ value: String(10 * n), label: "Total", fragment: 1000 });
    expect(tableChecks([...parts.slice(0, MAX_PARTS), total(MAX_PARTS)])).toHaveLength(1);
    expect(tableChecks([...parts, total(MAX_PARTS + 1)])).toEqual([]);
  });

  it("never calls the piece that states the list unlisted", () => {
    const lines = [
      {
        title: "CCTP",
        pieceKind: "cctp" as const,
        indexLabel: null,
        datedOn: null,
        rank: 1,
        match: "cctp",
      },
    ];
    const without = comparePieceList(lines, pieces).gaps.filter(
      (g) => g.kind === "piece_not_listed",
    );
    const withIt = comparePieceList(lines, pieces, "ccap").gaps.filter(
      (g) => g.kind === "piece_not_listed",
    );
    expect(without.map((g) => g.kind === "piece_not_listed" && g.piece.documentId).sort()).toEqual([
      "ccap",
      "note",
    ]);
    expect(withIt.map((g) => g.kind === "piece_not_listed" && g.piece.documentId)).toEqual([
      "note",
    ]);
  });
});

describe("R80: an index cited elsewhere", () => {
  it("reads a piece's code from its file name", () => {
    expect(codeOf("CVC-SYN-001_INDB_VISA2.pdf")).toBe("CVC-SYN-001");
    expect(codeOf("PRJ-CVC-PL-001-B.pdf")).toBe("PRJ-CVC-PL-001");
    expect(codeOf("cctp.docx")).toBeNull();
  });

  it("finds a citation at another index", () => {
    const gaps = compareCitedIndices(
      [{ documentId: "plan", fileName: "CVC-SYN-001_INDB.pdf", indexLabel: "B" }],
      [
        { fragmentId: "f1", documentId: "cctp", text: "Voir le synoptique CVC-SYN-001 indice A." },
        { fragmentId: "f2", documentId: "cctp", text: "Selon CVC-SYN-001 ind. B, les débits." },
      ],
    );
    expect(gaps.map((g) => [g.cited, g.inForce, g.passage])).toEqual([
      ["A", "B", "CVC-SYN-001 indice A"],
    ]);
  });
});

const req = (o: Partial<StatedRequirement>): StatedRequirement => ({
  versionId: `v${Math.random()}`,
  requirementId: "r",
  fragmentId: "f",
  documentId: "d",
  pieceKind: "cctp",
  workPackageId: "wp",
  article: null,
  passage: "",
  status: "proposed",
  quantityKind: "volume_flow",
  comparator: "ge",
  threshold: "5000",
  unit: "m3/h",
  ...o,
});

describe("R81: values that differ between pieces", () => {
  it("pairs two pieces on one tag, in the base unit", () => {
    const found = findDifferingValues([
      req({ documentId: "cctp", passage: "La CTA-01 assure 5 000 m3/h", threshold: "5000" }),
      req({
        documentId: "note",
        pieceKind: "technical_note",
        passage: "CTA-01 : 4500 m3/h",
        threshold: "4500",
      }),
      req({
        documentId: "dpgf",
        pieceKind: "dpgf",
        passage: "CTA-02 1,25 m3/s",
        threshold: "1.25",
        unit: "m3/s",
      }),
      req({
        documentId: "note",
        pieceKind: "technical_note",
        passage: "CTA-02 4500 m3/h",
        threshold: "4500",
      }),
    ]);
    expect(found.map((f) => f.object)).toEqual(["tag:CTA-01"]);
  });

  it("never pairs a general value with a room's value", () => {
    const found = findDifferingValues([
      req({ documentId: "cctp", passage: "Le débit minimal est de 25 m3/h", threshold: "25" }),
      req({ documentId: "note", passage: "Bureau B12 : 30 m3/h", threshold: "30" }),
    ]);
    expect(found).toEqual([]);
  });

  it("never pairs an article's general value with a room's value under the same number", () => {
    const found = findDifferingValues([
      req({
        documentId: "cctp",
        article: "2.1",
        passage: "débit minimal de 25 m3/h",
        threshold: "25",
      }),
      req({
        documentId: "dpgf",
        pieceKind: "dpgf",
        passage: "2.1 Bouche de soufflage Bureau B12 30 m3/h",
        threshold: "30",
      }),
    ]);
    expect(found).toEqual([]);
    expect(namesPlace("Salle de réunion : 40 m3/h")).toBe(true);
    expect(namesPlace("Centrale de traitement d'air 4 000 m3/h")).toBe(false);
    // Whole words only: "localisation" names no room.
    expect(namesPlace("localisation en toiture")).toBe(false);
  });

  it("keeps the differing value among the sides it lists", () => {
    const sides = Array.from({ length: 51 }, (_, i) =>
      req({
        documentId: `piece-${i}`,
        passage: "La CTA-01 assure 1 000 m3/h",
        threshold: i === 50 ? "2000" : "1000",
      }),
    );
    const [found] = findDifferingValues(sides);
    expect(found?.sides).toHaveLength(50);
    expect(found?.sides.map((s) => s.threshold)).toContain("2000");
  });

  it("pairs a CCTP article with the DPGF row of the same number", () => {
    const found = findDifferingValues([
      req({ documentId: "cctp", article: "2.1", passage: "débit de 5 000 m3/h" }),
      req({
        documentId: "dpgf",
        pieceKind: "dpgf",
        passage: "2.1 Centrale de traitement d'air 4 000 m3/h",
        threshold: "4000",
      }),
    ]);
    expect(found.map((f) => f.object)).toEqual(["art:wp:2.1"]);
  });

  it("pairs equipment named in one article by its tag, never by the article", () => {
    const side = (doc: string, kind: string, tag: string, threshold: string) =>
      req({
        documentId: doc,
        pieceKind: kind,
        article: "2.1",
        passage: `2.1 ${tag} ${threshold} m3/h`,
        threshold,
        versionId: `${doc}-${tag}`,
      });
    const found = findDifferingValues([
      side("cctp", "cctp", "CTA-01", "5000"),
      side("cctp", "cctp", "CTA-02", "4000"),
      side("dpgf", "dpgf", "CTA-01", "5000"),
      side("dpgf", "dpgf", "CTA-02", "4000"),
    ]);
    expect(found).toEqual([]);
  });
});

const value = (o: Partial<TableValue> & { value: string }): TableValue => ({
  fragment: 0,
  offset: 0,
  passage: o.value,
  unit: "m3/h",
  kind: "volume_flow",
  header: "Débit (m3/h)",
  label: null,
  anchor: { format: "docx", paragraph: 1, cell: { table: 0, row: 1, column: 1, span: 1 } },
  ambiguous: false,
  ...o,
});

describe("R82: the arithmetic of a table", () => {
  it("states the rounding allowance exactly", () => {
    expect(roundingAllowance(["450", "300", "750"])).toBe("1.5");
    expect(roundingAllowance(["0.25"])).toBe("0.005");
    // Each value at its own precision: 100 and 100 against 200.5 allow 0.5 + 0.5 + 0.05.
    expect(roundingAllowance(["100", "100", "200.5"])).toBe("1.05");
  });

  it("keeps two tables of one sheet apart, after a blank row", () => {
    const at = (cell: string, fragment: number, v: string, label: string) =>
      value({
        value: v,
        label,
        fragment,
        unit: "W",
        kind: "power" as TableValue["kind"],
        header: "Puissance (W)",
        anchor: { format: "xlsx", sheet: "Bilan", cell, formula: null, hidden: false },
      });
    const values = [
      at("B2", 0, "100", "Local 1"),
      at("B3", 1, "100", "Local 2"),
      at("B5", 2, "200", "Local 3"),
      at("B6", 3, "300", "Local 4"),
      at("B7", 4, "500", "Total"),
    ];
    const tables = sheetTables(
      [2, 3, 5, 6, 7].map((rowNumber, ordinal) => ({ ordinal, sheet: "Bilan", rowNumber })),
    );
    // Without the blank row the column reads 100 + 100 + 200 + 300 against 500.
    expect(tableChecks(values)[0]?.inputs).toHaveLength(5);
    const checks = tableChecks(values, [], tables);
    expect(checks.map((c) => c.inputs.map((i) => i.value))).toEqual([["500", "200", "300"]]);
  });

  it("keeps two columns under one header apart", () => {
    const at = (cell: string) => ({
      anchor: { format: "xlsx" as const, sheet: "Bilan", cell, formula: null, hidden: false },
      header: "Puissance (W)",
      unit: "W",
      kind: "power" as TableValue["kind"],
    });
    const checks = tableChecks([
      value({ value: "100", label: "Local 1", fragment: 1, ...at("B2") }),
      value({ value: "200", label: "Local 1", fragment: 1, offset: 10, ...at("C2") }),
      value({ value: "300", label: "Local 2", fragment: 2, ...at("B3") }),
      value({ value: "400", label: "Local 2", fragment: 2, offset: 10, ...at("C3") }),
      value({ value: "400", label: "Total", fragment: 3, ...at("B4") }),
      value({ value: "600", label: "Total", fragment: 3, offset: 10, ...at("C4") }),
    ]);
    expect(checks.map((c) => c.inputs.map((i) => i.value))).toEqual([
      ["400", "100", "300"],
      ["600", "200", "400"],
    ]);
  });

  it("leaves a total to a person when a cell of its column could not be read", () => {
    const at = (cell: string) => ({
      anchor: { format: "xlsx" as const, sheet: "Bilan", cell, formula: null, hidden: false },
      header: null,
    });
    const rows = [
      value({ value: "500", label: "Local 1", fragment: 1, ...at("C2") }),
      value({ value: "500", label: "Local 2", fragment: 2, ...at("C3") }),
      value({ value: "1200", label: "Total", fragment: 4, ...at("C5") }),
    ];
    // Read whole, the column would show a gap against 1000; with C4 unread its sum is unknown.
    expect(tableChecks(rows)).toHaveLength(1);
    const unread = [
      { reason: "formulaWithoutResult" as const, sheet: "Bilan", cell: "C4", formula: "B4*2" },
    ];
    expect(tableChecks(rows, unread)).toEqual([]);
    // An unread cell in another column or sheet leaves this total checked.
    const elsewhere = unread.map((u) => ({ ...u, cell: "D4" }));
    expect(tableChecks(rows, elsewhere)).toHaveLength(1);
  });

  it("sums the values above a total, within one table", () => {
    const checks = tableChecks([
      value({ value: "450", label: "Bureau 1", fragment: 1 }),
      value({ value: "300", label: "Bureau 2", fragment: 2 }),
      value({ value: "800", label: "Total", fragment: 3 }),
    ]);
    expect(checks).toHaveLength(1);
    expect(checks[0]).toMatchObject({ kind: "table_total", rule: "sum_balance" });
    expect(checks[0]?.inputs.map((i) => i.name)).toEqual(["total", "part.1", "part.2"]);
  });

  it("leaves a total to a person when a part above it cannot be taken", () => {
    const checks = tableChecks([
      value({
        value: "500",
        label: "Poste 1",
        unit: "W",
        kind: "power" as TableValue["kind"],
        header: "P (W)",
        fragment: 1,
      }),
      value({
        value: "500",
        label: "Poste 2",
        unit: "W",
        kind: "power" as TableValue["kind"],
        header: "P (W)",
        fragment: 2,
      }),
      value({
        value: "-100",
        label: "Abattement",
        unit: "W",
        kind: "power" as TableValue["kind"],
        header: "P (W)",
        fragment: 3,
      }),
      value({
        value: "900",
        label: "Total",
        unit: "W",
        kind: "power" as TableValue["kind"],
        header: "P (W)",
        fragment: 4,
      }),
    ]);
    expect(checks).toEqual([]);
  });

  it("never computes on a value read with two possible meanings", () => {
    const checks = tableChecks([
      value({
        value: "1.200",
        label: "Poste 1",
        unit: "W",
        kind: "power" as TableValue["kind"],
        ambiguous: true,
        fragment: 1,
      }),
      value({ value: "800", label: "Poste 2", unit: "W", kind: "power", fragment: 2 }),
      value({ value: "2000", label: "Total", unit: "W", kind: "power", fragment: 3 }),
    ]);
    expect(checks).toEqual([]);
  });

  it("checks subtotals on their rows and the grand total on the subtotals", () => {
    const v = (value: string, label: string, fragment: number) =>
      ({ value, label, unit: "W", kind: "power", header: "P (W)", fragment }) as const;
    const checks = tableChecks([
      value(v("100", "A1", 1)),
      value(v("200", "A2", 2)),
      value(v("300", "Sous-total A", 3)),
      value(v("400", "B1", 4)),
      value(v("500", "B2", 5)),
      value(v("900", "Sous-total B", 6)),
      value(v("1200", "Total général", 7)),
    ]);
    expect(checks.map((c) => c.inputs.map((i) => i.value))).toEqual([
      ["300", "100", "200"],
      ["900", "400", "500"],
      ["1200", "300", "900"],
    ]);
  });

  it("leaves a grand total to a person when rows follow the last subtotal", () => {
    const v = (value: string, label: string, fragment: number) =>
      ({ value, label, unit: "W", kind: "power", header: "P (W)", fragment }) as const;
    const checks = tableChecks([
      value(v("100", "A1", 1)),
      value(v("200", "A2", 2)),
      value(v("300", "Sous-total A", 3)),
      value(v("400", "B1", 4)),
      value(v("500", "B2", 5)),
      value(v("1200", "Total", 6)),
    ]);
    expect(checks.map((c) => c.inputs[0]?.value)).toEqual(["300"]);
  });

  it("finds a .docx table's column by position when its header states no unit", () => {
    const at = (row: number) =>
      ({ format: "docx", paragraph: row, cell: { table: 2, row, column: 1, span: 1 } }) as const;
    const checks = tableChecks([
      value({ value: "200", label: "Salle 1", header: null, anchor: at(1) }),
      value({ value: "150", label: "Salle 2", header: null, anchor: at(2) }),
      value({ value: "300", label: "Total", header: null, anchor: at(3) }),
    ]);
    expect(checks.map((c) => c.kind)).toEqual(["table_total"]);
  });

  it("allows a velocity the rounding of its flow and section can explain", () => {
    const anchor = {
      format: "docx" as const,
      paragraph: 1,
      cell: { table: 0, row: 1, column: 1, span: 1 },
    };
    const flow = value({ value: "100", unit: "m3/h", kind: "volume_flow", anchor });
    const area = value({ value: "0.03", unit: "m2", kind: "area", anchor });
    const stated = value({ value: "1.0", unit: "m/s", kind: "velocity", anchor });
    // 100 / 0.03 / 3600 = 0.926 m/s; with 100.5 over 0.025 it reaches 1.117: 1.0 is within reach.
    const allowance = Number(velocityAllowance(flow, area, stated));
    expect(allowance).toBeGreaterThan(1.0 - 100 / 0.03 / 3600);
    expect(allowance).toBeLessThan(0.3);
    // A section whose rounding reaches zero leaves the check to a person.
    expect(velocityAllowance(flow, { ...area, value: "0" }, stated)).toBeNull();
  });

  it("reads an index cited for the whole code only", () => {
    expect(citedIndices("Voir CVC-SYN-0010 indice C", "CVC-SYN-001")).toEqual([]);
    expect(citedIndices("Voir XCVC-SYN-001 indice C", "CVC-SYN-001")).toEqual([]);
    expect(citedIndices("Voir CVC-SYN-001 indice C", "CVC-SYN-001")).toHaveLength(1);
  });

  it("recomputes a velocity from its row", () => {
    const anchor = {
      format: "docx" as const,
      paragraph: 4,
      cell: { table: 1, row: 3, column: 0, span: 1 },
    };
    const checks = tableChecks([
      value({ value: "3600", anchor, header: "Débit" }),
      value({ value: "0.25", unit: "m2", kind: "area", anchor, header: "Section" }),
      value({ value: "4", unit: "m/s", kind: "velocity", anchor, header: "Vitesse" }),
    ]);
    expect(checks.map((c) => c.rule)).toEqual(["stated_duct_velocity"]);
  });

  it("sets supply against extract on a zone's row, and never compares a value with a requirement", () => {
    const at = (row: number, column: number) =>
      ({ format: "docx", paragraph: row, cell: { table: 1, row, column, span: 1 } }) as const;
    const checks = tableChecks([
      value({ value: "500", label: "Zone 1", header: "Soufflage (m3/h)", anchor: at(1, 1) }),
      value({ value: "450", label: "Zone 1", header: "Reprise (m3/h)", anchor: at(1, 2) }),
      value({ value: "6", unit: "m/s", kind: "velocity", header: "Vitesse", anchor: at(1, 3) }),
    ]);
    expect(checks.map((c) => [c.kind, c.rule])).toEqual([["table_balance", "sum_balance"]]);
    expect(checks[0]?.inputs.map((i) => [i.name, i.value])).toEqual([
      ["total", "500"],
      ["part.1", "450"],
    ]);
    expect(checks[0]?.requirement.threshold).toBe("1");
  });

  it("does not compare the row of a single room: it is counted (audit J4)", () => {
    const at = (row: number, column: number) =>
      ({ format: "docx", paragraph: row, cell: { table: 1, row, column, span: 1 } }) as const;
    const row = (n: number, label: string, supply: string, extract: string) => [
      value({ value: supply, label, header: "Soufflage (m3/h)", anchor: at(n, 1) }),
      value({ value: extract, label, header: "Reprise (m3/h)", anchor: at(n, 2) }),
    ];
    const values = [
      ...row(1, "Bureau 12 (CTA 01)", "300", "0"),
      ...row(2, "Sanitaires", "0", "300"),
      ...row(3, "Sous-total niveau 1", "300", "300"),
      ...row(4, "CTA 02", "900", "850"),
      ...row(5, "Total", "1200", "1150"),
    ];
    const balances = tableChecks(values).filter((c) => c.kind === "table_balance");
    expect(balances.map((c) => c.object.split(" | ")[0])).toEqual([
      "Sous-total niveau 1",
      "CTA 02",
      "Total",
    ]);
    expect(roomRowsNotBalanced(values)).toBe(2);
  });

  it("leaves a row with two supply columns to a person", () => {
    const at = (column: number) =>
      ({ format: "docx", paragraph: 1, cell: { table: 1, row: 1, column, span: 1 } }) as const;
    const checks = tableChecks([
      value({ value: "500", label: "Zone 1", header: "Soufflage (m3/h)", anchor: at(1) }),
      value({ value: "100", label: "Zone 1", header: "Air soufflé (m3/h)", anchor: at(2) }),
      value({ value: "450", label: "Zone 1", header: "Reprise (m3/h)", anchor: at(3) }),
    ]);
    expect(checks.filter((c) => c.kind === "table_balance")).toHaveLength(0);
  });
});

describe("R84: a run against the previous one", () => {
  const f = (id: string, objectKey: string, findingKey: string) => ({
    id,
    kind: "tag_gap" as const,
    objectKey,
    findingKey,
  });

  it("tells new, unchanged, changed and lifted", () => {
    const previous = [f("p1", "A", "k1"), f("p2", "B", "k2"), f("p3", "C", "k3")];
    const current = [f("c1", "A", "k1"), f("c2", "B", "k9"), f("c3", "D", "k4")];
    const { changes, lifted } = compareRuns(current, previous);
    expect([...changes.values()]).toEqual(["unchanged", "changed", "new"]);
    expect(lifted.map((l) => l.objectKey)).toEqual(["C"]);
  });

  it("brings a changed finding back to triage with the earlier triage shown", () => {
    const rows = [
      {
        findingKey: "k2",
        kind: "tag_gap" as const,
        objectKey: "B",
        status: "dismissed" as const,
        seq: 1,
      },
    ];
    expect(triageOf(f("c2", "B", "k9"), rows)).toMatchObject({
      current: null,
      earlier: { status: "dismissed" },
    });
    expect(triageOf(f("c1", "B", "k2"), rows)).toMatchObject({ current: { status: "dismissed" } });
  });
});
