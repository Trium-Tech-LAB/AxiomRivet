import { describe, expect, it } from "vitest";
import { compareRevisions, compilePattern, matchFiles, parseDate } from "@/lib/chains/pattern";

const regex = (pattern: string) => {
  const compiled = compilePattern(pattern);
  if (!compiled.ok) throw new Error(compiled.error);
  return compiled;
};

describe("compilePattern", () => {
  it.each([
    ["{revision}_x", "missingCode"],
    ["{code}_x", "missingRevision"],
    ["{code}_{revision}_{code}", "repeatedField"],
    ["{code}_{revision}_{phase}", "unknownField"],
    ["{code}{revision}", "adjacentFields"],
    ["{code}_*{revision}", "adjacentFields"],
    ["{code}_{revision}_*_*_*", "tooManyWildcards"],
    [`{code}_{revision}_${"x".repeat(200)}`, "tooLong"],
  ])("refuses %j (%s)", (pattern, error) => {
    expect(compilePattern(pattern)).toEqual({ ok: false, error });
  });

  it("treats every other character literally, including regular-expression syntax", () => {
    const r = regex("{code}(+){revision}");
    expect(matchFiles(["A(+)B.pdf", "AxB.pdf"], r).map((m) => m.ok)).toEqual([true, false]);
  });
});

describe("matchFiles", () => {
  const files = [
    "CVC-SYN-001_INDA_VISA3.pdf",
    "CVC-SYN-001_INDB_VISA2.pdf",
    "CVC-SYN-001_INDC_VISA1.PDF",
    "CVC-SYN-001_INDB_VISA2-copie.pdf",
    "Notice CTA.pdf",
    "CVC-SYN-001_INDD_VISA1.xlsx",
  ];

  it("reads the fields of every matching file and lists the others with their reason", () => {
    expect(matchFiles(files, regex("{code}_IND{revision}_VISA{reviewCode}"))).toEqual(
      [
        {
          fileName: files[0],
          ok: true,
          fields: { documentCode: "CVC-SYN-001", revision: "A", reviewCode: "3", returnedOn: null },
        },
        {
          fileName: files[1],
          ok: true,
          fields: { documentCode: "CVC-SYN-001", revision: "B", reviewCode: "2", returnedOn: null },
        },
        {
          fileName: files[2],
          ok: true,
          fields: { documentCode: "CVC-SYN-001", revision: "C", reviewCode: "1", returnedOn: null },
        },
        // "2-copie" is a review code here: the pattern says so, the preview shows it.
        {
          fileName: files[3],
          ok: true,
          fields: {
            documentCode: "CVC-SYN-001",
            revision: "B",
            reviewCode: "2-copie",
            returnedOn: null,
          },
        },
        { fileName: files[4], ok: false, reason: "noMatch" },
        { fileName: files[5], ok: false, reason: "notPdf" },
      ].map((m, i) =>
        // Revision B is given by two files: neither is chosen.
        i === 1 || i === 3 ? { fileName: m.fileName, ok: false, reason: "duplicateRevision" } : m,
      ),
    );
  });

  it("matches a suffix only where the pattern allows one", () => {
    const name = ["CVC-SYN-001_INDB_VISA2-copie.pdf"];
    expect(matchFiles(name, regex("{code}_IND{revision}_VISA{reviewCode}"))[0]).toMatchObject({
      fields: { reviewCode: "2-copie" },
    });
    expect(matchFiles(name, regex("{code}_IND{revision}_VISA2"))[0]).toEqual({
      fileName: name[0],
      ok: false,
      reason: "noMatch",
    });
  });

  it("reads and checks a date field", () => {
    const r = regex("{code}_{revision}_{date}");
    expect(matchFiles(["N-01_B_14.03.2026.pdf", "N-01_C_2026-02-30.pdf"], r)).toEqual([
      {
        fileName: "N-01_B_14.03.2026.pdf",
        ok: true,
        fields: { documentCode: "N-01", revision: "B", reviewCode: null, returnedOn: "2026-03-14" },
      },
      { fileName: "N-01_C_2026-02-30.pdf", ok: false, reason: "invalidDate" },
    ]);
  });
});

describe("matchFiles: what the user did not write is never guessed", () => {
  it("lists a name the pattern can split in two ways as ambiguous", () => {
    expect(matchFiles(["CVC_SYN_001_B.pdf"], regex("{code}_{revision}"))).toEqual([
      { fileName: "CVC_SYN_001_B.pdf", ok: false, reason: "ambiguous" },
    ]);
    expect(matchFiles(["CVC-SYN-001_B.pdf"], regex("{code}_{revision}"))[0]).toMatchObject({
      ok: true,
      fields: { documentCode: "CVC-SYN-001", revision: "B" },
    });
  });

  it("reads one code from the NFC and NFD spellings of a name", () => {
    const nfc = "D\u00c9S-1_A.pdf";
    const nfd = nfc.normalize("NFD");
    expect(
      matchFiles([nfc, nfd], regex("{code}_{revision}")).map((m) => (m.ok ? m : m.reason)),
    ).toEqual(["duplicateRevision", "duplicateRevision"]);
  });

  it("lists a field longer than the database accepts", () => {
    expect(matchFiles([`X_${"9".repeat(51)}.pdf`], regex("{code}_{revision}"))[0]).toMatchObject({
      ok: false,
      reason: "tooLong",
    });
  });

  it("stays polynomial on the worst pattern allowed and the longest file name", () => {
    // Four fields and two wildcards, every one separated, against 255 characters that almost
    // match: an exponential expression would not end; this one ends in milliseconds.
    const worst = regex("{code}_{revision}_{reviewCode}_{date}_*_*!");
    const started = performance.now();
    expect(matchFiles([`${"a_".repeat(125)}a.pdf`], worst)[0]).toMatchObject({ reason: "noMatch" });
    expect(performance.now() - started).toBeLessThan(5000);
  });
});

describe("parseDate", () => {
  it.each([
    ["2026-03-14", "2026-03-14"],
    ["20260314", "2026-03-14"],
    ["14/03/2026", "2026-03-14"],
    ["31.04.2026", null],
    ["2026-3-14", null],
  ])("%j gives %j", (text, iso) => {
    expect(parseDate(text)).toBe(iso);
  });
});

describe("compareRevisions", () => {
  it("orders numbers numerically and letters alphabetically", () => {
    expect(["10", "2", "1"].sort(compareRevisions)).toEqual(["1", "2", "10"]);
    expect(["C", "a", "B"].sort(compareRevisions)).toEqual(["a", "B", "C"]);
    // Equal under natural order: code-point order decides, whatever the input order.
    expect(["a", "A"].sort(compareRevisions)).toEqual(["A", "a"]);
    expect(["A", "a"].sort(compareRevisions)).toEqual(["A", "a"]);
  });
});
