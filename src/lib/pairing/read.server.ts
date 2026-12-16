import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../database.types";
import type { Decision, SourcePassage } from "./values";

export {
  type Decision,
  PAIRING_VERSION,
  PASSAGES_PER_PAGE,
  type PairingRefusal,
  type SourcePassage,
} from "./values";

type Client = SupabaseClient<Database>;

/** Ids per request: a long `in` list goes in the URL. */
const CHUNK = 200;

/**
 * The passages among `ids` the caller reads as sources of a pairing, read under row-level
 * security: a standard's passage outside `licensed_text`, or a piece outside the caller's
 * packages, is simply not there.
 */
export async function readSources(
  supabase: Client,
  ids: Iterable<string>,
): Promise<Map<string, SourcePassage>> {
  const wanted = [...new Set(ids)];
  const read = new Map<string, SourcePassage>();
  for (let i = 0; i < wanted.length; i += CHUNK) {
    const { data, error } = await supabase
      .from("fragment")
      .select(
        "id, phase, article, section_path, page, sheet, row_number, text, document(file_name, piece_kind)",
      )
      .in("phase", ["contract", "change_order", "reference"])
      .in("id", wanted.slice(i, i + CHUNK));
    if (error) throw new Error(error.message);
    for (const f of data)
      read.set(f.id, {
        fragmentId: f.id,
        side: f.phase === "reference" ? "reference" : "contract",
        fileName: f.document.file_name,
        pieceKind: f.document.piece_kind,
        article: f.article,
        sectionPath: f.section_path ?? [],
        page: f.page,
        sheet: f.sheet,
        rowNumber: f.row_number,
        text: f.text,
      });
  }
  return read;
}

/**
 * The decision that holds on each pair of passages whose deliverable passage is among
 * `fragmentIds` (`current_pairing_decision`: the latest per pair, the earlier ones stay readable
 * in `pairing_decision`), keyed "fragment/source".
 */
export async function latestDecisions(
  supabase: Client,
  fragmentIds: readonly string[],
): Promise<Map<string, { fragmentId: string; sourceFragmentId: string; decision: Decision }>> {
  const latest = new Map<
    string,
    { fragmentId: string; sourceFragmentId: string; decision: Decision }
  >();
  for (let i = 0; i < fragmentIds.length; i += CHUNK) {
    const { data, error } = await supabase
      .from("current_pairing_decision")
      .select("fragment_id, source_fragment_id, decision")
      .in("fragment_id", fragmentIds.slice(i, i + CHUNK));
    if (error) throw new Error(error.message);
    for (const d of data) {
      if (!d.fragment_id || !d.source_fragment_id) continue;
      latest.set(`${d.fragment_id}/${d.source_fragment_id}`, {
        fragmentId: d.fragment_id,
        sourceFragmentId: d.source_fragment_id,
        decision: d.decision === "confirmed" ? "confirmed" : "rejected",
      });
    }
  }
  return latest;
}
