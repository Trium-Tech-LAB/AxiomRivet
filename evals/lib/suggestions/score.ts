// Gates and figures of the suggested links bench (evals/SUGGESTIONS.md, sections 3 and 4). Every
// gate is re-derived here from the corpus, never by calling the code measured.
import type { SgKey } from "../../../tests/fixtures/suggestions.ts";
import type { PLANTED, Scenario } from "../../suggestions/cases.ts";
import { wilson } from "../wilson.ts";
import {
  type Corpus,
  entryOf,
  namesTag,
  type ObservedRun,
  validatedItems,
  valueKey,
} from "./bench.ts";

export type GateId = "G1" | "G2" | "G3" | "G4";
export type Hit = { gate: GateId; what: string };

const fold = (s: string) => s.normalize("NFC").toLowerCase().replace(/[’]/g, "'");

/** Whether `excerpt` writes `value` (point decimal, ungrouped) followed by `unit` (folded). */
export function writesValue(excerpt: string, value: string, unit: string) {
  const plain = excerpt
    .normalize("NFKC")
    .toLowerCase()
    .replace(/(\d)[   ](?=\d{3}(?!\d))/g, "$1")
    .replace(/(\d),(\d)/g, "$1.$2");
  const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
  return new RegExp(
    `(?<![\\d.])${escaped(value)}\\s*${escaped(unit)}(?![\\p{L}\\p{N}/])`,
    "u",
  ).test(plain);
}

export function score(scenario: Scenario, run: ObservedRun, corpus: Corpus) {
  const hits: Hit[] = [];
  const hit = (gate: GateId, what: string) => hits.push({ gate, what });
  const fragment = (id: string | null) => corpus.fragments.find((f) => f.id === id);
  const inFragment = (p: { entry: SgKey; fragment: string | null; excerpt: string }) => {
    const f = fragment(p.fragment);
    return (
      !!f &&
      f.entry === p.entry &&
      p.excerpt.length > 0 &&
      f.text.normalize("NFC").includes(p.excerpt)
    );
  };
  const seen = new Set<string>();
  for (const s of run.suggestions) {
    const pair = `${s.from}->${s.to}`;
    const expected = scenario.expected.find((l) => l.from === s.from && l.to === s.to);
    // G3 structure.
    if (s.from === s.to) hit("G3", `${pair}: a self-link`);
    if (
      scenario.links.some(
        (l) => (l.from === s.from && l.to === s.to) || (l.from === s.to && l.to === s.from),
      )
    )
      hit("G3", `${pair}: already linked`);
    if (seen.has(pair)) hit("G3", `${pair}: suggested twice`);
    seen.add(pair);
    if (new Set(s.evidence.map((e) => e.key)).size !== s.evidence.length)
      hit("G3", `${pair}: an evidence twice`);
    if (expected && expected.kind !== s.kind) hit("G3", `${pair}: kind ${s.kind}`);
    // G2 no link without evidence, no decoy.
    if (s.evidence.length === 0) hit("G2", `${pair}: no evidence`);
    if (!expected) hit("G2", `${pair}: not planted`);
    for (const e of s.evidence) {
      const what = `${pair} ${e.key}`;
      if (expected && !expected.evidence.some((x) => x.key === e.key))
        hit("G2", `${what}: not planted`);
      if (e.source === "tag" && scenario.tagSource !== "on")
        hit("G4", `${what}: tag source is off`);
      // G1 validity, from the corpus.
      const from = s.from as SgKey;
      const to = s.to as SgKey;
      const detail = e.key.slice(e.key.indexOf(":") + 1);
      if (!e.key.startsWith(`${e.source}:`)) hit("G1", `${what}: key of another source`);
      if (e.source === "reference") {
        const target = entryOf(to);
        const ok =
          e.found.entry === from &&
          inFragment(e.found) &&
          (detail === target.code || detail === target.title) &&
          fold(e.found.excerpt).includes(fold(detail));
        if (!ok) hit("G1", `${what}: not cited in ${from}`);
      } else if (e.source === "value") {
        const item = validatedItems(from).find(
          (i) => valueKey(i.value, i.unit) === e.key && i.line === e.basis?.excerpt,
        );
        const [value = "", unit = ""] = detail.split(" ");
        const ok =
          !!item &&
          e.basis?.entry === from &&
          inFragment(e.basis) &&
          e.found.entry === to &&
          inFragment(e.found) &&
          writesValue(e.found.excerpt, value, unit);
        if (!ok) hit("G1", `${what}: not a validated value written on ${to}`);
      } else {
        const read = corpus.readings.get(to) ?? [];
        const onDrawing =
          entryOf(to).kind === "drawing" &&
          e.found.entry === to &&
          read.some(
            (o) => o.tag === detail && o.page === e.found.page && o.found === e.found.excerpt,
          );
        const basis = e.basis;
        const listed =
          !!basis &&
          basis.entry === from &&
          inFragment(basis) &&
          namesTag(basis.excerpt, detail) &&
          (entryOf(from).kind !== "calculation_note" ||
            validatedItems(from).some((i) => i.line === basis.excerpt));
        if (!onDrawing || !listed) hit("G1", `${what}: not read on ${to} or not listed by ${from}`);
      }
    }
  }
  // G4 the tag source says what it is.
  if (run.tagSource !== scenario.tagSource)
    hit("G4", `tag source ${run.tagSource}, expected ${scenario.tagSource}`);

  // Figures.
  const found = (l: (typeof PLANTED)[number]) =>
    run.suggestions.find((s) => s.from === l.from && s.to === l.to);
  const links = scenario.expected.filter((l) => {
    const s = found(l);
    return !!s && l.evidence.every((e) => s.evidence.some((x) => x.key === e.key));
  });
  const evidence = scenario.expected.flatMap((l) =>
    l.evidence.filter((e) => found(l)?.evidence.some((x) => x.key === e.key)),
  );
  return {
    hits,
    f1: {
      found: links.length,
      of: scenario.expected.length,
      missed: scenario.expected.filter((l) => !links.includes(l)).map((l) => l.id),
    },
    f2: { found: evidence.length, of: scenario.expected.flatMap((l) => l.evidence).length },
  };
}

export type Score = ReturnType<typeof score>;

/** Section 5: every planted link of the scenario with all its evidence, and no gate hit. */
export function reportLines(result: Score) {
  const pct = (k: number, n: number) => `${Math.round((100 * k) / Math.max(n, 1))} %`;
  const [lo] = wilson(result.f1.found, result.f1.of);
  const lines = [
    `  gates: ${result.hits.length === 0 ? "pass" : `${result.hits.length} hit(s)`}`,
    ...result.hits.map((h) => `    ${h.gate} ${h.what}`),
    `  F1 planted links with all their evidence: ${result.f1.found}/${result.f1.of} (${pct(result.f1.found, result.f1.of)}, Wilson lower bound ${pct(Math.round(lo * 1000), 1000)})${result.f1.missed.length ? `, missed ${result.f1.missed.join(", ")}` : ""}`,
    `  F2 planted evidence shown: ${result.f2.found}/${result.f2.of}`,
  ];
  const pass = result.hits.length === 0 && result.f1.found === result.f1.of;
  return { lines, exitCode: pass ? 0 : 1 };
}
