// A person's own assistant exchanges as the screen shows them (R43), read on the server by the
// screen and by the API (R121).
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../database.types";
import { allIn } from "../tags/tags.server";
import { featureIndicative, validatedFeatures } from "../validation/features";
import { type Exchange, type Preset, type Searched, SHOWN_EXCHANGES } from "./screen";
import type { ExchangeStatus, StoredContradiction, StoredRemoval, StoredSentence } from "./values";

/**
 * A person's own exchanges in a project, newest first, as the assistant screen shows them (R43),
 * or the one named by `id`: a passage whose fragment the person no longer reads is withheld.
 * Shared by the screen and the API (R121).
 */
export async function readExchanges(
  supabase: SupabaseClient<Database>,
  projectId: string,
  userId: string,
  id?: string,
) {
  let query = supabase
    .from("assistant_exchange")
    .select(
      "id, kind, question, register_entry_id, as_of, asked_at, status, fixed, model_called, passages, prompt_version, sentences, removed, contradictions, searched, preset",
    )
    .eq("project_id", projectId)
    .eq("asked_by", userId);
  if (id) query = query.eq("id", id);
  const [rows, validated] = await Promise.all([
    query.order("seq", { ascending: false }).limit(SHOWN_EXCHANGES),
    validatedFeatures(supabase),
  ]);
  if (rows.error) throw new Error(rows.error.message);
  const exchanges: Exchange[] = (rows.data ?? []).map((r) => ({
    id: r.id,
    kind: r.kind as Exchange["kind"],
    question: r.question,
    entryId: r.register_entry_id,
    asOf: r.as_of,
    askedAt: r.asked_at,
    status: r.status as ExchangeStatus,
    fixed: r.fixed,
    modelCalled: r.model_called,
    passagesSent: r.passages.length,
    // A model's answer is indicative until its feature version is validated; the preset list is
    // computed, not proposed, but its version is reported all the same.
    indicative: featureIndicative(
      validated,
      r.kind === "preset" ? "assistant_preset" : "assistant",
      r.prompt_version,
    ),
    sentences: r.sentences as StoredSentence[],
    removed: r.removed as StoredRemoval[],
    contradictions: r.contradictions as StoredContradiction[],
    searched: r.searched as Searched | null,
    preset: r.preset as Preset | null,
  }));
  // The file name beside each citation: the documents the caller reads.
  const documentIds = new Set<string>();
  const fragmentIds = new Set<string>();
  for (const e of exchanges) {
    for (const s of e.sentences) for (const c of s.citations) fragmentIds.add(c.fragment_id);
    for (const g of e.preset?.groups ?? []) {
      documentIds.add(g.document_id);
      for (const l of g.lines) fragmentIds.add(l.fragment_id);
    }
  }
  const fragments = await allIn([...fragmentIds], (chunk, from, to) =>
    supabase.from("fragment").select("id, document_id").in("id", chunk).range(from, to),
  );
  for (const f of fragments) documentIds.add(f.document_id);
  const documents = await allIn([...documentIds], (chunk, from, to) =>
    supabase.from("document").select("id, file_name").in("id", chunk).range(from, to),
  );
  const fileOf = new Map(documents.map((d) => [d.id, d.file_name]));
  // A passage stored when the caller read its fragment is not shown once they no longer do
  // (rights withdrawn since): its citation stays, its text is withheld (R43 review, S7).
  const readable = new Set(fragments.map((f) => f.id));
  const mask = <C extends { fragment_id: string; passage: string }>(c: C): C =>
    readable.has(c.fragment_id) ? c : { ...c, passage: "" };
  for (const e of exchanges) {
    e.sentences = e.sentences.map((x) => ({ ...x, text: "", citations: x.citations.map(mask) }));
    if (e.preset)
      e.preset = {
        ...e.preset,
        groups: e.preset.groups.map((g) => ({ ...g, lines: g.lines.map(mask) })),
      };
  }
  return {
    exchanges,
    fileOfFragment: Object.fromEntries(
      fragments.map((f) => [f.id, fileOf.get(f.document_id) ?? null]),
    ),
    fileOfDocument: Object.fromEntries(fileOf),
  };
}
