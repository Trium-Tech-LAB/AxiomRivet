// The number and index printed on each contract piece, as a person recorded them (R43): the
// latest row of each piece. A piece without one falls back on what its document row holds.

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../database.types";
import { allIn } from "../tags/tags.server";

export type PieceReference = { number: string; index: string | null };

export async function pieceReferences(
  user: SupabaseClient<Database>,
  documentIds: string[],
): Promise<Map<string, PieceReference>> {
  const rows = await allIn(documentIds, (chunk, from, to) =>
    user
      .from("piece_reference")
      .select("document_id, number, index_label, seq")
      .in("document_id", chunk)
      .order("seq", { ascending: false })
      .range(from, to),
  );
  const out = new Map<string, PieceReference>();
  for (const r of rows)
    if (!out.has(r.document_id)) out.set(r.document_id, { number: r.number, index: r.index_label });
  return out;
}
