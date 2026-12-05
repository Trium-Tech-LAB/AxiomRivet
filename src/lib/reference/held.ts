import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../database.types";
import { mayReachModel } from "./passages";

export type ReadFragments = Map<
  string,
  { article: string | null; pieceKind: string | null; documentId: string }
>;

/** Ids per request: a long `in` list goes in the URL. */
const CHUNK = 200;

/**
 * The fragments among `ids` the caller reads, with their article and piece kind. Read under RLS:
 * a standard's fragment is hidden outside licensed_text, and so are other work packages'.
 */
export async function readFragments(
  supabase: SupabaseClient<Database>,
  ids: Iterable<string | null | undefined>,
): Promise<ReadFragments> {
  const wanted = [...new Set([...ids].filter((id): id is string => !!id))];
  const read: ReadFragments = new Map();
  for (let i = 0; i < wanted.length; i += CHUNK) {
    const { data, error } = await supabase
      .from("fragment")
      .select("id, article, document_id, document(piece_kind)")
      .in("id", wanted.slice(i, i + CHUNK));
    if (error) throw new Error(error.message);
    for (const f of data)
      read.set(f.id, {
        article: f.article,
        pieceKind: f.document.piece_kind,
        documentId: f.document_id,
      });
  }
  return read;
}

/**
 * The passage a screen shows or an export carries (R17), failing closed: none when its fragment is
 * not read; with `settings` (an export), none of a standard while the model switch is off.
 */
export function heldPassage(
  read: ReadFragments,
  fragmentId: string | null | undefined,
  passage: string | null | undefined,
  settings?: { modelPassages: boolean },
): string | null {
  if (!passage) return null;
  if (!fragmentId) return passage;
  const fragment = read.get(fragmentId);
  if (!fragment) return null;
  return settings && !mayReachModel(fragment.pieceKind, settings) ? null : passage;
}
