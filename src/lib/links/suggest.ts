// R22a: suggested links between register entries, each a proposal a person confirms (through
// create_entry_link) or rejects, with the evidence shown. Pure and deterministic: no model, no
// database; suggest.server.ts reads what the caller may read, the bench calls this directly.
//   - reference: an entry's current document cites another entry's code (searched when it holds a
//     letter and a digit, 5 characters at least) or title (3 words and 16 characters at least);
//   - value: a validated item of a current note (R19) written with the same unit on a datasheet or
//     a schedule (an entry of kind `other`), read as R22 reads a value; a rounded or converted value
//     is missed, and a value written on more than MAX_LISTINGS of them tells none apart;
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
  /** Only the pairs that touch this entry (the screen's); every pair when absent (the bench). */
  focus?: string;
};

/** The kind a pair's types call for; a person may still link by hand with another. */
export const suggestedKind = (from: EntryKind, to: EntryKind): LinkKind =>
  from === "calculation_note" && to === "drawing"
    ? "sizes"
    : from === "calculation_note" && to === "datasheet"
      ? "specifies_equipment_of"
      : "refers_to";

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
// Dash look-alikes read as "-" and every space as " ", one for one, so indices stay those of the text.
const plain = (s: string) =>
  s.replace(/[\u2010-\u2015\u2212\ufe63\uff0d]/g, "-").replace(/[\p{Zs}\t]/gu, " ");
// Not inside a longer code (as R21's tags): "XPLN-1", "PLN-10", "PLN-1-B", "PLN-1/B", "PLN-1,5"
// do not cite "PLN-1".
const BEFORE = String.raw`(?<![\p{L}\p{N}]|[\p{L}\p{N}][\-_.])`;
const AFTER = String.raw`(?![\p{L}\p{N}]|[\-_./][\p{L}\p{N}]|,\p{N})`;

export const MIN_CODE = 5;
export const MIN_TITLE = 16;

type Citation = { label: string; folded: string; regex: RegExp };
const fold = (s: string) => plain(s.normalize("NFC")).toLowerCase().replace(/’/g, "'").trim();

/** How an entry is cited: its code and its title, when long enough to be told apart. */
function citations(e: SuggestEntry): Citation[] {
  const out: Citation[] = [];
  const code = plain(e.code.normalize("NFC"));
  if (code.length >= MIN_CODE && /\p{L}/u.test(code) && /\p{N}/u.test(code))
    out.push({
      label: e.code,
      folded: fold(code),
      regex: new RegExp(`${BEFORE}${escapeRe(code)}${AFTER}`, "giu"),
    });
  const words = plain(e.title.normalize("NFC")).trim().split(/\s+/);
  if (words.length >= 3 && e.title.trim().length >= MIN_TITLE)
    out.push({
      label: e.title.trim(),
      folded: words.map(fold).join(" "),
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

// A number on its own, in plain() text: not the tail of a longer or grouped one.
const NUMBER =
  /(?<![\p{L}\p{N}.,]|\p{N} )(\d{1,3}(?: \d{3})+(?:[.,]\d+)?|\d+(?:[.,]\d+)?)(?![.,]?\d)/gu;
// Bounds R22's list does not hold, read here as changing what the value states.
const BOUND_BEFORE = /(?:\*|(?:^|[\s(])(?:jusqu'\s*(?:à|a)|maximum|minimum|up to))\s*$/iu;
// What is read before a value: enough for any sign, factor, range or bound, and no more.
const LOOK_BACK = 24;
// A unit the engine converts, as written right after a value: any case, superscripts, spaces
// inside ("m³ / h"), and on a boundary ("m3/h", not the "m" of it, not "m3/hab"). Units are
// prefix-free on a boundary, so the first alternative that matches is the only one.
const UNIT_AFTER = new RegExp(
  `\\s*(${Object.keys(UNIT_KINDS)
    .map((u) =>
      [...u].map((c) => (c === "2" ? "[2²]" : c === "3" ? "[3³]" : escapeRe(c))).join("\\s*"),
    )
    .join("|")})(?![\\p{L}\\p{N}/])`,
  "iuy",
);

/**
 * Every value with a unit that `text` writes, read as R22 reads a value: not ambiguous in the
 * document's language, nothing before it that changes its meaning (a sign, a factor, a range, a
 * bound). `key` is `<number> <folded unit>`; [start, end) is the value and its unit as written.
 */
export function valuesIn(text: string, language: "french" | "english") {
  const s = plain(text);
  const out: { key: string; start: number; end: number }[] = [];
  const unit = new RegExp(UNIT_AFTER);
  for (const m of s.matchAll(NUMBER)) {
    const written = m[1] ?? "";
    const start = m.index ?? 0;
    if (!THRESHOLD_PATTERN.test(written) || ambiguousValue(language, written)) continue;
    const before = s.slice(Math.max(0, start - LOOK_BACK), start).replace(/’/g, "'");
    if (MISREAD_BEFORE.test(before) || BOUND_BEFORE.test(before)) continue;
    unit.lastIndex = start + written.length;
    const u = unit.exec(s);
    if (u)
      out.push({
        key: `${canonicalNumber(written)} ${foldUnit(u[1] ?? "")}`,
        start,
        end: unit.lastIndex,
      });
  }
  return out;
}

/** Every place `text` writes `value` followed by `unit`, as valuesIn reads it. */
export const valueWritten = (
  text: string,
  language: "french" | "english",
  value: string,
  unit: string,
): [number, number][] =>
  valuesIn(text, language)
    .filter((v) => v.key === `${canonicalNumber(value)} ${foldUnit(unit)}`)
    .map((v) => [v.start, v.end]);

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

/** A value written on more datasheets or schedules than this ("0 Pa", "100 Pa") tells none apart. */
export const MAX_LISTINGS = 3;
/** The most evidence a suggestion shows, and a rejection records; more comes back as new evidence. */
export const MAX_EVIDENCE = 50;

export function suggestLinks(input: SuggestInput) {
  const { focus } = input;
  const entry = new Map(input.entries.map((e) => [e.id, e]));
  const documentOf = new Map(input.documents.map((d) => [d.id, d]));
  const found = new Map<string, Map<string, Evidence>>();
  const add = (fromId: string, toId: string, e: Evidence) => {
    if (fromId === toId || !entry.has(fromId) || !entry.has(toId)) return;
    if (focus !== undefined && fromId !== focus && toId !== focus) return;
    const pair = `${fromId}\u0000${toId}`;
    const held = found.get(pair) ?? new Map<string, Evidence>();
    if (!held.has(e.key)) held.set(e.key, e);
    found.set(pair, held);
  };

  // References: each current document against the other entries' codes and titles. A citation
  // inside a longer one ("Plan niveau 1" in "Plan niveau 1 bis"), or inside the document's own
  // code or title, is not one of its own. With a focus, a document of another entry is searched
  // only for the focus and for what could hold or hide it.
  const cited = input.entries.map((e) => ({ id: e.id, citations: citations(e) }));
  const focusCited = new Set(
    (focus === undefined ? [] : (cited.find((c) => c.id === focus)?.citations ?? [])).map(
      (c) => c.folded,
    ),
  );
  const nearFocus =
    focus === undefined
      ? cited
      : cited.filter(
          (c) =>
            c.id === focus ||
            c.citations.some((x) => [...focusCited].some((o) => x.folded.includes(o))),
        );
  for (const d of input.documents) {
    const searched =
      focus === undefined || d.entryId === focus
        ? cited
        : [...nearFocus, ...cited.filter((c) => c.id === d.entryId)];
    for (const f of d.fragments) {
      const text = plain(f.text);
      const spans: { id: string; label: string; start: number; end: number }[] = [];
      for (const c of searched)
        for (const x of c.citations)
          for (const m of text.matchAll(x.regex))
            spans.push({ id: c.id, label: x.label, start: m.index, end: m.index + m[0].length });
      const kept = new Set<string>();
      for (const s of spans) {
        const held = `${s.id}\u0000${s.label}`;
        if (s.id === d.entryId || kept.has(held)) continue;
        const inside = spans.some(
          (o) =>
            o !== s &&
            o.start <= s.start &&
            o.end >= s.end &&
            (o.id === d.entryId || o.end - o.start > s.end - s.start),
        );
        if (inside) continue;
        kept.add(held);
        add(d.entryId, s.id, {
          source: "reference",
          key: `reference:${s.label}`,
          label: s.label,
          found: {
            documentId: d.id,
            fragmentId: f.id,
            page: f.page,
            excerpt: around(f.text, s.start, s.end),
          },
          basis: null,
        });
      }
    }
  }

  // Values: validated note items against datasheets and schedules, each read once.
  type Hit = {
    document: SuggestDocument;
    fragment: SuggestDocument["fragments"][number];
    start: number;
    end: number;
  };
  const written = new Map<string, Map<string, Hit>>();
  for (const d of input.documents) {
    const kind = entry.get(d.entryId)?.kind;
    if (kind !== "datasheet" && kind !== "other") continue;
    for (const f of d.fragments)
      for (const v of valuesIn(f.text, d.language)) {
        const byDocument = written.get(v.key) ?? new Map<string, Hit>();
        if (!byDocument.has(d.id)) byDocument.set(d.id, { document: d, fragment: f, ...v });
        written.set(v.key, byDocument);
      }
  }
  for (const item of input.items) {
    const note = documentOf.get(item.documentId);
    if (!note || !item.unit || !(foldUnit(item.unit) in UNIT_KINDS)) continue;
    const value = `${canonicalNumber(item.value)} ${foldUnit(item.unit)}`;
    const byDocument = written.get(value);
    if (!byDocument || byDocument.size > MAX_LISTINGS) continue;
    for (const { document: d, fragment: f, start, end } of byDocument.values())
      add(note.entryId, d.entryId, {
        source: "value",
        key: `value:${value}`,
        label: f.text.slice(start, end),
        found: {
          documentId: d.id,
          fragmentId: f.id,
          page: f.page,
          excerpt: around(f.text, start, end),
        },
        basis: {
          documentId: note.id,
          fragmentId: item.fragmentId,
          page: null,
          excerpt: item.passage,
        },
      });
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
    const evidence = [...held.values()].filter((e) => !rejected.has(e.key)).slice(0, MAX_EVIDENCE);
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
