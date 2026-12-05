// The suggestion code of R22a (src/lib/links/suggest.ts) run on the bench's corpus, as the server
// runs it on what a person reads: current documents, validated note items, R21's readings.
import { type SuggestInput, suggestLinks } from "../../../src/lib/links/suggest.ts";
import {
  SG_ENTRIES,
  SG_ITEMS,
  SG_PATTERN,
  type SgKey,
} from "../../../tests/fixtures/suggestions.ts";
import { PLANTED, type Scenario } from "../../suggestions/cases.ts";
import { type Corpus, locate, type ObservedRun, type Place } from "./bench.ts";

/** What the server would give the suggestion code for this scenario, every pair at once. */
export function codeInput(scenario: Scenario, corpus: Corpus): SuggestInput {
  return {
    entries: SG_ENTRIES.map((e) => ({ id: e.key, code: e.code, title: e.title, kind: e.kind })),
    documents: SG_ENTRIES.map((e) => ({
      id: e.key,
      entryId: e.key,
      language: "french",
      fragments: corpus.fragments
        .filter((f) => f.entry === e.key)
        .map((f) => ({ id: f.id, page: f.page, text: f.text })),
    })),
    items: SG_ITEMS.filter((i) => i.status === "validated").map((i) => ({
      documentId: i.note,
      quantity: i.quantity,
      value: i.value,
      unit: i.unit,
      inputs: [],
      fragmentId: locate(corpus, i.note, i.line).fragment.id,
      passage: i.line,
    })),
    pattern: {
      ...SG_PATTERN,
      prefixes: [...SG_PATTERN.prefixes],
      separators: [...SG_PATTERN.separators],
    },
    drawings: SG_ENTRIES.filter((e) => e.kind === "drawing").map((e) => ({
      entryId: e.key,
      documentId: e.key,
      occurrences: scenario.readings === "as_drawn" ? (corpus.readings.get(e.key) ?? []) : [],
    })),
    tags: scenario.tags,
    links: scenario.links.map((l) => ({ fromId: l.from, toId: l.to })),
    rejections: PLANTED.filter((l) => scenario.rejected.includes(l.id)).map((l) => ({
      fromId: l.from,
      toId: l.to,
      evidence: l.evidence.map((e) => e.key),
    })),
  };
}

export function codeRun(scenario: Scenario, corpus: Corpus): ObservedRun {
  const result = suggestLinks(codeInput(scenario, corpus));
  const place = (p: {
    documentId: string;
    fragmentId: string | null;
    page: number | null;
    excerpt: string;
  }): Place => ({
    entry: p.documentId as SgKey,
    fragment: p.fragmentId,
    page: p.page,
    excerpt: p.excerpt,
  });
  return {
    mode: "code",
    scenario: scenario.name,
    tagSource: result.tagSource.state,
    suggestions: result.suggestions.map((s) => ({
      from: s.fromId,
      to: s.toId,
      kind: s.kind,
      evidence: s.evidence.map((e) => ({
        source: e.source,
        key: e.key,
        found: place(e.found),
        basis: e.basis && place(e.basis),
      })),
    })),
  };
}
