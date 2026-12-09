// R22b: the equipment list of a project, its proposals, and the drawings it is read on. Every read
// goes through the caller's client, under row-level security: an account sees only the lines,
// datasheets, drawings and sources it reads (R11); a design office reads none of it.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../database.types";
import { all, allIn, currentPattern, listings } from "../tags/tags.server";
import { tagKey } from "./lines";

type Client = SupabaseClient<Database>;
type Origin = Database["public"]["Enums"]["equipment_origin"];

export type Proposal = {
  tag: string;
  /** Null: the source is common to every work package; the person picks one. */
  workPackageId: string | null;
  origin: Exclude<Origin, "manual">;
  sourceId: string;
  /** The row or the drawing it comes from, and its text as the person reads it. */
  label: string;
  passage: string;
  page: number | null;
};

/** The project's equipment lines, their open flags, its drawings and the proposals. */
export async function equipmentOverview(db: Client, projectId: string) {
  const [roles, access, packages] = await Promise.all([
    db.rpc("my_roles", { p_project_id: projectId }),
    db.rpc("my_access", { p_project_id: projectId }),
    db.from("work_package").select("id, code").eq("project_id", projectId).order("code"),
  ]);
  for (const r of [roles, access, packages]) if (r.error) throw new Error(r.error.message);
  const external = (access.data ?? []).some((a) => a.party_kind !== "internal");
  const base = {
    external,
    canWrite:
      !external &&
      (roles.data ?? []).some((r) =>
        ["producer", "change_manager", "checker", "approver"].includes(r),
      ),
    workPackages: packages.data ?? [],
  };
  // R11: a design office reads nothing of R22b.
  if (external)
    return { ...base, patternSet: false, lines: [], drawings: [], datasheets: [], proposals: [] };

  const pattern = await currentPattern(db, projectId);
  const [equipment, versions, flags, clearances, states, documents, readings, placements] =
    await Promise.all([
      all((from, to) =>
        db
          .from("equipment")
          .select("id, work_package_id, tag, tag_key")
          .eq("project_id", projectId)
          .order("id")
          .range(from, to),
      ),
      all((from, to) =>
        db
          .from("equipment_line")
          .select("id, equipment_id, designation, datasheet_entry_id, origin, created_at")
          .eq("project_id", projectId)
          .order("seq")
          .range(from, to),
      ),
      all((from, to) =>
        db
          .from("equipment_flag")
          .select(
            "id, equipment_id, cause, via, source_entry_id, source_index_label, comment_id, index_remark_id, created_at",
          )
          .eq("project_id", projectId)
          .order("seq")
          .range(from, to),
      ),
      all((from, to) =>
        db
          .from("equipment_flag_clearance")
          .select("flag_id")
          .eq("project_id", projectId)
          .order("id")
          .range(from, to),
      ),
      all((from, to) =>
        db
          .from("register_entry_state")
          .select(
            "entry_id, code, title, kind, work_package_id, index_label, latest_code, derived_status, recorded_status, to_sort, open_rework",
          )
          .eq("project_id", projectId)
          .order("entry_id")
          .range(from, to),
      ),
      all((from, to) =>
        db
          .from("document")
          .select(
            "id, file_name, index_label, register_entry!inner(id, code, kind, work_package_id)",
          )
          .eq("project_id", projectId)
          .eq("type", "execution_document")
          .in("register_entry.kind", ["drawing", "datasheet"])
          .order("imported_at")
          .order("id")
          .range(from, to),
      ),
      pattern
        ? all((from, to) =>
            db
              .from("tag_reading")
              .select("id, document_id, pages")
              .eq("pattern_id", pattern.id)
              .order("seq", { ascending: false })
              .range(from, to),
          )
        : Promise.resolve([]),
      all((from, to) =>
        db
          .from("equipment_placement")
          .select("equipment_id, document_id, page, x, y")
          .eq("project_id", projectId)
          .order("seq", { ascending: false })
          .range(from, to),
      ),
    ]);

  const reading = new Map<string, (typeof readings)[number]>();
  for (const r of readings) if (!reading.has(r.document_id)) reading.set(r.document_id, r);
  const occurrences = await allIn(
    [...reading.values()].map((r) => r.id),
    (chunk, from, to) =>
      db
        .from("tag_occurrence")
        .select("id, reading_id, page, tag, rect")
        .in("reading_id", chunk)
        .order("id")
        .range(from, to),
  );
  const remarkIds = flags.flatMap((f) => f.comment_id ?? []);
  const indexRemarkIds = flags.flatMap((f) => f.index_remark_id ?? []);
  const [comments, indexRemarks] = await Promise.all([
    allIn(remarkIds, (chunk, from, to) =>
      db.from("comment").select("id, original_text").in("id", chunk).order("id").range(from, to),
    ),
    allIn(indexRemarkIds, (chunk, from, to) =>
      db.from("index_remark").select("id, body").in("id", chunk).order("id").range(from, to),
    ),
  ]);
  const remarkText = new Map([
    ...comments.map((c) => [c.id, c.original_text] as const),
    ...indexRemarks.map((r) => [r.id, r.body] as const),
  ]);

  const state = new Map(states.map((s) => [s.entry_id ?? "", s]));
  // The document of an entry at its current index, else the latest imported.
  const currentDocument = new Map<string, (typeof documents)[number]>();
  for (const d of documents) {
    const held = currentDocument.get(d.register_entry.id);
    const atCurrent = (x: typeof d) =>
      x.index_label === state.get(x.register_entry.id)?.index_label;
    if (!held || atCurrent(d) || !atCurrent(held)) currentDocument.set(d.register_entry.id, d);
  }
  const datasheetOf = (entryId: string | null) => {
    const s = entryId ? state.get(entryId) : undefined;
    if (!entryId || !s) return null;
    return {
      entryId,
      code: s.code ?? "",
      title: s.title ?? "",
      index: s.index_label,
      visaCode: s.latest_code,
      // As the register states it: a status a person recorded wins over the derived one.
      status: s.recorded_status ?? s.derived_status,
      openRemarks: (s.to_sort ?? 0) + (s.open_rework ?? 0),
      documentId: currentDocument.get(entryId)?.id ?? null,
      // The values the latest comparison read on the datasheet, each with its passage, to show
      // highlighted on the page (mockup: a tag clicked on the P&ID opens its datasheet there).
      values: values.get(currentDocument.get(entryId)?.id ?? "") ?? [],
    };
  };
  const values = await datasheetValues(
    db,
    [...currentDocument.values()]
      .filter((d) => d.register_entry.kind === "datasheet")
      .map((d) => d.id),
  );
  const cleared = new Set(clearances.map((c) => c.flag_id));
  const codeOf = (id: string) => base.workPackages.find((w) => w.id === id)?.code ?? "";
  const lines = equipment
    .map((q) => {
      const own = versions.filter((v) => v.equipment_id === q.id);
      const line = own.at(-1);
      return {
        id: q.id,
        tag: q.tag,
        key: q.tag_key ?? tagKey(q.tag),
        workPackageId: q.work_package_id,
        designation: line?.designation ?? "",
        origin: line?.origin ?? "manual",
        datasheet: datasheetOf(line?.datasheet_entry_id ?? null),
        versions: own
          .map((v) => ({
            id: v.id,
            designation: v.designation,
            datasheet: v.datasheet_entry_id ? (state.get(v.datasheet_entry_id)?.code ?? "") : "",
            origin: v.origin,
            createdAt: v.created_at,
          }))
          .reverse(),
        flags: flags
          .filter((f) => f.equipment_id === q.id && !cleared.has(f.id))
          .map((f) => ({
            id: f.id,
            cause: f.cause,
            via: f.via,
            source: state.get(f.source_entry_id)?.code ?? "",
            index: f.source_index_label,
            remark: remarkText.get(f.comment_id ?? f.index_remark_id ?? "") ?? null,
            createdAt: f.created_at,
          })),
      };
    })
    .sort(
      (a, b) =>
        a.tag.localeCompare(b.tag) ||
        codeOf(a.workPackageId).localeCompare(codeOf(b.workPackageId)),
    );

  const drawings = documents
    .filter((d) => d.register_entry.kind === "drawing")
    .map((d) => {
      const r = reading.get(d.id);
      // The latest placement of each tag on this index (newest first).
      const latest = new Map<string, (typeof placements)[number]>();
      for (const p of placements)
        if (p.document_id === d.id && !latest.has(p.equipment_id)) latest.set(p.equipment_id, p);
      return {
        documentId: d.id,
        entryId: d.register_entry.id,
        label: [d.register_entry.code, d.index_label].filter(Boolean).join(" "),
        workPackageId: d.register_entry.work_package_id,
        pages: r ? (r.pages as { page: number; source: string }[]) : null,
        occurrences: occurrences
          .filter((o) => o.reading_id === r?.id)
          .map((o) => ({ id: o.id, page: o.page, tag: o.tag, key: tagKey(o.tag), rect: o.rect })),
        placements: [...latest.values()],
      };
    })
    .sort((a, b) => a.label.localeCompare(b.label));

  const listed = new Set(lines.map((l) => `${l.key}|${l.workPackageId}`));
  const anyListed = new Set(lines.map((l) => l.key));
  const proposals: Proposal[] = [];
  const offered = new Set<string>();
  const offer = (p: Proposal) => {
    const at = `${tagKey(p.tag)}|${p.workPackageId ?? ""}`;
    const done = p.workPackageId ? listed.has(at) : anyListed.has(tagKey(p.tag));
    if (done || offered.has(at)) return;
    offered.add(at);
    proposals.push(p);
  };
  if (pattern) {
    // Schedules, bills and notes first: their row gives a designation to start from.
    for (const l of await listings(db, projectId, pattern))
      for (const workPackageId of l.workPackageIds.length ? l.workPackageIds : [null])
        offer({
          tag: l.tag,
          workPackageId,
          origin: l.source,
          sourceId: l.source === "note" ? (l.noteItemId ?? "") : l.fragmentId,
          label: l.label,
          passage: l.passage,
          page: l.page,
        });
    for (const d of drawings)
      for (const o of d.occurrences)
        offer({
          tag: o.tag,
          workPackageId: d.workPackageId,
          origin: "drawing",
          sourceId: o.id,
          label: d.label,
          passage: o.tag,
          page: o.page,
        });
  }
  proposals.sort((a, b) => a.tag.localeCompare(b.tag));

  const datasheets = states
    .filter((s) => s.kind === "datasheet")
    .map((s) => ({
      entryId: s.entry_id ?? "",
      code: s.code ?? "",
      workPackageId: s.work_package_id,
    }))
    .sort((a, b) => a.code.localeCompare(b.code));

  return { ...base, patternSet: pattern !== null, lines, drawings, datasheets, proposals };
}

/** Values read on a datasheet, shown at most per line. */
const VALUES_SHOWN = 20;

/**
 * The values the latest comparison of each datasheet document read, with the fragment and the
 * passage they were read from. Only what the datasheet states: no flag and no requirement, so a
 * fire safety comparison that is not validated shows nothing it would not show elsewhere.
 */
async function datasheetValues(db: Client, documentIds: string[]) {
  const out = new Map<
    string,
    { fragmentId: string; passage: string; value: string | null; unit: string | null }[]
  >();
  if (documentIds.length === 0) return out;
  // Paged: a project's comparisons and their rows may pass the API's row limit.
  const comparisons = await allIn<{ id: string; document_id: string; seq: number }>(
    documentIds,
    (chunk, from, to) =>
      db
        .from("datasheet_comparison")
        .select("id, document_id, seq")
        .in("document_id", chunk)
        .order("seq", { ascending: false })
        .order("id")
        .range(from, to),
  );
  const latest = new Map<string, { id: string; seq: number }>();
  for (const c of comparisons) {
    const known = latest.get(c.document_id);
    if (!known || c.seq > known.seq) latest.set(c.document_id, { id: c.id, seq: c.seq });
  }
  if (latest.size === 0) return out;
  type Row = {
    comparison_id: string;
    ordinal: number;
    fragment_id: string | null;
    passage: string | null;
    value: string | null;
    unit: string | null;
  };
  const rows = await allIn<Row>(
    [...latest.values()].map((c) => c.id),
    (chunk, from, to) =>
      db
        .from("datasheet_row")
        .select("comparison_id, ordinal, fragment_id, passage, value, unit")
        .in("comparison_id", chunk)
        .not("fragment_id", "is", null)
        .not("passage", "is", null)
        .order("comparison_id")
        .order("ordinal")
        .range(from, to),
  );
  rows.sort((a, b) => a.ordinal - b.ordinal);
  const documentOf = new Map(
    [...latest].map(([document, comparison]) => [comparison.id, document]),
  );
  for (const r of rows) {
    const document = documentOf.get(r.comparison_id);
    if (!document || !r.fragment_id || !r.passage) continue;
    const list = out.get(document) ?? [];
    if (list.length < VALUES_SHOWN && !list.some((v) => v.passage === r.passage))
      list.push({ fragmentId: r.fragment_id, passage: r.passage, value: r.value, unit: r.unit });
    out.set(document, list);
  }
  return out;
}

export type EquipmentOverview = Awaited<ReturnType<typeof equipmentOverview>>;
export type EquipmentLine = EquipmentOverview["lines"][number];
export type EquipmentDrawing = EquipmentOverview["drawings"][number];
