import { describe, expect, it } from "vitest";
import { parseReferenceCsv, records, separatorOf } from "@/lib/reference/csv";

// R17: the CSV of references, clauses and typed values. Invented references only (FAB-STD-...).

const bytes = (text: string) => new TextEncoder().encode(text);

describe("CSV records", () => {
  it("reads quoted fields, doubled quotes, CRLF and the separator of the header", () => {
    expect(separatorOf("kind;reference;clause")).toBe(";");
    expect(separatorOf("kind,reference,clause")).toBe(",");
    expect(records('a,"b, c","d ""e"""\r\n\r\nf,g,h\n', ",")).toEqual([
      { line: 1, fields: ["a", "b, c", 'd "e"'] },
      { line: 3, fields: ["f", "g", "h"] },
    ]);
    expect(records('a;"two\nlines";b\nc;d;e', ";")).toEqual([
      { line: 1, fields: ["a", "two\nlines", "b"] },
      { line: 3, fields: ["c", "d", "e"] },
    ]);
  });
});

describe("the CSV of references", () => {
  it("groups lines per text, counts every line and refuses each bad one with its reason", () => {
    const csv = [
      "﻿Kind;Reference;Title;Edition_on;Clause;Requirement;Quantity_kind;Comparator;Threshold;Unit",
      "voluntary_standard;FAB-STD-0201;Ventilation fabriquée;2020-05-01;5.2;;;;;",
      "voluntary_standard;FAB-STD-0201;;2020-05-01;5.3;Vitesse en gaine principale;velocity;≤;4;m/s",
      "voluntary_standard;FAB-STD-0201;;2020-05-01;5.3;Débit par occupant;;;;",
      "regulation;FAB-REG-0001;;;12;;;;;",
      "standard;FAB-STD-0202;;;1;;;;;",
      "voluntary_standard;FAB-STD-0201;Autre titre;2020-05-01;6;;;;;",
      "voluntary_standard;FAB-STD-0201;;2020-05-01;not a clause;;;;;",
      "voluntary_standard;FAB-STD-0201;;2020-13-01;7;;;;;",
      "voluntary_standard;FAB-STD-0201;;2020-05-01;8;Pression;pressure;le;;Pa",
      "voluntary_standard;FAB-STD-0201;;2020-05-01;9;;velocity;le;4;m/s",
      "",
    ].join("\n");
    const parsed = parseReferenceCsv(bytes(csv));
    if (!parsed.ok) throw new Error(parsed.error);
    expect(parsed.rows).toBe(10);
    expect(parsed.refused).toEqual([
      { line: 6, error: "kind" },
      { line: 7, error: "conflict" },
      { line: 8, error: "clause" },
      { line: 9, error: "date" },
      { line: 10, error: "quantity" },
      { line: 11, error: "quantity" },
    ]);
    expect(parsed.texts).toEqual([
      {
        kind: "voluntary_standard",
        reference: "FAB-STD-0201",
        title: "Ventilation fabriquée",
        editionOn: "2020-05-01",
        inForceOn: null,
        withdrawnOn: null,
        clauses: ["5.2", "5.3"],
        lines: [
          { line: 2, clause: "5.2" },
          { line: 3, clause: "5.3" },
          { line: 4, clause: "5.3" },
        ],
        requirements: [
          {
            line: 3,
            clause: "5.3",
            requirement: {
              text: "Vitesse en gaine principale",
              quantity: { kind: "velocity", comparator: "le", threshold: "4", unit: "m/s" },
            },
          },
          { line: 4, clause: "5.3", requirement: { text: "Débit par occupant", quantity: null } },
        ],
      },
      {
        kind: "regulation",
        reference: "FAB-REG-0001",
        title: null,
        editionOn: null,
        inForceOn: null,
        withdrawnOn: null,
        clauses: ["12"],
        lines: [{ line: 5, clause: "12" }],
        requirements: [],
      },
    ]);
  });

  it("refuses a file without the required columns, an empty one and a too long one", () => {
    expect(parseReferenceCsv(bytes("reference,clause\nFAB-STD-1,1"))).toEqual({
      ok: false,
      error: "header",
      missing: ["kind"],
    });
    expect(parseReferenceCsv(bytes(""))).toEqual({ ok: false, error: "empty" });
    const many = ["kind,reference,clause", ...Array(5001).fill("regulation,FAB-REG-1,1")];
    expect(parseReferenceCsv(bytes(many.join("\n")))).toEqual({ ok: false, error: "tooManyRows" });
  });
});
