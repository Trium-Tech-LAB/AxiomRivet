// R103: what the archive does to the rows it reads.
import { describe, expect, it } from "vitest";
import { archiveRows, cell, dropTenderChildren, type Scope } from "@/lib/archive/rules";

const scope: Scope = {
  standardDocuments: new Set(["std"]),
  fragmentDocument: new Map([
    ["f-std", "std"],
    ["f-cctp", "cctp"],
  ]),
  versionFragment: new Map([
    ["v-std", "f-std"],
    ["v-cctp", "f-cctp"],
  ]),
};

describe("the rows of an archived table", () => {
  it("drops the fragments of a standard's text and keeps the others", () => {
    const { rows, dropped } = archiveRows(
      "fragment",
      [
        { id: "f-std", document_id: "std", text: "invented standard text" },
        { id: "f-cctp", document_id: "cctp", text: "specification text" },
      ],
      scope,
    );
    expect(rows.map((r) => r.id)).toEqual(["f-cctp"]);
    expect(dropped).toEqual(["f-std"]);
  });

  it("empties a passage copied from a standard's fragment, directly or through a requirement", () => {
    const question = archiveRows(
      "pm_question",
      [
        { id: "q1", fragment_id: "f-std", passage: "copied", body: "kept" },
        { id: "q2", fragment_id: "f-cctp", passage: "copied", body: "kept" },
      ],
      scope,
    ).rows;
    expect(question).toEqual([
      { id: "q1", fragment_id: "f-std", passage: null, body: "kept" },
      { id: "q2", fragment_id: "f-cctp", passage: "copied", body: "kept" },
    ]);
    const row = archiveRows(
      "datasheet_row",
      [{ id: "d1", fragment_id: null, requirement_version_id: "v-std", requirement_passage: "x" }],
      scope,
    ).rows[0];
    expect(row?.requirement_passage).toBeNull();
  });

  it("drops a row of a tender kind, whatever its table", () => {
    const { rows, dropped } = archiveRows(
      "feedback",
      [
        { id: "a", subject_kind: "tender_finding" },
        { id: "b", subject_kind: "check_result" },
        { id: "c", result_kind: "tender_item" },
      ],
      scope,
    );
    expect(rows.map((r) => r.id)).toEqual(["b"]);
    expect(dropped).toEqual(["a", "c"]);
  });
});

describe("a register's cell", () => {
  it("writes a structure as JSON and cuts a text at the spreadsheet's limit", () => {
    expect(cell(null)).toBeNull();
    expect(cell(3)).toBe(3);
    expect(cell({ a: 1 })).toBe('{"a":1}');
    const long = cell("x".repeat(40_000));
    expect(typeof long === "string" && long.length).toBe(32_767);
  });
});

describe("the rows that point at a tender row", () => {
  it("are left out with it, and so are the rows that point at them", () => {
    const tables = {
      sampled_audit_item: [{ id: "i2", result_kind: "check_result" }],
      sampled_audit_verdict: [
        { id: "v1", item_id: "i1" },
        { id: "v2", item_id: "i2" },
      ],
      verdict_note: [{ id: "n1", verdict_id: "v1" }],
      pm_question: [{ id: "q1", fragment_id: "f-std" }],
    };
    expect(dropTenderChildren(tables, ["i1"]).sort()).toEqual(["n1", "v1"]);
    expect(tables.sampled_audit_verdict.map((r) => r.id)).toEqual(["v2"]);
    expect(tables.verdict_note).toEqual([]);
    expect(tables.pm_question).toHaveLength(1);
  });
});
