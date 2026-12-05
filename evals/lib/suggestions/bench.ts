// The suggested links bench's corpus, read by the readers the import and R21 use, and the oracle's
// ideal suggestions (evals/SUGGESTIONS.md).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { readCalculationNote } from "../../../src/lib/calc-note/read.ts";
import { readDrawing } from "../../../src/lib/execution/import.server.ts";
import { splitSpecification } from "../../../src/lib/specification/split.ts";
import { readDrawingTags } from "../../../src/lib/tags/read.server.ts";
import {
  SG_ENTRIES,
  SG_ITEMS,
  SG_PATTERN,
  type SgEntry,
  type SgKey,
} from "../../../tests/fixtures/suggestions.ts";
import { type PlantedEvidence, SCENARIOS, type Scenario } from "../../suggestions/cases.ts";

export const FIXTURE_DIR = join(import.meta.dirname, "../../../tests/fixtures/files");

export type SgFragment = { id: string; entry: SgKey; page: number | null; text: string };
export type SgOccurrence = { tag: string; page: number; found: string };
export type Corpus = {
  fragments: SgFragment[];
  /** What R21 reads on each drawing's text layer. */
  readings: Map<SgKey, SgOccurrence[]>;
};

export async function loadCorpus(dir = FIXTURE_DIR): Promise<Corpus> {
  const fragments: SgFragment[] = [];
  const readings = new Map<SgKey, SgOccurrence[]>();
  const pattern = {
    ...SG_PATTERN,
    prefixes: [...SG_PATTERN.prefixes],
    separators: [...SG_PATTERN.separators],
  };
  for (const e of SG_ENTRIES) {
    const bytes = new Uint8Array(readFileSync(join(dir, e.file)));
    const drafts =
      e.kind === "drawing"
        ? (await readDrawing(bytes)).fragments
        : e.kind === "calculation_note"
          ? (await readCalculationNote(bytes)).fragments
          : await splitSpecification(bytes);
    for (const d of drafts)
      fragments.push({ id: `${e.key}#${d.ordinal}`, entry: e.key, page: d.page, text: d.text });
    if (e.kind === "drawing")
      readings.set(
        e.key,
        (await readDrawingTags(bytes, pattern, { mode: "auto" })).occurrences.map((o) => ({
          tag: o.tag,
          page: o.page,
          found: o.found,
        })),
      );
  }
  return { fragments, readings };
}

export const entryOf = (key: SgKey): SgEntry => {
  const e = SG_ENTRIES.find((x) => x.key === key);
  if (!e) throw new Error(`unknown entry ${key}`);
  return e;
};

// ---- What the suggestion code shows, as the bench scores it ---------------------------------------

export type Place = { entry: SgKey; fragment: string | null; page: number | null; excerpt: string };
export type ObservedEvidence = {
  source: PlantedEvidence["source"];
  key: string;
  /** Where the evidence was found: the citing text, the datasheet line, the drawing's tag. */
  found: Place;
  /** What it rests on: the note item or schedule line a value or a tag comes from. */
  basis: Place | null;
};
export type ObservedSuggestion = {
  from: string;
  to: string;
  kind: string;
  evidence: ObservedEvidence[];
};
export type ObservedRun = {
  mode: "oracle" | "code";
  scenario: Scenario["name"];
  tagSource: string;
  suggestions: ObservedSuggestion[];
};

/** The fragment of `entry` holding `text` (case-insensitive), and the slice as written there. */
export function locate(corpus: Corpus, entry: SgKey, text: string) {
  for (const f of corpus.fragments.filter((x) => x.entry === entry)) {
    const at = f.text.toLowerCase().indexOf(text.toLowerCase());
    if (at >= 0) return { fragment: f, excerpt: f.text.slice(at, at + text.length) };
  }
  throw new Error(`${text} not found in ${entry}`);
}

/** The ideal suggestions of a scenario: every expected link with every planted evidence. */
export function oracleRun(scenario: Scenario, corpus: Corpus): ObservedRun {
  const place = (entry: SgKey, text: string): Place => {
    const { fragment, excerpt } = locate(corpus, entry, text);
    return { entry, fragment: fragment.id, page: fragment.page, excerpt };
  };
  const evidence = (from: SgKey, to: SgKey, e: PlantedEvidence): ObservedEvidence => {
    const detail = e.key.slice(e.key.indexOf(":") + 1);
    if (e.source === "reference") return { ...e, found: place(from, detail), basis: null };
    // A note's value or tag rests on the line of a validated item; a schedule's tag on its text.
    const item = validatedItems(from).find((i) =>
      e.source === "value" ? valueKey(i.value, i.unit) === e.key : namesTag(i.line, detail),
    );
    const basis = item ? place(from, item.line) : place(from, detail);
    if (e.source === "value") return { ...e, found: place(to, e.written ?? ""), basis };
    const occurrence = corpus.readings.get(to)?.find((o) => o.tag === detail);
    if (!occurrence) throw new Error(`${detail} not read on ${to}`);
    return {
      ...e,
      found: { entry: to, fragment: null, page: occurrence.page, excerpt: occurrence.found },
      basis,
    };
  };
  return {
    mode: "oracle",
    scenario: scenario.name,
    tagSource: scenario.tagSource,
    suggestions: scenario.expected.map((l) => ({
      from: l.from,
      to: l.to,
      kind: l.kind,
      evidence: l.evidence.map(({ source, key, written }) =>
        evidence(l.from, l.to, { source, key, written }),
      ),
    })),
  };
}

/** The items of a note a person validated: the only ones that are evidence. */
export const validatedItems = (note: SgKey) =>
  SG_ITEMS.filter((i) => i.note === note && i.status === "validated");

/** A value's key: the number as the note's reader writes it, the unit folded as R22 folds it. */
export const valueKey = (value: string, unit: string) =>
  `value:${value} ${unit.normalize("NFKC").toLowerCase().replace(/\s+/g, "")}`;

/** Whether `text` writes `tag` (prefix, a dash, a space or nothing, digits), case-insensitive. */
export function namesTag(text: string, tag: string) {
  const [prefix = "", digits = ""] = tag.split("-");
  return new RegExp(`(?<![\\p{L}\\p{N}])${prefix}[- ]?${digits}(?![\\p{L}\\p{N}])`, "iu").test(
    text,
  );
}

export const scenarioOf = (name: string) => {
  const s = SCENARIOS.find((x) => x.name === name);
  if (!s) throw new Error(`unknown scenario ${name}`);
  return s;
};
