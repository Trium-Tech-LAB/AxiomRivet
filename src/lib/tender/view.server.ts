// R86: what the tender file's screen shows. Every read goes through the caller's session and
// the row policies; an account that does not read the tender file gets `null`.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../database.types";
import { all, allIn } from "./reading.server";

type Client = SupabaseClient<Database>;

export type ReaderBasis = "owner" | "administrator" | "named" | "limited" | "none";

/** The tender file of a project, or null for an account that does not read it. */
export async function readTenderFile(supabase: Client, projectId: string) {
  const reads = await supabase.rpc("reads_tender", { p_project_id: projectId });
  if (reads.error || reads.data !== true) return null;
  // Every row of each list, page by page: a large tender file holds more pieces, counts and links
  // than one page of the API returns (PGRST_DB_MAX_ROWS), and a short page is not an error.
  const [writes, names, list, counts, standings, links, workPackages] = await Promise.all([
    supabase.rpc("writes_tender", { p_project_id: projectId }),
    supabase.rpc("names_tender_readers", { p_project_id: projectId }),
    all((from, to) =>
      supabase
        .from("tender_piece")
        .select(
          "id, kind, kind_label, piece_kind, piece_index, dated_on, file_name, sha256, source_entry_count, skipped_entries, page_count, pages_without_text, created_at",
        )
        .eq("project_id", projectId)
        .order("seq")
        .range(from, to),
    ),
    all((from, to) =>
      supabase
        .rpc("tender_piece_counts", { p_project_id: projectId })
        .order("piece_id")
        .range(from, to),
    ),
    // A piece's standing is its latest record, and a project holds more records than one page as
    // soon as standings are corrected (R92 review).
    all((from, to) =>
      supabase
        .from("tender_piece_standing")
        .select("piece_id, standing, seq")
        .eq("project_id", projectId)
        .order("seq")
        .range(from, to),
    ),
    all((from, to) =>
      supabase
        .from("tender_piece_work_package")
        .select("piece_id, work_package_id")
        .eq("project_id", projectId)
        .order("piece_id")
        .order("work_package_id")
        .range(from, to),
    ),
    all((from, to) =>
      supabase
        .from("work_package")
        .select("id, code")
        .eq("project_id", projectId)
        .order("code")
        .order("id")
        .range(from, to),
    ),
  ]);
  for (const answer of [writes, names])
    if (answer.error) throw new Error(`tender file: ${answer.error.code}`);
  // The same bytes as a piece of the contract baseline, whichever was imported first. The digests
  // go by chunks: all of them in one filter make a query string longer than the gateway takes.
  const baseline = await allIn(
    list.map((p) => p.sha256),
    (chunk, from, to) =>
      supabase
        .from("document")
        .select("id, sha256")
        .eq("project_id", projectId)
        .in("phase", ["contract", "change_order"])
        .in("sha256", chunk)
        .order("id")
        .range(from, to),
  );
  const inBaseline = new Set(baseline.map((d) => d.sha256));
  const countOf = new Map(counts.map((c) => [c.piece_id, c]));
  // Rows come in order: the last one of a piece is its standing.
  const standingOf = new Map(standings.map((s) => [s.piece_id, s.standing]));
  const packagesOf = new Map<string, string[]>();
  for (const l of links)
    packagesOf.set(l.piece_id, [...(packagesOf.get(l.piece_id) ?? []), l.work_package_id]);
  const readers =
    names.data === true ? await supabase.rpc("tender_readers", { p_project_id: projectId }) : null;
  if (readers?.error) throw new Error(`tender readers: ${readers.error.code}`);
  return {
    canWrite: writes.data === true,
    canName: names.data === true,
    workPackages,
    readers:
      readers?.data.map((r) => ({
        userId: r.user_id,
        email: r.email,
        reads: r.reads,
        basis: r.basis as ReaderBasis,
        named: r.named,
        namedAt: r.named_at,
      })) ?? null,
    pieces: list.map((p) => {
      const c = countOf.get(p.id);
      return {
        id: p.id,
        kind: p.kind,
        kindLabel: p.kind_label,
        pieceKind: p.piece_kind,
        index: p.piece_index,
        datedOn: p.dated_on,
        fileName: p.file_name,
        standing: standingOf.get(p.id) ?? null,
        workPackageIds: packagesOf.get(p.id) ?? [],
        inBaseline: inBaseline.has(p.sha256),
        fragments: c?.fragments ?? 0,
        rows: p.source_entry_count,
        skipped: Array.isArray(p.skipped_entries) ? p.skipped_entries.length : 0,
        pages: p.page_count,
        pagesWithoutText: p.pages_without_text,
        // What the price cells of its rows hold: counts, never a value.
        prices:
          c && c.filled + c.empty + c.mention + c.unread > 0
            ? { filled: c.filled, empty: c.empty, mention: c.mention, unread: c.unread }
            : null,
        importedAt: p.created_at,
      };
    }),
  };
}
