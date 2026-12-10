// R61: the rows of the current correspondence tables of the fire safety system (documents of the
// register in a low-current work package) and their reconciliation with the smoke zones of R27,
// the schedules and the drawings. Every read goes through the caller's client, under row-level
// security (R11): the smoke zones are those the account reads, counted on the screen; a design
// office reads nothing of it.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../database.types";
import { smokeOverview } from "../smoke/smoke.server";
import { all, currentDocuments, currentPattern, drawings, listings } from "../tags/tags.server";
import { type CorrespondenceRow, reconcileFireDetection, zoneKey } from "./reconcile";

type Client = SupabaseClient<Database>;

/**
 * `withDrawings`: a person switched the drawings source on for this view (never stored). Off by
 * default: R21 is not measured on real drawings (ROADMAP.md, R21), so the drawings are not read.
 */
export async function fireDetectionOverview(db: Client, projectId: string, withDrawings = false) {
  const [roles, access, packages] = await Promise.all([
    db.rpc("my_roles", { p_project_id: projectId }),
    db.rpc("my_access", { p_project_id: projectId }),
    db.from("work_package").select("id, code, trade").eq("project_id", projectId).order("code"),
  ]);
  for (const r of [roles, access, packages]) if (r.error) throw new Error(r.error.message);
  const external = (access.data ?? []).some((a) => a.party_kind !== "internal");
  const lowCurrent = new Set(
    (packages.data ?? []).filter((p) => p.trade === "low_current").map((p) => p.id),
  );
  const base = {
    external,
    canEnter: !external && (roles.data ?? []).some((r) => r === "producer" || r === "checker"),
  };
  if (external)
    return { ...base, pattern: null, tables: [], rows: [], earlierRows: 0, reconciliation: null };

  // The current index of each document of a low-current work package: the correspondence table
  // or the identity file of the fire safety system, whatever its register kind, except a control
  // points list (R100), which is read by its own screen.
  const tables = (await currentDocuments(db, projectId)).filter(
    (n) => n.workPackageId && lowCurrent.has(n.workPackageId) && n.kind !== "points_list",
  );
  const tableIds = tables.map((n) => n.id);
  // Every index of those documents: rows entered on an earlier one are counted, not reconciled.
  const indices = tables.length
    ? await all((from, to) =>
        db
          .from("document")
          .select("id")
          .in(
            "register_entry_id",
            tables.map((n) => n.entryId),
          )
          .order("id")
          .range(from, to),
      )
    : [];
  const [stored, fragments, pattern, smoke] = await Promise.all([
    indices.length
      ? all((from, to) =>
          db
            .from("correspondence_row")
            .select(
              "id, document_id, safety_zone, detection_zones, devices, fragment_id, passage, withdrawn",
            )
            .in(
              "document_id",
              indices.map((d) => d.id),
            )
            .order("seq", { ascending: false })
            .range(from, to),
        )
      : [],
    tableIds.length
      ? all((from, to) =>
          db
            .from("fragment")
            .select("id, document_id, page, text")
            .in("document_id", tableIds)
            .order("document_id")
            .order("ordinal")
            .range(from, to),
        )
      : [],
    currentPattern(db, projectId),
    // The smoke zones the account reads, without the drawings (R27 decides its own view).
    smokeOverview(db, projectId, false),
  ]);
  // The latest row of each safety zone of a table is current; a withdrawn one removes it.
  const latest = new Map<string, (typeof stored)[number]>();
  for (const r of stored) {
    // The database's key (safety_zone_key): NFKC, spaces collapsed, case folded.
    const key = `${r.document_id}:${zoneKey(r.safety_zone)}`;
    if (!latest.has(key)) latest.set(key, r);
  }
  const label = new Map(tables.map((n) => [n.id, n.label]));
  const live = [...latest.values()].filter((r) => !r.withdrawn);
  const earlierRows = live.filter((r) => !label.has(r.document_id)).length;
  const rows: CorrespondenceRow[] = live
    .filter((r) => label.has(r.document_id))
    .map((r) => ({
      id: r.id,
      documentId: r.document_id,
      table: label.get(r.document_id) ?? "",
      safetyZone: r.safety_zone,
      detectionZones: r.detection_zones,
      devices: r.devices,
      fragmentId: r.fragment_id ?? "",
      passage: r.passage ?? "",
    }))
    .sort((a, b) => a.table.localeCompare(b.table) || a.safetyZone.localeCompare(b.safetyZone));

  // Schedules and bills in force of a low-current package or common to every package; drawings
  // of a low-current package, with their latest reading by the current pattern, when switched on.
  const inScope = (ids: (string | null)[]) => ids.some((id) => id !== null && lowCurrent.has(id));
  const schedules = pattern
    ? (await listings(db, projectId, pattern)).filter(
        (l) => l.source !== "note" && (l.workPackageIds.length === 0 || inScope(l.workPackageIds)),
      )
    : [];
  const zoneDrawings = withDrawings
    ? (await drawings(db, projectId, pattern?.id ?? null)).filter((d) => inScope([d.workPackageId]))
    : null;
  return {
    ...base,
    pattern,
    tables: tables.map((n) => ({
      id: n.id,
      label: n.label,
      fragments: fragments
        .filter((f) => f.document_id === n.id)
        .map((f) => ({ id: f.id, page: f.page, text: f.text })),
    })),
    rows,
    earlierRows,
    reconciliation: reconcileFireDetection(rows, smoke.zones, pattern, schedules, zoneDrawings),
  };
}
