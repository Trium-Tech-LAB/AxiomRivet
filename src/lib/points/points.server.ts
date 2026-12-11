// R100, part 2: what the control points reconciliation reads, through the caller's client, under
// row-level security (R11): the current points lists and the latest reading of each, the equipment
// list, the project's tag pattern. A design office reads nothing of it. And the recording of a
// reading: the stored file parsed with a person's mapping, checked again by the database.

import type { SupabaseClient } from "@supabase/supabase-js";
import { withWorkbook } from "../comments/xlsx";
import type { Database } from "../database.types";
import { ImportError } from "../import-error";
import { all, allIn, currentDocuments, currentPattern } from "../tags/tags.server";
import { type LineIn, type ListIn, reconcilePoints } from "./reconcile";
import { pointsColumn, sheetRows } from "./sheet";

type Client = SupabaseClient<Database>;

const FIRE_SAFETY_TRADES = new Set(["smoke_control", "low_current", "sprinkler"]);
const WRITERS = new Set(["producer", "change_manager", "checker", "approver"]);

export async function pointsOverview(db: Client, projectId: string) {
  const [access, packages, roles] = await Promise.all([
    db.rpc("my_access", { p_project_id: projectId }),
    db.from("work_package").select("id, code, trade").eq("project_id", projectId).order("code"),
    db.rpc("my_roles", { p_project_id: projectId }),
  ]);
  for (const r of [access, packages, roles]) if (r.error) throw new Error(r.error.message);
  const external = (access.data ?? []).some((a) => a.party_kind !== "internal");
  const codes = Object.fromEntries((packages.data ?? []).map((p) => [p.id, p.code]));
  const tradeOf = new Map((packages.data ?? []).map((p) => [p.id, p.trade]));
  if (external)
    return { external, packages: codes, pattern: null, documents: [], reconciliation: null };
  const canRecord = (roles.data ?? []).some((r) => WRITERS.has(r));

  const [pattern, documents, equipment, lines] = await Promise.all([
    currentPattern(db, projectId),
    currentDocuments(db, projectId, "points_list"),
    all((from, to) =>
      db
        .from("equipment")
        .select("id, work_package_id, tag")
        .eq("project_id", projectId)
        .order("id")
        .range(from, to),
    ),
    all((from, to) =>
      db
        .from("equipment_line")
        .select("equipment_id, designation")
        .eq("project_id", projectId)
        .order("seq")
        .range(from, to),
    ),
  ]);
  const ids = documents.map((d) => d.id);
  const [readings, sheets] = await Promise.all([
    allIn(ids, (chunk, from, to) =>
      db
        .from("points_reading")
        .select("id, document_id, sheet, header_row, tag_column, scope, seq, created_at")
        .in("document_id", chunk)
        .order("seq")
        .range(from, to),
    ),
    allIn(ids, (chunk, from, to) =>
      db
        .from("fragment")
        .select("document_id, sheet, ordinal")
        .in("document_id", chunk)
        .order("document_id")
        .order("ordinal")
        .range(from, to),
    ),
  ]);
  // The latest reading of each document is in force.
  const latest = new Map(readings.map((r) => [r.document_id, r]));
  const readingIds = [...latest.values()].map((r) => r.id);
  const rows = await allIn(readingIds, (chunk, from, to) =>
    db
      .from("points_row")
      .select("id, reading_id, row_number, cell, fragment_id, tag_text, skip_reason")
      .in("reading_id", chunk)
      .order("reading_id")
      .order("row_number")
      .range(from, to),
  );
  const fragments = await allIn([...new Set(rows.map((r) => r.fragment_id))], (chunk, from, to) =>
    db.from("fragment").select("id, text").in("id", chunk).order("id").range(from, to),
  );
  const textOf = new Map(fragments.map((f) => [f.id, f.text]));
  const rowsOf = new Map<string, typeof rows>();
  for (const r of rows) {
    const held = rowsOf.get(r.reading_id);
    if (held) held.push(r);
    else rowsOf.set(r.reading_id, [r]);
  }
  const sheetsOf = new Map<string, Set<string>>();
  for (const f of sheets)
    if (f.sheet)
      sheetsOf.set(f.document_id, (sheetsOf.get(f.document_id) ?? new Set()).add(f.sheet));

  const lists: ListIn[] = documents.flatMap((d) => {
    const r = latest.get(d.id);
    if (!r) return [];
    return [
      {
        documentId: d.id,
        document: d.label,
        readingId: r.id,
        sheet: r.sheet,
        tagColumn: r.tag_column,
        headerRow: r.header_row,
        scope: r.scope,
        rows: (rowsOf.get(r.id) ?? []).map((w) => ({
          id: w.id,
          rowNumber: w.row_number,
          cell: w.cell,
          fragmentId: w.fragment_id,
          passage: textOf.get(w.fragment_id) ?? "",
          tagText: w.tag_text,
          skipReason: w.skip_reason as "empty" | "merged" | "unreadable" | null,
        })),
      },
    ];
  });
  const designation = new Map(lines.map((l) => [l.equipment_id, l.designation]));
  const lineIns: LineIn[] = equipment
    .map((q) => ({
      id: q.id,
      tag: q.tag,
      designation: designation.get(q.id) ?? "",
      workPackageId: q.work_package_id,
      fireSafety: FIRE_SAFETY_TRADES.has(tradeOf.get(q.work_package_id) ?? ""),
    }))
    .sort((a, b) => a.tag.localeCompare(b.tag));
  return {
    external,
    packages: codes,
    pattern,
    canRecord,
    documents: documents.map((d) => {
      const r = latest.get(d.id);
      return {
        id: d.id,
        label: d.label,
        workPackageId: d.workPackageId,
        sheets: [...(sheetsOf.get(d.id) ?? [])],
        reading: r
          ? {
              sheet: r.sheet,
              headerRow: r.header_row,
              tagColumn: r.tag_column,
              scope: r.scope,
              at: r.created_at,
            }
          : null,
      };
    }),
    reconciliation: reconcilePoints(lineIns, lists, pattern),
  };
}

export type PointsOverview = Awaited<ReturnType<typeof pointsOverview>>;

export type ReadingInput = {
  documentId: string;
  sheet: string;
  headerRow: number;
  tagColumn: string;
  scope: string[];
};

export type ReadingOutcome =
  | { ok: true; readingId: string; rows: number }
  | {
      ok: false;
      error: "forbidden" | "unreadableFile" | "unknownSheet" | "rowsDiffer" | "noRows" | "noScope";
    };

/** Parses the stored file with the person's mapping and records the reading. */
export async function recordPointsReading(
  db: Client,
  input: ReadingInput,
): Promise<ReadingOutcome> {
  if (input.scope.length === 0) return { ok: false, error: "noScope" };
  const { data: document, error } = await db
    .from("document")
    .select("storage_path, register_entry(kind)")
    .eq("id", input.documentId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (document?.register_entry?.kind !== "points_list" || !document.storage_path)
    return { ok: false, error: "forbidden" };
  const file = await db.storage.from("documents").download(document.storage_path);
  if (file.error || !file.data) return { ok: false, error: "unreadableFile" };
  let rows: ReturnType<typeof sheetRows>["rows"];
  try {
    const bytes = new Uint8Array(await file.data.arrayBuffer());
    rows = (await withWorkbook(bytes, sheetRows)).rows;
  } catch (e) {
    if (e instanceof ImportError) return { ok: false, error: "unreadableFile" };
    throw e;
  }
  if (!rows.some((r) => r.sheet === input.sheet)) return { ok: false, error: "unknownSheet" };
  const read = pointsColumn(rows, input.sheet, input.headerRow, input.tagColumn);
  if (read.length === 0) return { ok: false, error: "noRows" };
  const recorded = await db.rpc("record_points_reading", {
    p_document_id: input.documentId,
    p_sheet: input.sheet,
    p_header_row: input.headerRow,
    p_tag_column: input.tagColumn,
    p_scope: input.scope,
    p_rows: read,
  });
  if (recorded.error?.code === "42501") return { ok: false, error: "forbidden" };
  if (recorded.error?.code === "AR221" || recorded.error?.code === "AR222")
    return { ok: false, error: "rowsDiffer" };
  if (recorded.error) throw new Error(recorded.error.message);
  return { ok: true, readingId: recorded.data, rows: read.length };
}
