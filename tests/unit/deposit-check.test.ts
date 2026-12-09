// R102: the form check of an index's files (pure) and the transmittal slip, in both locales.
import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { formFindings } from "@/lib/deposit-check/check";
import {
  type DepositedIndex,
  selectDeposited,
  transmittalSlip,
} from "@/lib/deposit-check/deposit-check.server";
import { readSample } from "@/lib/intake/sample.server";
import { fixtureBytes } from "../db/deposit-setup";

const expected = { code: "CVC-PLN-101", index: "B" };
const file = (fileName: string, titleBlock: string | null) => ({
  documentId: "d",
  fileName,
  titleBlock,
});

describe("formFindings", () => {
  it("finds nothing when the name and the title block agree with the register", () => {
    expect(
      formFindings(expected, [file("CVC-PLN-101_IndB.pdf", "Plan CVC-PLN-101 Indice B")]),
    ).toEqual([]);
  });

  it("keeps the earlier indices of a title block, and reads the first index of a name", () => {
    // A title block lists its history: B among A and B is the register's index.
    expect(
      formFindings(expected, [
        file("CVC PLN 101 IND B (ex IND A).pdf", "CVC-PLN-101 IND A ... IND B"),
      ]),
    ).toEqual([]);
    expect(
      formFindings(expected, [file("CVC-PLN-101_IndA_IndB.pdf", "CVC-PLN-101 IND B")]),
    ).toEqual([expect.objectContaining({ kind: "indexDiffers", source: "fileName", found: "A" })]);
  });

  it("lists another index, a missing index and a missing code, by source", () => {
    expect(
      formFindings(expected, [file("CVC-PLN-101_IndC.pdf", "Plan sans code ni indice")]).map((f) =>
        "source" in f ? [f.source, f.kind, f.found] : [f.kind],
      ),
    ).toEqual([
      ["fileName", "indexDiffers", "C"],
      ["titleBlock", "codeMissing", null],
      ["titleBlock", "indexMissing", null],
    ]);
    expect(formFindings(expected, [file("plan.pdf", "CVC-PLN-101 REV B")])).toEqual([
      expect.objectContaining({ source: "fileName", kind: "codeMissing" }),
      expect.objectContaining({ source: "fileName", kind: "indexMissing" }),
    ]);
  });

  it("reads 01 and 1 as one index, and letters in any case", () => {
    expect(
      formFindings({ code: "NDC-01", index: "1" }, [file("NDC-01 ind 01.docx", "NDC-01 Rev 1")]),
    ).toEqual([]);
    expect(formFindings(expected, [file("cvc-pln-101-indb.pdf", "cvc-pln-101 indice b")])).toEqual(
      [],
    );
  });

  it("does not read an index inside a word", () => {
    expect(formFindings(expected, [file("CVC-PLN-101_INDEX_B.pdf", "CVC-PLN-101 INDEX")])).toEqual([
      expect.objectContaining({ source: "fileName", kind: "indexMissing" }),
      expect.objectContaining({ source: "titleBlock", kind: "indexMissing" }),
    ]);
  });

  it("lists a title block at a newer index than the register, its history aside", () => {
    expect(
      formFindings(expected, [file("CVC-PLN-101_IndB.pdf", "CVC-PLN-101 IND A IND B IND C")]),
    ).toEqual([
      expect.objectContaining({ source: "titleBlock", kind: "indexDiffers", found: "C" }),
    ]);
    expect(
      formFindings({ code: "NDC-01", index: "2" }, [
        file("NDC-01 Rev 2.docx", "NDC-01 Rev 10 Rev 2"),
      ]),
    ).toEqual([
      expect.objectContaining({ source: "titleBlock", kind: "indexDiffers", found: "10" }),
    ]);
  });

  it("reads the register's own label, and no index inside the code or a word", () => {
    expect(
      formFindings({ code: "CVC-PLN-101", index: "A1" }, [
        file("CVC-PLN-101 IND A1.pdf", "CVC-PLN-101 Indice A1"),
      ]),
    ).toEqual([]);
    expect(
      formFindings({ code: "CVC-IND-01", index: "B" }, [
        file("CVC-IND-01 IND B.pdf", "CVC-IND-01 Ind B"),
      ]),
    ).toEqual([]);
    // "Revu par" is no index U in a title block; a file name may join "IndB".
    expect(
      formFindings(expected, [file("CVC-PLN-101_IndB.pdf", "CVC-PLN-101 Revu par J. D.")]),
    ).toEqual([expect.objectContaining({ source: "titleBlock", kind: "indexMissing" })]);
  });

  it("lists a file without text as not read, and an index without files", async () => {
    // A scan has no text layer: the title block the intake reads is empty.
    expect((await readSample("scan.pdf", fixtureBytes("scan.pdf"))).text.trim()).toBe("");
    expect(formFindings(expected, [file("CVC-PLN-101_IndB.pdf", null)])).toEqual([
      { kind: "notRead", documentId: "d", fileName: "CVC-PLN-101_IndB.pdf" },
    ]);
    expect(formFindings(expected, [])).toEqual([{ kind: "noFile" }]);
  });
});

const deposited: DepositedIndex[] = [
  {
    entryId: "e1",
    code: "CVC-PLN-101",
    title: "Plan RDC",
    index: "B",
    depositedOn: "2026-12-08",
    files: 1,
  },
  {
    entryId: "e1",
    code: "CVC-PLN-101",
    title: "Plan RDC",
    index: "A",
    depositedOn: "2026-11-02",
    files: 2,
  },
  {
    entryId: "e2",
    code: "NDC-01",
    title: "Note de calcul",
    index: "1",
    depositedOn: "2026-11-30",
    files: 1,
  },
];

async function rowsOf(bytes: Uint8Array) {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(bytes.buffer as ArrayBuffer);
  const sheet = workbook.worksheets[0];
  const rows: unknown[][] = [];
  sheet?.eachRow((row) => rows.push((row.values as unknown[]).slice(1)));
  return { name: sheet?.name, rows };
}

describe("the transmittal slip", () => {
  it("lists exactly the selected indices, each once", () => {
    const picked = selectDeposited(deposited, [
      { entryId: "e2", index: "1" },
      { entryId: "e1", index: "B" },
      { entryId: "e2", index: "1" },
    ]);
    expect(picked?.map((r) => [r.code, r.index])).toEqual([
      ["CVC-PLN-101", "B"],
      ["NDC-01", "1"],
    ]);
    // An index that is not deposited refuses the slip rather than shortening it.
    expect(selectDeposited(deposited, [{ entryId: "e1", index: "C" }])).toBeNull();
  });

  it("is written in the locale active at export time", async () => {
    const picked = selectDeposited(deposited, [{ entryId: "e1", index: "A" }]) ?? [];
    expect(await rowsOf(await transmittalSlip(picked, "en"))).toEqual({
      name: "Transmittal",
      rows: [
        ["Code", "Title", "Index", "Deposited on", "Files"],
        ["CVC-PLN-101", "Plan RDC", "A", "11/2/26", 2],
      ],
    });
    expect(await rowsOf(await transmittalSlip(picked, "fr"))).toEqual({
      name: "Bordereau",
      rows: [
        ["Code", "Titre", "Indice", "Déposé le", "Fichiers"],
        ["CVC-PLN-101", "Plan RDC", "A", "02/11/2026", 2],
      ],
    });
  });
});
