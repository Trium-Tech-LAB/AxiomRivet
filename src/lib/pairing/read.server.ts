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
  options: { changeOrders?: "in_force_now" | "all" } = {},
): Promise<Map<string, SourcePassage>> {
  const wanted = [...new Set(ids)];
  const read = new Map<string, SourcePassage>();
  const now = new Date();
  const inForce = new Map<string, boolean>();
  for (let i = 0; i < wanted.length; i += CHUNK) {
    const { data, error } = await supabase
      .from("fragment")
      .select(
        "id, phase, document_id, article, section_path, page, sheet, row_number, text, document(file_name, piece_kind)",
      )
      .in("phase", ["contract", "change_order", "reference"])
      .in("id", wanted.slice(i, i + CHUNK));
    if (error) throw new Error(error.message);
    // As the search and the database (pairing_source_readable): a change order's passage only
    // while that order is in force. A withdrawn order's pairing is neither shown nor actionable;
    // the sampled audit reads it as it was proposed (`all`).
    if (options.changeOrders !== "all")
      for (const id of new Set(
        data.filter((f) => f.phase === "change_order").map((f) => f.document_id),
      )) {
        if (inForce.has(id)) continue;
        const check = await supabase.rpc("change_order_in_force", {
          p_document_id: id,
          p_effective_on: now.toISOString().slice(0, 10),
          p_recorded_at: now.toISOString(),
        });
        if (check.error) throw new Error(check.error.message);
        inForce.set(id, check.data === true);
      }
    for (const f of data) {
      if (
        f.phase === "change_order" &&
        options.changeOrders !== "all" &&
        !inForce.get(f.document_id)
      )
        continue;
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
  }
  return read;
}

type LatestDecision = {
  /** The proposal the decision was taken on: a later decision on the same pair goes through it. */
  candidateId: string;
  fragmentId: string;
  sourceFragmentId: string;
  decision: Decision;
};

/**
 * The decision that holds on each pair of passages whose deliverable passage is among
 * `fragmentIds` (`current_pairing_decision`: the latest per pair, the earlier ones stay readable
 * in `pairing_decision`), keyed "fragment/source".
 */
export async function latestDecisions(
  supabase: Client,
  fragmentIds: readonly string[],
): Promise<Map<string, LatestDecision>> {
  const latest = new Map<string, LatestDecision>();
  for (let i = 0; i < fragmentIds.length; i += CHUNK) {
    const { data, error } = await supabase
      .from("current_pairing_decision")
      .select("candidate_id, fragment_id, source_fragment_id, decision")
      .in("fragment_id", fragmentIds.slice(i, i + CHUNK));
    if (error) throw new Error(error.message);
    for (const d of data) {
      if (!d.candidate_id || !d.fragment_id || !d.source_fragment_id) continue;
      latest.set(`${d.fragment_id}/${d.source_fragment_id}`, {
        candidateId: d.candidate_id,
        fragmentId: d.fragment_id,
        sourceFragmentId: d.source_fragment_id,
        decision: d.decision === "confirmed" ? "confirmed" : "rejected",
      });
    }
  }
  return latest;
}
