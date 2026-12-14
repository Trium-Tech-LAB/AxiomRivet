// R22a: the suggested links of a register entry, computed from what the caller reads (every read
// goes through the caller's client, under row-level security: R11). Writes nothing.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../database.types";
import { all, allIn, currentDocuments, currentPattern, drawings } from "../tags/tags.server";
import { suggestLinks } from "./suggest";

type Client = SupabaseClient<Database>;

/**
 * The suggestions touching `entryId`, with their evidence, and the state of the tag source. An
 * external party gets none. shortcut: reads every current execution document of the project on
 * each call (the computation, focused on the entry, took about 0.2 s on 1,000 entries and 4,000
 * fragments, fabricated); prefilter in SQL (codes, values, tags) when the reads grow slow.
 */
export async function readSuggestions(
  db: Client,
  projectId: string,
  entryId: string,
  tags: boolean,
) {
  const access = await db.rpc("my_access", { p_project_id: projectId });
  if (access.error) throw new Error(access.error.message);
  // R11: an external party reads no suggestion (as it reads no link).
  if ((access.data ?? []).some((a) => a.party_kind !== "internal")) return null;
  const [entries, documents, pattern, items, links, rejections] = await Promise.all([
    all((from, to) =>
      db
        .from("register_entry")
        .select("id, code, title, kind")
        .eq("project_id", projectId)
        .order("id")
        .range(from, to),
    ),
    currentDocuments(db, projectId),
    currentPattern(db, projectId),
    all((from, to) =>
      db
        .from("note_item")
        .select("item_id, status, quantity, value, unit, inputs, fragment_id, passage, document_id")
        .eq("project_id", projectId)
        .order("seq")
        .range(from, to),
    ),
    all((from, to) =>
      db
        .from("entry_link")
        .select("from_entry_id, to_entry_id, entry_link_withdrawal(id)")
        .eq("project_id", projectId)
        .order("seq")
        .range(from, to),
    ),
    all((from, to) =>
      db
        .from("link_suggestion_rejection")
        .select("from_entry_id, to_entry_id, evidence")
        .eq("project_id", projectId)
        .order("seq")
        .range(from, to),
    ),
  ]);
  const [fragments, read] = await Promise.all([
    allIn(
      documents.map((d) => d.id),
      (chunk, from, to) =>
        db
          .from("live_fragment")
          .select("id, document_id, page, text")
          .in("document_id", chunk)
          .order("id")
          .range(from, to),
    ),
    drawings(db, projectId, pattern?.id ?? null),
  ]);
  // The current version of each item, validated by a person, of the current index of a note.
  const byDocument = new Map<string, typeof fragments>();
  for (const f of fragments) {
    const list = byDocument.get(f.document_id);
    if (list) list.push(f);
    else byDocument.set(f.document_id, [f]);
  }
  const notes = new Set(documents.filter((d) => d.kind === "calculation_note").map((d) => d.id));
  const current = new Map(items.map((i) => [i.item_id, i]));
  const result = suggestLinks({
    focus: entryId,
    entries,
    documents: documents.map((d) => ({
      id: d.id,
      entryId: d.entryId,
      language: d.language,
      fragments: byDocument.get(d.id) ?? [],
    })),
    items: [...current.values()]
      .filter((i) => i.status === "validated" && notes.has(i.document_id))
      .map((i) => ({
        documentId: i.document_id,
        quantity: i.quantity,
        value: i.value,
        unit: i.unit,
        inputs: i.inputs,
        fragmentId: i.fragment_id,
        passage: i.passage,
      })),
    pattern,
    drawings: read.map((d) => ({
      entryId: d.entryId,
      documentId: d.documentId,
      occurrences: d.reading?.occurrences ?? null,
    })),
    tags,
    links: links
      .filter((l) => l.entry_link_withdrawal.length === 0)
      .map((l) => ({ fromId: l.from_entry_id, toId: l.to_entry_id })),
    rejections: rejections.map((r) => ({
      fromId: r.from_entry_id,
      toId: r.to_entry_id,
      evidence: r.evidence,
    })),
  });
  const byId = new Map(entries.map((e) => [e.id, e]));
  const labels = new Map(documents.map((d) => [d.id, d.label]));
  const label = (id: string) => labels.get(id) ?? "";
  return {
    tagSource: result.tagSource,
    suggestions: result.suggestions.map((s) => {
      const other = byId.get(s.fromId === entryId ? s.toId : s.fromId);
      return {
        ...s,
        outgoing: s.fromId === entryId,
        other: { id: other?.id ?? "", code: other?.code ?? "", title: other?.title ?? "" },
        evidence: s.evidence.map((e) => ({
          ...e,
          foundIn: label(e.found.documentId),
          basisIn: e.basis ? label(e.basis.documentId) : null,
        })),
      };
    }),
  };
}

export type EntrySuggestions = NonNullable<Awaited<ReturnType<typeof readSuggestions>>>;
