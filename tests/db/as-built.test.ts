import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ExcelJS from "exceljs";
import { unzipSync } from "fflate";
import { beforeAll, describe, expect, it } from "vitest";
import { translate } from "@/i18n";
import { archiveAsBuilt, exportAsBuilt, readAsBuilt } from "@/lib/as-built/as-built.server";
import { importExecutionFile } from "@/lib/execution/import.server";
import { NOTE_DOCX, NOTE_PDF } from "../fixtures/calc-notes";
import { settleInventory } from "./deposit-setup";
import { deposit, importReturn, must, newEntry, registerTeam, TODAY } from "./register-setup";

// R45 (step 64 of docs/PLAN-v3.md): the index of the as-built file lists exactly the latest
// validated revision of each entry, per work package, with the code that validated it and its
// file as stored; the others apart with their status; the archive's digests match the stored
// files; the export holds the same lines in both languages.

const file = (name: string) => ({
  name,
  type: "",
  bytes: new Uint8Array(
    readFileSync(fileURLToPath(new URL(`../fixtures/files/${name}`, import.meta.url))),
  ),
});

let t: Awaited<ReturnType<typeof registerTeam>>;
const wp: Record<string, string> = {};
const entry: Record<string, string> = {};
const stored: Record<string, string> = {};

beforeAll(async () => {
  t = await registerTeam();
  for (const code of ["A", "B"])
    wp[code] = await must(
      t.owner.db.rpc("create_work_package", {
        p_project_id: t.projectId,
        p_code: code,
        p_name: code,
        p_trade: "hvac",
      }),
    );
  await must(
    t.owner.db
      .from("review_code_meaning")
      .insert([
        { project_id: t.projectId, code: "VSO", meaning: "accepted" },
        { project_id: t.projectId, code: "VAO", meaning: "resubmit" },
      ])
      .select("id"),
  );
  // E1 (A): index A returned to resubmit, index B accepted; a file for each index, read and
  // inventoried before its verification as any calculation note's.
  const e1 = await newEntry(t.owner.db, t.projectId, "DOE-E1", {
    kind: "calculation_note",
    work_package_id: wp.A,
  });
  entry.E1 = e1;
  const readNote = (index: string, name: string) => async () => {
    const read = await importExecutionFile(t.owner.db, t.projectId, file(name), {
      entryId: e1,
      index,
    });
    if (!read.ok) throw new Error(read.error);
    await settleInventory(t.checker.db, read.documentId);
    stored.E1 = read.documentId;
  };
  await deposit(t, e1, "A", TODAY, readNote("A", NOTE_DOCX.file));
  await importReturn(t.owner.db, t.projectId, "DOE-E1", "A", "VAO", []);
  await deposit(t, e1, "B", TODAY, readNote("B", NOTE_PDF.file));
  await importReturn(t.owner.db, t.projectId, "DOE-E1", "B", "VSO", []);
  // E2 (B): returned to resubmit; E3 (no package): never submitted; E4 (A): accepted, no file.
  entry.E2 = await newEntry(t.owner.db, t.projectId, "DOE-E2", {
    kind: "drawing",
    work_package_id: wp.B,
  });
  await deposit(t, entry.E2, "A");
  await importReturn(t.owner.db, t.projectId, "DOE-E2", "A", "VAO", []);
  entry.E3 = await newEntry(t.owner.db, t.projectId, "DOE-E3", { kind: "drawing" });
  entry.E4 = await newEntry(t.owner.db, t.projectId, "DOE-E4", {
    kind: "drawing",
    work_package_id: wp.A,
  });
  await deposit(t, entry.E4, "A");
  await importReturn(t.owner.db, t.projectId, "DOE-E4", "A", "VSO", []);
}, 180_000);

describe("R45 as-built index", () => {
  it("lists exactly the latest validated revision of each entry, the others apart", async () => {
    const index = await readAsBuilt(t.owner.db, t.projectId);
    expect(
      index.lines.map((l) => [l.code, l.revision, l.reviewCode, l.basis, l.workPackageId]),
    ).toEqual([
      ["DOE-E1", "B", "VSO", "review_code", wp.A],
      ["DOE-E4", "A", "VSO", "review_code", wp.A],
    ]);
    const e1 = index.lines[0];
    expect(e1?.depositedOn).toBe(TODAY);
    expect(e1?.returnedOn).toBe("2025-11-20");
    expect(e1?.file?.documentId).toBe(stored.E1);
    expect(index.lines[1]?.file).toBeNull();
    expect(index.apart.map((l) => [l.code, l.status, l.reason])).toEqual([
      ["DOE-E2", "in_progress", { derived: "resubmit", code: "VAO" }],
      ["DOE-E3", "to_do", { derived: "no_submission", code: null }],
    ]);
  });

  it("puts the stored files in an archive whose digests match them, and leaves out a mismatch", async () => {
    const index = await readAsBuilt(t.owner.db, t.projectId);
    const code = (id: string | null) => (id === wp.A ? "A" : id === wp.B ? "B" : "");
    const result = await archiveAsBuilt(t.owner.db, index.lines, code);
    if (!result.ok) throw new Error(result.error);
    expect(result.included).toBe(1);
    const files = unzipSync(result.bytes);
    const sums = new TextDecoder().decode(files["SHA256SUMS.txt"]).trim().split("\n");
    expect(sums).toHaveLength(1);
    const [digest, path] = (sums[0] ?? "").split("  ");
    expect(path).toBe(`A/${NOTE_PDF.file}`);
    const bytes = files[path as string] as Uint8Array;
    expect(createHash("sha256").update(bytes).digest("hex")).toBe(digest);
    expect(digest).toBe(index.lines[0]?.file?.sha256);
    expect(createHash("sha256").update(file(NOTE_PDF.file).bytes).digest("hex")).toBe(digest);

    // A file whose recorded digest no longer matches its bytes is named and left out.
    const tampered = index.lines.map((l) =>
      l.file ? { ...l, file: { ...l.file, sha256: "0".repeat(64) } } : l,
    );
    expect(await archiveAsBuilt(t.owner.db, tampered, code)).toEqual({
      ok: false,
      error: "empty",
    });
  });

  it("refuses an outsider the index: nothing is read", async () => {
    const index = await readAsBuilt(t.outsider.db, t.projectId);
    expect(index).toEqual({ lines: [], apart: [] });
  });

  for (const locale of ["en", "fr"] as const)
    it(`exports the same lines in ${locale}`, async () => {
      const index = await readAsBuilt(t.owner.db, t.projectId);
      const bytes = await exportAsBuilt(index, (id) => (id === wp.A ? "A" : "B"), locale);
      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.load(bytes.buffer as ArrayBuffer);
      const [sheet, apart] = workbook.worksheets;
      expect(sheet?.name).toBe(translate(locale, "asBuilt.export.sheet"));
      expect(sheet?.getRow(1).getCell(1).value).toBe(
        translate(locale, "asBuilt.columns.workPackage"),
      );
      expect(sheet?.rowCount).toBe(1 + index.lines.length);
      expect(sheet?.getRow(2).getCell(2).value).toBe("DOE-E1");
      expect(sheet?.getRow(2).getCell(8).value).toBe(
        translate(locale, "asBuilt.basis.review_code"),
      );
      expect(apart?.rowCount).toBe(1 + index.apart.length);
      expect(apart?.getRow(2).getCell(5).value).toBe(
        translate(locale, "register.statuses.in_progress"),
      );
    });
});
