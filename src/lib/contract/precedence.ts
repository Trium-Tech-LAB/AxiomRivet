import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../database.types";

type PieceKind = Database["public"]["Enums"]["piece_kind"];

/**
 * The order of precedence in force for a project, most binding kind first; null when none is
 * recorded. shortcut: a rank on one document reads as its kind; show the document once a step
 * ranks single pieces.
 */
export async function latestPrecedence(
  supabase: SupabaseClient<Database>,
  projectId: string,
): Promise<PieceKind[] | null> {
  const order = await supabase
    .from("precedence_order")
    .select("precedence_rank(rank, piece_kind)")
    .eq("project_id", projectId)
    .order("seq", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (order.error) throw new Error(order.error.message);
  if (!order.data) return null;
  return [...order.data.precedence_rank].sort((a, b) => a.rank - b.rank).map((r) => r.piece_kind);
}

/**
 * Whether a proposal cites differing passages of two different pieces: the order of precedence is
 * then shown beside them. The tool decides nothing about which one prevails.
 */
export function citesSeveralPieces(
  citations: { fragment_id: string; passage: string }[],
  documentOf: (fragmentId: string) => string | undefined,
): boolean {
  const pieces = new Map<string, string>();
  for (const c of citations) {
    const document = documentOf(c.fragment_id);
    if (!document) continue;
    for (const [other, passage] of pieces)
      if (other !== document && passage !== c.passage) return true;
    pieces.set(document, c.passage);
  }
  return false;
}
