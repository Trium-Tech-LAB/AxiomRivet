import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../database.types";

type Client = SupabaseClient<Database>;

/** The checklist items of the deployment, with their theme name where the caller reads it. */
export async function readChecklist(supabase: Client) {
  const [items, states, names] = await Promise.all([
    supabase
      .from("checklist_item")
      .select("id, theme_id, text, trade, entry_kind, decided_by, decided_at")
      .order("decided_at"),
    supabase.from("checklist_item_state").select("item_id, active, seq").order("seq"),
    supabase.from("remark_theme_name").select("theme_id, name, seq").order("seq"),
  ]);
  for (const r of [items, states, names]) if (r.error) throw new Error(r.error.message);
  const activeOf = new Map<string, boolean>();
  for (const s of states.data ?? []) activeOf.set(s.item_id, s.active);
  const nameOf = new Map<string, string>();
  for (const n of names.data ?? []) nameOf.set(n.theme_id, n.name);
  const me = (await supabase.auth.getUser()).data.user?.id ?? null;
  const admin = await supabase.rpc("is_deployment_admin");
  return (items.data ?? []).map((i) => ({
    id: i.id,
    themeId: i.theme_id,
    themeName: nameOf.get(i.theme_id) ?? null,
    text: i.text,
    trade: i.trade,
    entryKind: i.entry_kind,
    active: activeOf.get(i.id) ?? false,
    canRetire: i.decided_by === me || admin.data === true,
  }));
}

/** The items that apply to an entry, each with its latest mark in the current drafting round. */
export async function readEntryChecklist(supabase: Client, entryId: string, projectId: string) {
  const [rows, members] = await Promise.all([
    supabase.rpc("entry_checklist", { p_entry_id: entryId }),
    supabase.rpc("project_members", { p_project_id: projectId }),
  ]);
  if (rows.error) throw new Error(rows.error.message);
  const emailOf = new Map((members.data ?? []).map((m) => [m.user_id, m.email]));
  return (rows.data ?? []).map((r) => ({
    itemId: r.item_id,
    text: r.text,
    mark: r.mark,
    note: r.note,
    markedBy: r.marked_by ? (emailOf.get(r.marked_by) ?? null) : null,
    markedAt: r.marked_at,
  }));
}
