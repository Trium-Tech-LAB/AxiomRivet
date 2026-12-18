// R13: the orders a caller reads, with the caller's own session (see orders.ts).
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../database.types";
import { browserUrl } from "../supabase-config";
import type { OrderFormat } from "./orders";

type Client = SupabaseClient<Database>;

export const must = <T>(result: { data: T | null; error: { message: string } | null }) => {
  if (result.error) throw new Error(result.error.message);
  return result.data ?? ([] as T);
};

export type Order = {
  id: string;
  number: number;
  partyId: string;
  partyName: string;
  at: string;
  instructions: string;
  formats: OrderFormat[];
  hoursClause: boolean;
  clause: "accepted" | "refused" | null;
  acknowledgedAt: string | null;
  entries: { entryId: string; code: string; title: string; dueOn: string; dueSource: "manual" }[];
  pieces: {
    documentId: string;
    fileName: string;
    kind: string | null;
    sha256: string;
    url: string | null;
  }[];
  /** The pieces of the package with a later revision, by name as sent. */
  changed: string[];
};

/** The orders the caller reads on a project, oldest first, numbered in that order. */
export async function readOrders(supabase: Client, projectId: string): Promise<Order[]> {
  const [orders, parties, entries, pieces, acks, clauses, changes] = await Promise.all([
    supabase
      .from("party_order")
      .select("id, party_id, instructions, formats, hours_clause, created_at")
      .eq("project_id", projectId)
      .order("seq"),
    supabase.from("party").select("id, name").eq("project_id", projectId),
    supabase
      .from("party_order_entry")
      .select("order_id, entry_id, due_on, due_source")
      .eq("project_id", projectId),
    supabase
      .from("party_order_piece")
      .select("order_id, document_id, file_name, piece_kind, sha256")
      .eq("project_id", projectId)
      .order("file_name"),
    supabase.from("party_order_ack").select("order_id, created_at").eq("project_id", projectId),
    supabase.from("party_order_clause").select("order_id, decision").eq("project_id", projectId),
    supabase.rpc("order_input_changes", { p_project_id: projectId }),
  ]);
  const entryIds = [...new Set(must(entries).map((e) => e.entry_id))];
  const documentIds = [...new Set(must(pieces).map((p) => p.document_id))];
  const [registered, documents] = await Promise.all([
    entryIds.length
      ? supabase.from("register_entry").select("id, code, title").in("id", entryIds)
      : { data: [], error: null },
    documentIds.length
      ? supabase.from("document").select("id, storage_path, file_name").in("id", documentIds)
      : { data: [], error: null },
  ]);
  // A piece the caller no longer reads keeps its line, without a link.
  const urls = new Map(
    await Promise.all(
      must(documents).map(async (d) => {
        if (!d.storage_path) return [d.id, null] as const;
        const signed = await supabase.storage
          .from("documents")
          .createSignedUrl(d.storage_path, 60 * 60, { download: d.file_name });
        // As the browser reaches Storage (the proxy), not as the server does (the gateway).
        return [d.id, browserUrl(signed.data?.signedUrl)] as const;
      }),
    ),
  );
  const entryOf = new Map(must(registered).map((e) => [e.id, e]));
  return must(orders).map((o, i) => ({
    id: o.id,
    number: i + 1,
    partyId: o.party_id,
    partyName: must(parties).find((p) => p.id === o.party_id)?.name ?? "",
    at: o.created_at,
    instructions: o.instructions,
    formats: o.formats,
    hoursClause: o.hours_clause,
    clause: must(clauses).find((c) => c.order_id === o.id)?.decision ?? null,
    acknowledgedAt: must(acks).find((a) => a.order_id === o.id)?.created_at ?? null,
    entries: must(entries)
      .filter((e) => e.order_id === o.id)
      .map((e) => ({
        entryId: e.entry_id,
        code: entryOf.get(e.entry_id)?.code ?? "",
        title: entryOf.get(e.entry_id)?.title ?? "",
        dueOn: e.due_on,
        dueSource: e.due_source,
      }))
      .sort((a, b) => a.code.localeCompare(b.code)),
    pieces: must(pieces)
      .filter((p) => p.order_id === o.id)
      .map((p) => ({
        documentId: p.document_id,
        fileName: p.file_name,
        kind: p.piece_kind,
        sha256: p.sha256,
        url: urls.get(p.document_id) ?? null,
      })),
    changed: must(changes)
      .filter((c) => c.order_id === o.id)
      .map((c) => c.file_name),
  }));
}

/** The entries whose latest order carries the declared-hours clause, accepted (R12 deposit). */
export function hoursOffered(orders: Order[]): Set<string> {
  const latest = new Map<string, Order>();
  for (const order of orders) for (const e of order.entries) latest.set(e.entryId, order);
  return new Set(
    [...latest].filter(([, o]) => o.hoursClause && o.clause === "accepted").map(([id]) => id),
  );
}
