// R21: reading a drawing's tags into the database, and the overview of a project's tags. Every read
// goes through the caller's client, under row-level security: an account sees only the drawings,
// schedules and notes it reads (R11).
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../database.types";
import { findTags, fromRow, type TagPattern, tagRegex } from "./pattern";
import { readDrawingTags, TAG_ENGINE, type TileReader } from "./read.server";
import { type DrawingRead, type Listing, reconcile } from "./reconcile";

type Client = SupabaseClient<Database>;

/**
 * Contract pieces whose rows list equipment: equipment schedules (lists, tables) and bills of
 * quantities (DPGF). The works planning, kind `schedule`, is not one of them.
 */
export const LISTING_KINDS = ["equipment_schedule", "dpgf"] as const;

const PAGE = 1000;
/** Every row of a query, page by page (the API returns 1,000 rows at most). */
export async function all<T>(
  page: (
    from: number,
    to: number,
  ) => PromiseLike<{ data: T[] | null; error: { message: string; code?: string } | null }>,
): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await page(from, from + PAGE - 1);
    // The database's code is kept: a refusal (42501) reads as one, not as a defect (R124).
    if (error) throw Object.assign(new Error(error.message), { code: error.code });
    out.push(...(data ?? []));
    if ((data ?? []).length < PAGE) return out;
  }
}

/** Ids per request in an `in` filter: the list travels in the URL. */
const CHUNK = 100;
/** Every row of a query filtered on `ids`, chunk by chunk. */
export async function allIn<T>(
  ids: string[],
  page: (
    chunk: string[],
    from: number,
    to: number,
  ) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += CHUNK) {
    const chunk = ids.slice(i, i + CHUNK);
    out.push(...(await all<T>((from, to) => page(chunk, from, to))));
  }
  return out;
}

/** Readings running on this server at once: each may hold the OCR for minutes. */
const MAX_RUNNING = 2;
let running = 0;

/** The project's current pattern, or null before a person sets one. */
export async function currentPattern(db: Client, projectId: string) {
  const { data, error } = await db
    .from("tag_pattern")
    .select("id, prefixes, separators, digits_min, digits_max, suffix_letters, created_at")
    .eq("project_id", projectId)
    .order("seq", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data && { id: data.id, createdAt: data.created_at, ...fromRow(data) };
}

export type ReadOutcome =
  | { ok: true; readingId: string; pages: number; occurrences: number }
  | {
      ok: false;
      error: "noPattern" | "notDrawing" | "unreadableFile" | "stale" | "forbidden" | "busy";
    };

/** Reads a drawing of the register with the project's current pattern and records the reading. */
export async function recordTagReading(
  db: Client,
  documentId: string,
  mode: "auto" | "ocr",
  readTile?: TileReader,
): Promise<ReadOutcome> {
  const { data: document, error } = await db
    .from("document")
    .select("project_id, type, storage_path, register_entry(kind)")
    .eq("id", documentId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (document?.type !== "execution_document" || document.register_entry?.kind !== "drawing")
    return { ok: false, error: "notDrawing" };
  // The database checks the role again; this spares the OCR to an account it would refuse.
  const roles = await db.rpc("my_roles", { p_project_id: document.project_id });
  if (roles.error) throw new Error(roles.error.message);
  if (!(roles.data ?? []).some((r) => r === "producer" || r === "checker"))
    return { ok: false, error: "forbidden" };
  const pattern = await currentPattern(db, document.project_id);
  if (!pattern) return { ok: false, error: "noPattern" };
  if (running >= MAX_RUNNING) return { ok: false, error: "busy" };
  running++;
  let reading: Awaited<ReturnType<typeof readDrawingTags>>;
  try {
    const file = document.storage_path
      ? await db.storage.from("documents").download(document.storage_path)
      : null;
    if (!file || file.error || !file.data) return { ok: false, error: "unreadableFile" };
    reading = await readDrawingTags(new Uint8Array(await file.data.arrayBuffer()), pattern, {
      mode,
      readTile,
    });
  } catch {
    return { ok: false, error: "unreadableFile" };
  } finally {
    running--;
  }
  const recorded = await db.rpc("record_tag_reading", {
    p_document_id: documentId,
    p_pattern_id: pattern.id,
    p_mode: mode,
    p_engine: TAG_ENGINE,
    p_pages: reading.pages,
    p_occurrences: reading.occurrences,
  });
  if (recorded.error?.code === "AR003") return { ok: false, error: "stale" };
  if (recorded.error?.code === "42501") return { ok: false, error: "forbidden" };
  if (recorded.error) throw new Error(recorded.error.message);
  return {
    ok: true,
    readingId: recorded.data,
    pages: reading.pages.length,
    occurrences: reading.occurrences.length,
  };
}

/** Where each tag of the pattern is listed: rows of schedules and bills in force, note items. */
export async function listings(
  db: Client,
  projectId: string,
  pattern: TagPattern,
): Promise<Listing[]> {
  const regex = tagRegex(pattern);
  const tagsOf = (text: string) => [...new Set(findTags(text, pattern, regex).map((m) => m.tag))];
  const inForce = await db.rpc("baseline_in_force", { p_project_id: projectId });
  if (inForce.error) throw new Error(inForce.error.message);
  const pieceIds = (inForce.data ?? [])
    .filter((p) => (LISTING_KINDS as readonly string[]).includes(p.piece_kind))
    .map((p) => p.document_id);
  const [pieces, links, fragments, items, notes] = await Promise.all([
    allIn(pieceIds, (chunk, from, to) =>
      db
        .from("document")
        .select("id, file_name, piece_kind")
        .in("id", chunk)
        .order("id")
        .range(from, to),
    ),
    allIn(pieceIds, (chunk, from, to) =>
      db
        .from("document_work_package")
        .select("document_id, work_package_id")
        .in("document_id", chunk)
        .order("id")
        .range(from, to),
    ),
    allIn(pieceIds, (chunk, from, to) =>
      db
        .from("live_fragment")
        .select("id, document_id, page, text")
        .in("document_id", chunk)
        .order("id")
        .range(from, to),
    ),
    all((from, to) =>
      db
        .from("note_item")
        .select("id, item_id, seq, status, quantity, passage, inputs, fragment_id, document_id")
        .eq("project_id", projectId)
        .order("seq")
        .range(from, to),
    ),
    currentDocuments(db, projectId, "calculation_note"),
  ]);
  const packagesOf = new Map<string, string[]>();
  for (const l of links)
    packagesOf.set(l.document_id, [...(packagesOf.get(l.document_id) ?? []), l.work_package_id]);
  const piece = new Map(pieces.map((p) => [p.id, p]));
  const out: Listing[] = [];
  for (const f of fragments)
    for (const tag of tagsOf(f.text))
      out.push({
        tag,
        source: piece.get(f.document_id)?.piece_kind === "equipment_schedule" ? "schedule" : "dpgf",
        documentId: f.document_id,
        label: piece.get(f.document_id)?.file_name ?? "",
        page: f.page,
        fragmentId: f.id,
        passage: f.text,
        workPackageIds: packagesOf.get(f.document_id) ?? [],
      });
  // The current version of each item of the current index of each note, validated by a person:
  // a model's proposal nobody decided on lists nothing, nor does a rejected item.
  const note = new Map(notes.map((n) => [n.id, n]));
  const current = new Map(items.map((i) => [i.item_id, i]));
  const live = [...current.values()].filter(
    (i) => i.status === "validated" && note.has(i.document_id),
  );
  for (const i of live) {
    const n = note.get(i.document_id);
    for (const tag of tagsOf([i.quantity, i.passage, ...i.inputs].join("\n")))
      out.push({
        tag,
        source: "note",
        noteItemId: i.id,
        documentId: i.document_id,
        label: n?.label ?? "",
        page: null,
        fragmentId: i.fragment_id,
        passage: i.passage,
        workPackageIds: n?.workPackageId ? [n.workPackageId] : [],
      });
  }
  return out;
}

/**
 * One document per register entry of `kind`: the latest imported at the entry's current index (the
 * latest one drafted, as the register shows it), else the latest imported. Earlier indices are
 * superseded.
 */
export async function currentDocuments(
  db: Client,
  projectId: string,
  kind?: Database["public"]["Enums"]["register_kind"],
) {
  const [rows, states] = await Promise.all([
    all((from, to) => {
      const q = db
        .from("document")
        .select(
          "id, file_name, index_label, imported_at, language, register_entry!inner(id, code, kind, work_package_id)",
        )
        .eq("project_id", projectId)
        .eq("type", "execution_document");
      return (kind ? q.eq("register_entry.kind", kind) : q)
        .order("imported_at")
        .order("id")
        .range(from, to);
    }),
    all((from, to) => {
      const q = db
        .from("register_entry_state")
        .select("entry_id, index_label")
        .eq("project_id", projectId);
      return (kind ? q.eq("kind", kind) : q).order("entry_id").range(from, to);
    }),
  ]);
  const currentIndex = new Map(states.map((s) => [s.entry_id, s.index_label]));
  const chosen = new Map<string, (typeof rows)[number]>();
  for (const r of rows) {
    const held = chosen.get(r.register_entry.id);
    const atCurrent = (d: (typeof rows)[number]) =>
      d.index_label === currentIndex.get(d.register_entry.id);
    if (!held || atCurrent(r) || !atCurrent(held)) chosen.set(r.register_entry.id, r);
  }
  return [...chosen.values()].map((d) => ({
    id: d.id,
    entryId: d.register_entry.id,
    kind: d.register_entry.kind,
    language: d.language,
    fileName: d.file_name,
    index: d.index_label,
    label: [d.register_entry.code, d.index_label].filter(Boolean).join(" "),
    workPackageId: d.register_entry.work_package_id,
  }));
}

/** The current index of each drawing of the register, with its latest reading by `patternId`. */
export async function drawings(db: Client, projectId: string, patternId: string | null) {
  const current = await currentDocuments(db, projectId, "drawing");
  const readings = patternId
    ? await all((from, to) =>
        db
          .from("tag_reading")
          .select("id, document_id, mode, created_at, pages")
          .eq("pattern_id", patternId)
          .order("seq", { ascending: false })
          .range(from, to),
      )
    : [];
  const reading = new Map<string, (typeof readings)[number]>();
  for (const r of readings) if (!reading.has(r.document_id)) reading.set(r.document_id, r);
  const readingIds = current.flatMap((d) => reading.get(d.id)?.id ?? []);
  const occurrences = await allIn(readingIds, (chunk, from, to) =>
    db
      .from("tag_occurrence")
      .select("reading_id, page, tag, found, rect, source, confidence")
      .in("reading_id", chunk)
      .order("id")
      .range(from, to),
  );
  return current
    .map((d): DrawingRead & { fileName: string; index: string | null; entryId: string } => {
      const r = reading.get(d.id);
      return {
        documentId: d.id,
        entryId: d.entryId,
        fileName: d.fileName,
        index: d.index,
        label: d.label,
        workPackageId: d.workPackageId,
        reading: r
          ? {
              id: r.id,
              mode: r.mode,
              createdAt: r.created_at,
              pages: r.pages as { page: number; source: string; reason: string | null }[],
              occurrences: occurrences.filter((o) => o.reading_id === r.id),
            }
          : null,
      };
    })
    .sort((a, b) => a.label.localeCompare(b.label));
}

/** The project's pattern, its drawings with their readings, and the reconciliation. */
export async function tagOverview(db: Client, projectId: string) {
  const [pattern, roles, access, packages] = await Promise.all([
    currentPattern(db, projectId),
    db.rpc("my_roles", { p_project_id: projectId }),
    db.rpc("my_access", { p_project_id: projectId }),
    db.from("work_package").select("id, code, trade").eq("project_id", projectId).order("code"),
  ]);
  for (const r of [roles, access, packages]) if (r.error) throw new Error(r.error.message);
  const external = (access.data ?? []).some((a) => a.party_kind !== "internal");
  const mine = roles.data ?? [];
  const base = {
    pattern,
    external,
    canSetPattern: !external && mine.some((r) => r === "administrator" || r === "change_manager"),
    canRead: !external && mine.some((r) => r === "producer" || r === "checker"),
    workPackages: packages.data ?? [],
  };
  // R11: a design office reads nothing of R21.
  if (external) return { ...base, drawings: [], reconciliation: reconcile([], []) };
  const read = await drawings(db, projectId, pattern?.id ?? null);
  const listed = pattern ? await listings(db, projectId, pattern) : [];
  return { ...base, drawings: read, reconciliation: reconcile(read, listed) };
}
