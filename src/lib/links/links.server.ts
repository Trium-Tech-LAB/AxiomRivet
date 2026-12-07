// R12a: the links of a register entry and its open flags, read with the caller's own session (the
// policies decide what each account reads; an external design office reads none).
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../database.types";
import { type LinkKind, proposeTemplateLinks } from "./templates";

type Client = SupabaseClient<Database>;

const must = <T>(result: { data: T | null; error: { message: string } | null }) => {
  if (result.error) throw new Error(result.error.message);
  return result.data ?? ([] as T);
};

export type EntryLinks = Awaited<ReturnType<typeof readEntryLinks>>;

/** The entries of the project; for `entryId`, its links in force, open flags and proposals. */
export async function readEntryLinks(supabase: Client, projectId: string, entryId?: string) {
  const entries = must(
    await supabase
      .from("register_entry")
      .select("id, code, title, kind, work_package_id")
      .eq("project_id", projectId)
      .order("code"),
  ).map((e) => ({
    id: e.id,
    code: e.code,
    title: e.title,
    kind: e.kind,
    workPackageId: e.work_package_id,
  }));
  const entry = entries.find((e) => e.id === entryId);
  if (!entry) return { entries, entry: null, links: [], flags: [], proposals: [] };
  const [links, flags] = await Promise.all([
    supabase
      .from("entry_link")
      .select("id, from_entry_id, to_entry_id, kind, origin, created_at, entry_link_withdrawal(id)")
      .or(`from_entry_id.eq.${entry.id},to_entry_id.eq.${entry.id}`)
      .order("seq"),
    supabase
      .from("entry_flag")
      .select(
        "id, source_entry_id, source_index_label, created_at, entry_link(kind), entry_flag_clearance(id)",
      )
      .eq("entry_id", entry.id)
      .order("seq"),
  ]);
  const byId = new Map(entries.map((e) => [e.id, e]));
  const inForce = must(links)
    .filter((l) => l.entry_link_withdrawal.length === 0)
    .map((l) => {
      const outgoing = l.from_entry_id === entry.id;
      const other = byId.get(outgoing ? l.to_entry_id : l.from_entry_id);
      return {
        id: l.id,
        fromId: l.from_entry_id,
        toId: l.to_entry_id,
        kind: l.kind as LinkKind,
        origin: l.origin,
        outgoing,
        other: { id: other?.id ?? "", code: other?.code ?? "", title: other?.title ?? "" },
        at: l.created_at,
      };
    });
  return {
    entries,
    entry,
    links: inForce,
    flags: must(flags)
      .filter((f) => f.entry_flag_clearance.length === 0)
      .map((f) => ({
        id: f.id,
        sourceCode: byId.get(f.source_entry_id)?.code ?? "",
        index: f.source_index_label,
        kind: (f.entry_link?.kind ?? "refers_to") as LinkKind,
        at: f.created_at,
      })),
    proposals: proposeTemplateLinks(entry, entries, inForce).map((p) => ({
      ...p,
      code: byId.get(p.toId)?.code ?? "",
      title: byId.get(p.toId)?.title ?? "",
    })),
  };
}
