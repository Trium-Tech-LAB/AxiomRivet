// R68: the rows of the current hydraulic calculation notes and valve set schedules of a sprinkler
// work package (documents of the register) and their reconciliation with each other, the schedules
// and the drawings. Every read goes through the caller's client, under row-level security (R11); a
// design office reads nothing of it.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../database.types";
import { all, currentDocuments, currentPattern, drawings, listings } from "../tags/tags.server";
import {
  type InstallationRow,
  installationKey,
  reconcileSprinkler,
  type Source,
} from "./reconcile";

type Client = SupabaseClient<Database>;

/** The source a register entry's kind gives: a calculation note, else a valve set schedule. */
const sourceOf = (kind: Database["public"]["Enums"]["register_kind"]): Source | null =>
  kind === "calculation_note" ? "note" : kind === "other" ? "schedule" : null;

/**
 * `withDrawings`: a person switched the drawings source on for this view (never stored). Off by
 * default: R21 is not measured on real drawings (ROADMAP.md, R21), so the drawings are not read.
 */
export async function sprinklerOverview(db: Client, projectId: string, withDrawings = false) {
  const [roles, access, packages] = await Promise.all([
    db.rpc("my_roles", { p_project_id: projectId }),
    db.rpc("my_access", { p_project_id: projectId }),
    db.from("work_package").select("id, code, trade").eq("project_id", projectId).order("code"),
  ]);
  for (const r of [roles, access, packages]) if (r.error) throw new Error(r.error.message);
  const external = (access.data ?? []).some((a) => a.party_kind !== "internal");
  const sprinkler = new Set(
    (packages.data ?? []).filter((p) => p.trade === "sprinkler").map((p) => p.id),
  );
  const base = {
    external,
    canEnter: !external && (roles.data ?? []).some((r) => r === "producer" || r === "checker"),
  };
  if (external)
    return {
      ...base,
      pattern: null,
      documents: [],
      rows: [],
      earlierRows: 0,
      reconciliation: null,
    };

  // The current index of each calculation note and valve set schedule of a sprinkler work package.
  const documents = (await currentDocuments(db, projectId)).flatMap((n) => {
    const source = sourceOf(n.kind);
    return n.workPackageId && sprinkler.has(n.workPackageId) && source ? [{ ...n, source }] : [];
  });
  const documentIds = documents.map((n) => n.id);
  // Every index of those documents: rows entered on an earlier one are counted, not reconciled.
  const indices = documents.length
    ? await all((from, to) =>
        db
          .from("document")
          .select("id")
          .in(
            "register_entry_id",
            documents.map((n) => n.entryId),
          )
          .order("id")
          .range(from, to),
      )
    : [];
  const [stored, fragments, pattern] = await Promise.all([
    indices.length
      ? all((from, to) =>
          db
            .from("sprinkler_installation_row")
            .select("id, document_id, source, installation, heads, fragment_id, passage, withdrawn")
            .in(
              "document_id",
              indices.map((d) => d.id),
            )
            .order("seq", { ascending: false })
            .range(from, to),
        )
      : [],
    documentIds.length
      ? all((from, to) =>
          db
            .from("fragment")
            .select("id, document_id, page, text")
            .in("document_id", documentIds)
            .order("document_id")
            .order("ordinal")
            .range(from, to),
        )
      : [],
    currentPattern(db, projectId),
  ]);
  // The latest row of each installation of a document is current; a withdrawn one removes it.
  const latest = new Map<string, (typeof stored)[number]>();
  for (const r of stored) {
    // The database's key (installation_key): NFKC, spaces collapsed, case folded.
    const key = `${r.document_id}:${installationKey(r.installation)}`;
    if (!latest.has(key)) latest.set(key, r);
  }
  const label = new Map(documents.map((n) => [n.id, n.label]));
  const live = [...latest.values()].filter((r) => !r.withdrawn);
  const earlierRows = live.filter((r) => !label.has(r.document_id)).length;
  const rows: InstallationRow[] = live
    .filter((r) => label.has(r.document_id))
    .map((r) => ({
      id: r.id,
      documentId: r.document_id,
      document: label.get(r.document_id) ?? "",
      source: r.source === "note" ? ("note" as const) : ("schedule" as const),
      installation: r.installation,
      heads: r.heads,
      fragmentId: r.fragment_id ?? "",
      passage: r.passage ?? "",
    }))
    .sort(
      (a, b) =>
        a.document.localeCompare(b.document) || a.installation.localeCompare(b.installation),
    );

  // Schedules and bills in force of a sprinkler package or common to every package; drawings of a
  // sprinkler package, with their latest reading by the current pattern, when switched on.
  const inScope = (ids: (string | null)[]) => ids.some((id) => id !== null && sprinkler.has(id));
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
    documents: documents.map((n) => ({
      id: n.id,
      label: n.label,
      source: n.source,
      fragments: fragments
        .filter((f) => f.document_id === n.id)
        .map((f) => ({ id: f.id, page: f.page, text: f.text })),
    })),
    rows,
    earlierRows,
    reconciliation: reconcileSprinkler(rows, pattern, schedules, zoneDrawings),
  };
}

export type SprinklerOverview = Awaited<ReturnType<typeof sprinklerOverview>>;
