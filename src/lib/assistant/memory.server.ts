// R140: what the people of a project already validated, beside each answer of the assistant. Read
// under the caller's policies by `project_memory`, without a model; never sent to the model and
// never part of the answer, whose citations stay the passages of the pieces (invariant 2).
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../database.types";
import { type ExchangeMemory, MEMORY_PER_KIND, type MemoryKind } from "./memory";

type Client = SupabaseClient<Database>;

/** The memory of the caller's question exchanges, keyed by exchange. */
export async function readMemory(
  supabase: Client,
  projectId: string,
  exchangeIds: string[],
): Promise<Record<string, ExchangeMemory>> {
  if (exchangeIds.length === 0) return {};
  const [rows, members] = await Promise.all([
    supabase.rpc("project_memory", {
      p_exchange_ids: exchangeIds.slice(0, 20),
      p_per_kind: MEMORY_PER_KIND,
    }),
    supabase.rpc("project_members", { p_project_id: projectId }),
  ]);
  if (rows.error) throw new Error(rows.error.message);
  if (members.error) throw new Error(members.error.message);
  const email = new Map((members.data ?? []).map((m) => [m.user_id, m.email]));
  const memory: Record<string, ExchangeMemory> = {};
  for (const r of rows.data ?? []) {
    const kind = r.kind as MemoryKind;
    const entry = memory[r.exchange_id] ?? { items: [], totals: {} };
    memory[r.exchange_id] = entry;
    entry.items.push({
      kind,
      itemId: r.item_id,
      text: r.text,
      context: r.context,
      meetingOn: r.meeting_on,
      status: r.status,
      decidedBy: email.get(r.decided_by) ?? null,
      decidedAt: r.decided_at,
    });
    entry.totals[kind] = r.total;
  }
  return memory;
}
