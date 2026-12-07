// R54: the emergency lighting units of the current electrical power notes, per room or escape
// route, and their reconciliation with the schedules and drawings, as R27 does for smoke zones.
// Every read goes through the caller's client, under row-level security (R11); a design office
// reads nothing of it.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../database.types";
import { type ItemZone, reconcileZones } from "../smoke/reconcile";
import { all, currentDocuments, currentPattern, drawings, listings } from "../tags/tags.server";

type Client = SupabaseClient<Database>;

/**
 * `withDrawings`: a person switched the drawings source on for this view (never stored). Off by
 * default: R21 is not measured on real drawings (ROADMAP.md, R21), so the drawings are not read.
 */
export async function lightingOverview(db: Client, projectId: string, withDrawings = false) {
  const [roles, access, packages] = await Promise.all([
    db.rpc("my_roles", { p_project_id: projectId }),
    db.rpc("my_access", { p_project_id: projectId }),
    db.from("work_package").select("id, code, trade").eq("project_id", projectId).order("code"),
  ]);
  for (const r of [roles, access, packages]) if (r.error) throw new Error(r.error.message);
  const external = (access.data ?? []).some((a) => a.party_kind !== "internal");
  const electrical = new Set(
    (packages.data ?? []).filter((p) => p.trade === "electrical_power").map((p) => p.id),
  );
  const base = {
    external,
    canEnter: !external && (roles.data ?? []).some((r) => r === "producer" || r === "checker"),
  };
  if (external)
    return { ...base, pattern: null, notes: [], zones: [], earlierZones: 0, reconciliation: null };

  // The current index of each calculation note of an electrical power work package.
  const notes = (await currentDocuments(db, projectId, "calculation_note")).filter(
    (n) => n.workPackageId && electrical.has(n.workPackageId),
  );
  const noteIds = notes.map((n) => n.id);
  // Every index of those notes: zones entered on an earlier one are counted, not reconciled.
  const indices = notes.length
    ? await all((from, to) =>
        db
          .from("document")
          .select("id")
          .in(
            "register_entry_id",
            notes.map((n) => n.entryId),
          )
          .order("id")
          .range(from, to),
      )
    : [];
  const [rows, fragments, pattern] = await Promise.all([
    indices.length
      ? all((from, to) =>
          db
            .from("lighting_zone")
            .select("id, document_id, zone, units, fragment_id, passage, withdrawn")
            .in(
              "document_id",
              indices.map((d) => d.id),
            )
            .order("seq", { ascending: false })
            .range(from, to),
        )
      : [],
    noteIds.length
      ? all((from, to) =>
          db
            .from("fragment")
            .select("id, document_id, page, text")
            .in("document_id", noteIds)
            .order("document_id")
            .order("ordinal")
            .range(from, to),
        )
      : [],
    currentPattern(db, projectId),
  ]);
  // The latest row of each zone of a note is current; a withdrawn one removes the zone.
  const latest = new Map<string, (typeof rows)[number]>();
  for (const r of rows) {
    // Stored trimmed by the database, which matches a zone on lower(btrim(zone)).
    const key = `${r.document_id}:${r.zone.toLowerCase()}`;
    if (!latest.has(key)) latest.set(key, r);
  }
  const label = new Map(notes.map((n) => [n.id, n.label]));
  const live = [...latest.values()].filter((r) => !r.withdrawn);
  const earlierZones = live.filter((r) => !label.has(r.document_id)).length;
  const zones: (ItemZone<"unit"> & { units: string[] })[] = live
    .filter((r) => label.has(r.document_id))
    .map((r) => ({
      id: r.id,
      documentId: r.document_id,
      note: label.get(r.document_id) ?? "",
      zone: r.zone,
      units: r.units,
      items: r.units.map((tag) => ({ kind: "unit" as const, tag })),
      fragmentId: r.fragment_id ?? "",
      passage: r.passage ?? "",
    }))
    .sort((a, b) => a.note.localeCompare(b.note) || a.zone.localeCompare(b.zone));

  // Schedules and bills in force of an electrical power package or common to every package;
  // drawings of an electrical power package, with their latest reading by the current pattern,
  // when switched on.
  const inScope = (ids: (string | null)[]) => ids.some((id) => id !== null && electrical.has(id));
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
    notes: notes.map((n) => ({
      id: n.id,
      label: n.label,
      fragments: fragments
        .filter((f) => f.document_id === n.id)
        .map((f) => ({ id: f.id, page: f.page, text: f.text })),
    })),
    zones,
    earlierZones,
    // Each listed gap carries its zone, not the zone's other units (found ones included).
    reconciliation: reconcileZones(
      zones.map(({ units: _, ...z }) => z),
      pattern,
      schedules,
      zoneDrawings,
    ),
  };
}

export type LightingOverview = Awaited<ReturnType<typeof lightingOverview>>;
