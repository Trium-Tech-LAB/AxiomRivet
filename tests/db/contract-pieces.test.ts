import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { assessComment } from "@/lib/assessment/assess.server";
import { SimulatedModel } from "@/lib/llm";
import { importSpecificationFile, type PieceOptions } from "@/lib/specification/import.server";
import { BASELINE_DRAWINGS, CCAP_DOCX, DPGF_XLSX } from "../fixtures/baseline";
import { CCTP_NUMBERED } from "../fixtures/expected";
import { type Db, newUser, ownerSql, serviceClient, storedAt, storedRow } from "./helpers";

// R8 (first half of step 42): every piece kind imports with its kind, effective date and work
// packages; a DPGF is read row by row with its reconciliation; drawings are listed, not read.

const file = (name: string) => ({
  name,
  type: "application/octet-stream",
  bytes: new Uint8Array(
    readFileSync(fileURLToPath(new URL(`../fixtures/files/${name}`, import.meta.url))),
  ),
});

const DPGF: PieceOptions = {
  kind: "dpgf",
  dpgf: { sheet: DPGF_XLSX.sheet, mapping: DPGF_XLSX.mapping },
};

async function newProject(db: Db): Promise<string> {
  const project = await db.from("project").insert({ name: "Baseline test" }).select().single();
  if (project.error) throw project.error;
  return project.data.id;
}

async function importPiece(db: Db, projectId: string, name: string, options: PieceOptions) {
  const result = await importSpecificationFile(db, projectId, file(name), options);
  if (!result.ok) throw new Error(`import of ${name} failed: ${result.error}`);
  return result.documentId;
}

async function workPackage(db: Db, projectId: string, code: string) {
  const id = await db.rpc("create_work_package", {
    p_project_id: projectId,
    p_code: code,
    p_name: `Lot ${code}`,
    p_trade: "hvac",
  });
  if (id.error) throw id.error;
  return id.data;
}

describe("contract baseline import", () => {
  it("imports a CCTP, a CCAP and a DPGF with kinds, dates, packages and reconciliation", async () => {
    const { db } = await newUser();
    const projectId = await newProject(db);
    const hvac = await workPackage(db, projectId, "CVC");
    const cctp = await importPiece(db, projectId, CCTP_NUMBERED.file, {});
    const ccap = await importPiece(db, projectId, CCAP_DOCX.file, {
      kind: "ccap",
      effectiveOn: "2026-11-15",
      workPackageIds: [hvac],
    });
    const dpgf = await importPiece(db, projectId, DPGF_XLSX.file, DPGF);

    const pieces = await db
      .from("document")
      .select(
        "id, piece_kind, source_entry_count, skipped_entries, document_work_package(work_package_id)",
      )
      .eq("project_id", projectId);
    const byId = new Map((pieces.data ?? []).map((p) => [p.id, p]));
    expect(byId.get(cctp)).toMatchObject({ piece_kind: "cctp", source_entry_count: null });
    expect(byId.get(ccap)?.document_work_package).toEqual([{ work_package_id: hvac }]);
    expect(byId.get(dpgf)).toMatchObject({
      piece_kind: "dpgf",
      source_entry_count: DPGF_XLSX.sourceEntries,
      document_work_package: [],
    });
    const skipped = (byId.get(dpgf)?.skipped_entries ?? []) as {
      anchor: { cell: string };
      reason: string;
    }[];
    expect(skipped.map((s) => ({ cell: s.anchor.cell, reason: s.reason }))).toEqual(
      DPGF_XLSX.skipped,
    );

    // Reconciliation: every counted row is a fragment or a skipped row; prices never read.
    const rows = await db
      .from("fragment")
      .select("row_number, cell, sheet, page, text")
      .eq("document_id", dpgf)
      .order("ordinal");
    expect(rows.data?.map((r) => ({ row: r.row_number, cell: r.cell, text: r.text }))).toEqual(
      DPGF_XLSX.fragments,
    );
    expect(rows.data?.every((r) => r.sheet === DPGF_XLSX.sheet && r.page === null)).toBe(true);
    expect(DPGF_XLSX.fragments.length + DPGF_XLSX.skipped.length).toBe(DPGF_XLSX.sourceEntries);
    for (const price of DPGF_XLSX.prices)
      expect(rows.data?.some((r) => r.text.includes(price))).toBe(false);

    const ccapText = await db.from("fragment").select("text").eq("document_id", ccap);
    expect(ccapText.data?.some((f) => f.text.includes(CCAP_DOCX.precedencePassage))).toBe(true);

    // The baseline holds the three pieces; the CCAP from the date given at import.
    const today = new Date().toISOString().slice(0, 10);
    const inForce = await db.rpc("baseline_in_force", { p_project_id: projectId });
    expect(
      Object.fromEntries((inForce.data ?? []).map((r) => [r.piece_kind, r.effective_on])),
    ).toEqual({ cctp: today, ccap: "2026-11-15", dpgf: today });

    // The order of precedence the CCAP states, recorded by a person with its citation.
    const ccapFragment = await db
      .from("fragment")
      .select("id")
      .eq("document_id", ccap)
      .like("text", `%${CCAP_DOCX.precedencePassage}%`)
      .single();
    const order = await db.rpc("record_precedence_order", {
      p_project_id: projectId,
      p_ranks: CCAP_DOCX.precedence.map((kind) => ({ piece_kind: kind })),
      p_citation_fragment_id: ccapFragment.data?.id,
      p_citation_passage: CCAP_DOCX.precedencePassage,
    });
    expect(order.error).toBeNull();
  });

  it("imports a DPGF and drawings without any CCTP, and a remark cites the DPGF row", async () => {
    const { db } = await newUser();
    const projectId = await newProject(db);
    const dpgf = await importPiece(db, projectId, DPGF_XLSX.file, DPGF);
    const drawings = await Promise.all(
      BASELINE_DRAWINGS.map((name) => importPiece(db, projectId, name, { kind: "drawing" })),
    );

    // Drawings are listed in the baseline and not read.
    const drawingFragments = await db.from("fragment").select("id").in("document_id", drawings);
    expect(drawingFragments.data).toEqual([]);
    const inForce = await db.rpc("baseline_in_force", { p_project_id: projectId });
    expect((inForce.data ?? []).map((r) => r.piece_kind).sort()).toEqual([
      "dpgf",
      "drawing",
      "drawing",
    ]);

    // A remark on the quantity of fire dampers: the simulated model cites the best candidate.
    const sheet = await serviceClient()
      .from("document")
      .insert({
        project_id: projectId,
        type: "review_sheet",
        file_name: "visa.xlsx",
        ...storedRow(projectId),
        source_entry_count: 1,
      })
      .select("id")
      .single();
    if (sheet.error) throw sheet.error;
    const comment = await serviceClient()
      .from("comment")
      .insert({
        project_id: projectId,
        document_id: sheet.data.id,
        ordinal: 0,
        anchor: { kind: "cell", sheet: "Visa", cell: "C2" },
        original_text: DPGF_XLSX.remark,
      })
      .select("id")
      .single();
    if (comment.error) throw comment.error;
    await assessComment(db, new SimulatedModel(), comment.data.id);
    const cited = await db
      .from("current_assessment")
      .select("citation(passage, fragment(document_id, sheet, row_number, cell))")
      .eq("comment_id", comment.data.id)
      .single();
    expect(cited.data?.citation).toEqual([
      {
        passage: DPGF_XLSX.fragments.find((f) => f.row === DPGF_XLSX.remarkRow)?.text,
        fragment: { document_id: dpgf, sheet: DPGF_XLSX.sheet, row_number: 5, cell: "B5" },
      },
    ]);
  });

  it("refuses a change order, a fragment on a drawing and a package of another project", async () => {
    const { db } = await newUser();
    const projectId = await newProject(db);
    const other = await workPackage(db, await newProject(db), "AUTRE");
    const rpc = (extra: Record<string, unknown>) =>
      db.rpc("import_specification", {
        p_project_id: projectId,
        p_file_name: "piece.pdf",
        ...storedAt(projectId),
        p_fragments: [{ ordinal: 0, text: "Texte." }],
        ...extra,
      });

    expect((await rpc({ p_piece_kind: "change_order" })).error?.code).toBe("22023");
    expect((await rpc({ p_piece_kind: "drawing" })).error?.code).toBe("23514");
    // A page and a sheet at once, or a cell off its row, is refused.
    expect(
      (
        await rpc({
          p_piece_kind: "dpgf",
          p_fragments: [{ ordinal: 0, text: "x", page: 1, sheet: "S", row_number: 2 }],
        })
      ).error?.code,
    ).toBe("23514");
    expect(
      (
        await rpc({
          p_piece_kind: "dpgf",
          p_fragments: [{ ordinal: 0, text: "x", sheet: "S", row_number: 2, cell: "B3" }],
        })
      ).error?.code,
    ).toBe("23514");
    // The whole import fails with the foreign package: no document is left common to all.
    expect((await rpc({ p_work_package_ids: [other] })).error).not.toBeNull();
    const left = await db.from("document").select("id").eq("project_id", projectId);
    expect(left.data).toEqual([]);
  });

  it("takes the first effective date from the recording day, never from imported_at", async () => {
    const { db, userId } = await newUser();
    const projectId = await newProject(db);
    // No account inserts a document by hand any more: the row is written as the database owner,
    // with the owner's identity in the request claims, which the baseline's stamp records.
    const { sha256, storage_path } = storedRow(projectId);
    const id = ownerSql(`with claims as (
        select set_config('request.jwt.claim.sub', '${userId}', false)),
      inserted as (
        insert into public.document (project_id, type, file_name, sha256, storage_path, piece_kind,
          phase, imported_at)
        select '${projectId}', 'specification', 'backdated.pdf', '${sha256}', '${storage_path}',
          'cctp', 'contract', '2020-01-01T00:00:00Z'::timestamptz
        from claims
        returning id)
      select id from inserted`);
    const entry = await db
      .from("baseline_entry")
      .select("effective_on")
      .eq("document_id", id)
      .single();
    expect(entry.data?.effective_on).toBe(new Date().toISOString().slice(0, 10));
  });
});
