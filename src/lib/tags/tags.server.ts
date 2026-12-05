// R21: reading a drawing's tags into the database, and the overview of a project's tags. Every read
// goes through the caller's client, under row-level security: an account sees only the drawings,
// schedules and notes it reads (R11).
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../database.types";
import { findTags, fromRow, type TagPattern, tagRegex } from "./pattern";
import { readDrawingTags, TAG_ENGINE, type TileReader } from "./read.server";
import { type DrawingRead, type Listing, reconcile } from "./reconcile";

type Client = SupabaseClient<Database>;

/** Contract pieces whose rows list equipment: works schedules and bills of quantities (DPGF). */
export const LISTING_KINDS = ["schedule", "dpgf"] as const;

const PAGE = 1000;
/** Every row of a query, page by page (the API returns 1,000 rows at most). */
async function all<T>(
  page: (
    from: number,
    to: number,
  ) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await page(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    out.push(...(data ?? []));
    if ((data ?? []).length < PAGE) return out;
  }
}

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
  | { ok: false; error: "noPattern" | "notDrawing" | "unreadableFile" | "stale" | "forbidden" };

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
  const pattern = await currentPattern(db, document.project_id);
  if (!pattern) return { ok: false, error: "noPattern" };
  const file = document.storage_path
    ? await db.storage.from("documents").download(document.storage_path)
    : null;
  if (!file || file.error || !file.data) return { ok: false, error: "unreadableFile" };
  let reading: Awaited<ReturnType<typeof readDrawingTags>>;
  try {
    reading = await readDrawingTags(new Uint8Array(await file.data.arrayBuffer()), pattern, {
      mode,
      readTile,
    });
  } catch {
    return { ok: false, error: "unreadableFile" };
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
async function listings(db: Client, projectId: string, pattern: TagPattern): Promise<Listing[]> {
  const regex = tagRegex(pattern);
  const tagsOf = (text: string) => [...new Set(findTags(text, pattern, regex).map((m) => m.tag))];
  const inForce = await db.rpc("baseline_in_force", { p_project_id: projectId });
  if (inForce.error) throw new Error(inForce.error.message);
  const pieceIds = (inForce.data ?? [])
    .filter((p) => (LISTING_KINDS as readonly string[]).includes(p.piece_kind))
    .map((p) => p.document_id);
  const [pieces, links, fragments, items] = await Promise.all([
    all((from, to) =>
      db
        .from("document")
        .select("id, file_name, piece_kind")
        .in("id", pieceIds)
        .order("id")
        .range(from, to),
    ),
    all((from, to) =>
      db
        .from("document_work_package")
        .select("document_id, work_package_id")
        .in("document_id", pieceIds)
        .order("id")
        .range(from, to),
    ),
    all((from, to) =>
      db
        .from("fragment")
        .select("id, document_id, page, text")
        .in("document_id", pieceIds)
        .order("id")
        .range(from, to),
    ),
    all((from, to) =>
      db
        .from("note_item")
        .select("item_id, seq, status, quantity, passage, inputs, fragment_id, document_id")
        .eq("project_id", projectId)
        .order("seq")
        .range(from, to),
    ),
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
        source: piece.get(f.document_id)?.piece_kind === "schedule" ? "schedule" : "dpgf",
        documentId: f.document_id,
        label: piece.get(f.document_id)?.file_name ?? "",
        page: f.page,
        fragmentId: f.id,
        passage: f.text,
        workPackageIds: packagesOf.get(f.document_id) ?? [],
      });
  // The current version of each item; a rejected item lists nothing.
  const current = new Map(items.map((i) => [i.item_id, i]));
  const live = [...current.values()].filter((i) => i.status !== "rejected");
  const noteIds = [...new Set(live.map((i) => i.document_id))];
  const notes = await all((from, to) =>
    db
      .from("document")
      .select("id, index_label, register_entry(code, work_package_id)")
      .in("id", noteIds)
      .order("id")
      .range(from, to),
  );
  const note = new Map(notes.map((n) => [n.id, n]));
  for (const i of live) {
    const n = note.get(i.document_id);
    for (const tag of tagsOf([i.quantity, i.passage, ...i.inputs].join("\n")))
      out.push({
        tag,
        source: "note",
        documentId: i.document_id,
        label: [n?.register_entry?.code, n?.index_label].filter(Boolean).join(" "),
        page: null,
        fragmentId: i.fragment_id,
        passage: i.passage,
        workPackageIds: n?.register_entry?.work_package_id
          ? [n.register_entry.work_package_id]
          : [],
      });
  }
  return out;
}

/** The latest index of each drawing of the register, with its latest reading by `patternId`. */
async function drawings(db: Client, projectId: string, patternId: string | null) {
  const rows = await all((from, to) =>
    db
      .from("document")
      .select(
        "id, file_name, index_label, imported_at, register_entry!inner(id, code, title, kind, work_package_id)",
      )
      .eq("project_id", projectId)
      .eq("type", "execution_document")
      .eq("register_entry.kind", "drawing")
      .order("imported_at")
      .order("id")
      .range(from, to),
  );
  // An earlier index of the same entry is superseded: the latest imported one is read.
  const latest = [...new Map(rows.map((r) => [r.register_entry.id, r])).values()];
  const ids = latest.map((d) => d.id);
  const readings = patternId
    ? await all((from, to) =>
        db
          .from("tag_reading")
          .select("id, document_id, mode, created_at, pages")
          .eq("pattern_id", patternId)
          .in("document_id", ids)
          .order("seq", { ascending: false })
          .range(from, to),
      )
    : [];
  const reading = new Map<string, (typeof readings)[number]>();
  for (const r of readings) if (!reading.has(r.document_id)) reading.set(r.document_id, r);
  const readingIds = [...reading.values()].map((r) => r.id);
  const occurrences = await all((from, to) =>
    db
      .from("tag_occurrence")
      .select("reading_id, page, tag, found, rect, source, confidence")
      .in("reading_id", readingIds)
      .order("id")
      .range(from, to),
  );
  return latest
    .map((d): DrawingRead & { fileName: string; index: string | null; entryId: string } => {
      const r = reading.get(d.id);
      return {
        documentId: d.id,
        entryId: d.register_entry.id,
        fileName: d.file_name,
        index: d.index_label,
        label: [d.register_entry.code, d.index_label].filter(Boolean).join(" "),
        workPackageId: d.register_entry.work_package_id,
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
    db.from("work_package").select("id, code").eq("project_id", projectId).order("code"),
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

export type TagOverview = Awaited<ReturnType<typeof tagOverview>>;
