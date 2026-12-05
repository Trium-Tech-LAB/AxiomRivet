// R22a: suggested links between register entries, each a proposal a person confirms (through
// create_entry_link) or rejects, with the evidence shown. Pure and deterministic: no model, no
// database; suggest.server.ts reads what the caller may read, the bench calls this directly.
//   - reference: an entry's current document cites another entry's code (searched when it holds a
//     letter and a digit, 5 characters at least) or title (3 words and 16 characters at least);
//   - value: a validated item of a current note (R19) written with the same unit on a datasheet or
//     a schedule (an entry of kind `other`), read as R22 reads a value; a rounded or converted value
//     is missed;
//   - tag: a tag of a validated note item or of a schedule read on a drawing by R21; off, and said
//     so, when R21 read no tag or a person switched it off.
import { ambiguousValue, MISREAD_BEFORE } from "../datasheet/compare";
import { foldUnit, GROUP_SEPARATORS, THRESHOLD_PATTERN, UNIT_KINDS } from "../requirements/values";
import { findTags, type TagPattern, tagRegex } from "../tags/pattern";
import type { EntryKind, LinkKind } from "./templates";

export const SUGGESTION_SOURCES = ["reference", "value", "tag"] as const;
export type SuggestionSource = (typeof SUGGESTION_SOURCES)[number];
export type TagSourceState = "on" | "switchedOff" | "noPattern" | "notRead" | "noTags";

export type SuggestEntry = {
  id: string;
  code: string;
  title: string;
  kind: EntryKind;
};
/** The current document of an entry, with its fragments. */
export type SuggestDocument = {
  id: string;
  entryId: string;
  language: "french" | "english";
  fragments: { id: string; page: number | null; text: string }[];
};
/** A validated item of a current note. */
export type SuggestItem = {
  documentId: string;
  quantity: string;
  value: string;
  unit: string | null;
  inputs: string[];
  fragmentId: string;
  passage: string;
};
/** A current drawing and the tags R21 read on it; null when it has no reading. */
export type SuggestDrawing = {
  entryId: string;
  documentId: string;
  occurrences: { tag: string; page: number; found: string }[] | null;
};
export type Place = {
  documentId: string;
  fragmentId: string | null;
  page: number | null;
  excerpt: string;
};
export type Evidence = {
  source: SuggestionSource;
  /** What a rejection records: `<source>:<code or title | number unit | tag>`. */
  key: string;
  label: string;
  found: Place;
  basis: Place | null;
};
export type Suggestion = { fromId: string; toId: string; kind: LinkKind; evidence: Evidence[] };

export type SuggestInput = {
  entries: SuggestEntry[];
  documents: SuggestDocument[];
  items: SuggestItem[];
  pattern: TagPattern | null;
  drawings: SuggestDrawing[];
  /** The person's switch of the tag source. */
  tags: boolean;
  links: { fromId: string; toId: string }[];
  rejections: { fromId: string; toId: string; evidence: string[] }[];
};

/** The kind a pair's types call for; a person may still link by hand with another. */
export const suggestedKind = (from: EntryKind, to: EntryKind): LinkKind =>
  from === "calculation_note" && to === "drawing"
    ? "sizes"
    : from === "calculation_note" && to === "datasheet"
      ? "specifies_equipment_of"
      : "refers_to";

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
// Dash look-alikes read as "-", one for one, so indices stay those of the text.
const plain = (s: string) => s.replace(/[\u2010-\u2015\u2212]/g, "-");
// Not inside a longer code (as R21's tags): "XPLN-1", "PLN-10", "PLN-1-B" do not cite "PLN-1".
const BEFORE = String.raw`(?<![\p{L}\p{N}]|[\p{L}\p{N}][\-_.])`;
const AFTER = String.raw`(?![\p{L}\p{N}]|[\-_.][\p{L}\p{N}])`;

export const MIN_CODE = 5;
export const MIN_TITLE = 16;

/** How an entry is cited: its code and its title, when long enough to be told apart. */
function citations(e: SuggestEntry): { label: string; regex: RegExp }[] {
  const out: { label: string; regex: RegExp }[] = [];
  const code = plain(e.code.normalize("NFC"));
  if (code.length >= MIN_CODE && /\p{L}/u.test(code) && /\p{N}/u.test(code))
    out.push({ label: e.code, regex: new RegExp(`${BEFORE}${escapeRe(code)}${AFTER}`, "giu") });
  const words = plain(e.title.normalize("NFC")).trim().split(/\s+/);
  if (words.length >= 3 && e.title.trim().length >= MIN_TITLE)
    out.push({
      label: e.title.trim(),
      regex: new RegExp(
        `(?<![\\p{L}\\p{N}])${words.map((w) => escapeRe(w).replace(/['’]/g, "['’]")).join("\\s+")}(?![\\p{L}\\p{N}])`,
        "giu",
      ),
    });
  return out;
}

const WINDOW = 60;
/** The text around [start, end), an exact substring of `text`. */
const around = (text: string, start: number, end: number) =>
  text.slice(Math.max(0, start - WINDOW), Math.min(text.length, end + WINDOW));

/** A number as the note's reader stores it: no group, point decimal, no useless zero. */
export function canonicalNumber(written: string): string {
  const [whole = "", decimals = ""] = written
    .replace(GROUP_SEPARATORS, "")
    .replace(",", ".")
    .split(".");
  const w = whole.replace(/^0+(?=\d)/, "");
  const d = decimals.replace(/0+$/, "");
  return d ? `${w}.${d}` : w;
}

// A number on its own: not the tail of a longer or grouped one.
const NUMBER =
  /(?<![\p{L}\p{N}.,]|\p{N}[   ])(\d{1,3}(?:[   ]\d{3})+(?:[.,]\d+)?|\d+(?:[.,]\d+)?)(?![.,]?\d)/gu;

/**
 * Every place `text` writes `value` followed by `unit` (folded), read as R22 reads a value: not
 * ambiguous in the document's language, nothing before it that changes its meaning (a sign, a
 * factor, a range, a bound). Returns [start, end) of the value and its unit as written.
 */
export function valueWritten(
  text: string,
  language: "french" | "english",
  value: string,
  unit: string,
): [number, number][] {
  const folded = foldUnit(unit);
  const wanted = canonicalNumber(value);
  const out: [number, number][] = [];
  for (const m of text.matchAll(NUMBER)) {
    const written = m[1] ?? "";
    const start = m.index ?? 0;
    if (!THRESHOLD_PATTERN.test(written) || ambiguousValue(language, written)) continue;
    if (canonicalNumber(written) !== wanted) continue;
    const after = text.slice(start + written.length);
    const space = after.length - after.trimStart().length;
    // The unit as written: the shortest slice that folds to it.
    let length = 0;
    for (let k = 1; k <= folded.length + 4 && k <= after.length - space; k++)
      if (foldUnit(after.slice(space, space + k)) === folded) {
        length = k;
        break;
      }
    if (!length || /^[\p{L}\p{N}/]/u.test(after.slice(space + length))) continue;
    if (MISREAD_BEFORE.test(text.slice(0, start))) continue;
    out.push([start, start + written.length + space + length]);
  }
  return out;
}

/** The tag source's state and counts, as the screen says them. */
export function tagSourceOf(input: Pick<SuggestInput, "tags" | "pattern" | "drawings">) {
  const read = input.drawings.filter((d) => d.occurrences !== null);
  const withTags = read.filter((d) => (d.occurrences ?? []).length > 0);
  const state: TagSourceState = !input.tags
    ? "switchedOff"
    : !input.pattern
      ? "noPattern"
      : read.length === 0
        ? "notRead"
        : withTags.length === 0
          ? "noTags"
          : "on";
  return { state, drawings: input.drawings.length, read: read.length, withTags: withTags.length };
}

export function suggestLinks(input: SuggestInput) {
  const entry = new Map(input.entries.map((e) => [e.id, e]));
  const documentOf = new Map(input.documents.map((d) => [d.id, d]));
  const found = new Map<string, Map<string, Evidence>>();
  const add = (fromId: string, toId: string, e: Evidence) => {
    if (fromId === toId || !entry.has(fromId) || !entry.has(toId)) return;
    const pair = `${fromId}\u0000${toId}`;
    const held = found.get(pair) ?? new Map<string, Evidence>();
    if (!held.has(e.key)) held.set(e.key, e);
    found.set(pair, held);
  };

  // References: every current document against every other entry's code and title.
  const cited = input.entries.map((e) => ({ entry: e, citations: citations(e) }));
  for (const d of input.documents)
    for (const f of d.fragments) {
      const text = plain(f.text);
      for (const { entry: target, citations: cs } of cited) {
        if (target.id === d.entryId) continue;
        for (const c of cs) {
          const m = text.matchAll(c.regex).next().value;
          if (!m) continue;
          const at = m.index ?? 0;
          add(d.entryId, target.id, {
            source: "reference",
            key: `reference:${c.label}`,
            label: c.label,
            found: {
              documentId: d.id,
              fragmentId: f.id,
              page: f.page,
              excerpt: around(f.text, at, at + m[0].length),
            },
            basis: null,
          });
        }
      }
    }

  // Values: validated note items against datasheets and schedules.
  const listing = input.documents.filter((d) => {
    const kind = entry.get(d.entryId)?.kind;
    return kind === "datasheet" || kind === "other";
  });
  for (const item of input.items) {
    const note = documentOf.get(item.documentId);
    if (!note || !item.unit || !(foldUnit(item.unit) in UNIT_KINDS)) continue;
    const key = `value:${canonicalNumber(item.value)} ${foldUnit(item.unit)}`;
    for (const d of listing) {
      if (d.entryId === note.entryId) continue;
      for (const f of d.fragments) {
        const [hit] = valueWritten(f.text, d.language, item.value, item.unit);
        if (!hit) continue;
        add(note.entryId, d.entryId, {
          source: "value",
          key,
          label: `${f.text.slice(hit[0], hit[1])}`,
          found: {
            documentId: d.id,
            fragmentId: f.id,
            page: f.page,
            excerpt: around(f.text, ...hit),
          },
          basis: {
            documentId: note.id,
            fragmentId: item.fragmentId,
            page: null,
            excerpt: item.passage,
          },
        });
        break;
      }
    }
  }

  // Tags: of validated note items and of schedules, read on drawings by R21.
  const tagSource = tagSourceOf(input);
  if (tagSource.state === "on" && input.pattern) {
    const pattern = input.pattern;
    const regex = tagRegex(pattern);
    const sources: { entryId: string; tag: string; basis: Place }[] = [];
    for (const item of input.items) {
      const note = documentOf.get(item.documentId);
      if (!note) continue;
      for (const m of findTags(
        [item.quantity, item.passage, ...item.inputs].join("\n"),
        pattern,
        regex,
      ))
        sources.push({
          entryId: note.entryId,
          tag: m.tag,
          basis: {
            documentId: note.id,
            fragmentId: item.fragmentId,
            page: null,
            excerpt: item.passage,
          },
        });
    }
    for (const d of input.documents.filter((x) => entry.get(x.entryId)?.kind === "other"))
      for (const f of d.fragments)
        for (const m of findTags(f.text, pattern, regex))
          sources.push({
            entryId: d.entryId,
            tag: m.tag,
            basis: {
              documentId: d.id,
              fragmentId: f.id,
              page: f.page,
              excerpt: around(f.text, m.index, m.index + m.length),
            },
          });
    for (const w of input.drawings) {
      const first = new Map<string, { page: number; found: string }>();
      for (const o of [...(w.occurrences ?? [])].sort((a, b) => a.page - b.page))
        if (!first.has(o.tag)) first.set(o.tag, o);
      for (const s of sources) {
        const o = first.get(s.tag);
        if (o)
          add(s.entryId, w.entryId, {
            source: "tag",
            key: `tag:${s.tag}`,
            label: s.tag,
            found: { documentId: w.documentId, fragmentId: null, page: o.page, excerpt: o.found },
            basis: s.basis,
          });
      }
    }
  }

  // A pair already linked, in either direction, is not suggested; a rejected evidence stays gone.
  const linked = new Set(
    input.links.flatMap((l) => [`${l.fromId}\u0000${l.toId}`, `${l.toId}\u0000${l.fromId}`]),
  );
  const suggestions: Suggestion[] = [];
  for (const [pair, held] of found) {
    if (linked.has(pair)) continue;
    const [fromId = "", toId = ""] = pair.split("\u0000");
    const rejected = new Set(
      input.rejections
        .filter((r) => r.fromId === fromId && r.toId === toId)
        .flatMap((r) => r.evidence),
    );
    const evidence = [...held.values()].filter((e) => !rejected.has(e.key));
    const from = entry.get(fromId);
    const to = entry.get(toId);
    if (evidence.length === 0 || !from || !to) continue;
    suggestions.push({ fromId, toId, kind: suggestedKind(from.kind, to.kind), evidence });
  }
  // Ranked by how many sources agree, then by how much evidence, then by code.
  const sources = (s: Suggestion) => new Set(s.evidence.map((e) => e.source)).size;
  suggestions.sort(
    (a, b) =>
      sources(b) - sources(a) ||
      b.evidence.length - a.evidence.length ||
      (entry.get(a.fromId)?.code ?? "").localeCompare(entry.get(b.fromId)?.code ?? "") ||
      (entry.get(a.toId)?.code ?? "").localeCompare(entry.get(b.toId)?.code ?? ""),
  );
  return { suggestions, tagSource };
}

export type SuggestResult = ReturnType<typeof suggestLinks>;
