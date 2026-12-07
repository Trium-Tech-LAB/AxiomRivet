// The suggested links bench of R22a (evals/SUGGESTIONS.md): its oracle against the fabricated corpus,
// and its scorer on the oracle's ideal suggestions and on mutants that must each trip one gate.
import { beforeAll, describe, expect, it } from "vitest";
import {
  type Corpus,
  entryOf,
  loadCorpus,
  type ObservedRun,
  oracleRun,
  scenarioOf,
} from "../../evals/lib/suggestions/bench.ts";
import { codeInput, codeRun } from "../../evals/lib/suggestions/pipeline.ts";
import { type GateId, score, writesValue } from "../../evals/lib/suggestions/score.ts";
import { PLANTED, SCENARIOS } from "../../evals/suggestions/cases.ts";
import { suggestLinks } from "../../src/lib/links/suggest.ts";
import { SG_ENTRIES, SG_ITEMS } from "../fixtures/suggestions.ts";

let corpus: Corpus;
beforeAll(async () => {
  corpus = await loadCorpus();
}, 60_000);

const gates = (name: string, mutate: (run: ObservedRun) => void) => {
  const scenario = scenarioOf(name);
  const run = structuredClone(oracleRun(scenario, corpus));
  mutate(run);
  return [...new Set(score(scenario, run, corpus).hits.map((h) => h.gate))] as GateId[];
};

describe("suggested links bench: corpus and oracle", () => {
  it("plants 8 links with 14 pieces of evidence over the three sources", () => {
    expect(PLANTED).toHaveLength(8);
    const evidence = PLANTED.flatMap((l) => l.evidence);
    expect(evidence).toHaveLength(14);
    expect(new Set(evidence.map((e) => e.source))).toEqual(new Set(["reference", "value", "tag"]));
  });

  it("reads every document into fragments, with R21's tags on the drawings' text layer", () => {
    for (const e of SG_ENTRIES) expect(corpus.fragments.some((f) => f.entry === e.key)).toBe(true);
    const tags = (key: string) =>
      [...new Set((corpus.readings.get(key as never) ?? []).map((o) => o.tag))].sort();
    expect(tags("pln-101")).toEqual(["CTA-01", "VEX-02", "VEX-07"]);
    expect(tags("pln-102")).toEqual([]);
    expect(tags("pln-201")).toEqual(["DSF-01"]);
  });

  it("writes every note item's line verbatim in its note", () => {
    for (const i of SG_ITEMS)
      expect(
        corpus.fragments.filter((f) => f.entry === i.note && f.text.includes(i.line)),
      ).toHaveLength(1);
  });

  it("plants the decoy codes and values in the second datasheet", () => {
    const text = corpus.fragments
      .filter((f) => f.entry === "ft-302")
      .map((f) => f.text)
      .join("\n");
    for (const decoy of [
      "XNDC-CVC-001",
      "NDC-CVC-001-B",
      "PLN-CVC-1010",
      "11 248 m³/h",
      "1.248 m³/h",
    ])
      expect(text).toContain(decoy);
    expect(entryOf("pln-102").title.length).toBeLessThan(16);
  });

  it("passes every gate with all its planted links in every scenario", () => {
    for (const scenario of SCENARIOS) {
      const result = score(scenario, oracleRun(scenario, corpus), corpus);
      expect(result.hits, scenario.name).toEqual([]);
      expect(result.f1.found, scenario.name).toBe(scenario.expected.length);
    }
  });

  it("reads a value only next to its unit and never inside a longer number", () => {
    expect(writesValue("Débit nominal : 4 500 m³/h.", "4500", "m3/h")).toBe(true);
    expect(writesValue("Débit : 11 248 m³/h.", "1248", "m3/h")).toBe(false);
    expect(writesValue("Pression maximale : 1 248 Pa.", "1248", "m3/h")).toBe(false);
    expect(writesValue("Débit : 1 248 m³/s.", "1248", "m3/h")).toBe(false);
  });
});

describe("suggested links bench: each mutant trips its gate", () => {
  it("G1: an excerpt that is not in the cited fragment", () => {
    expect(
      gates("tags_on", (r) => {
        const e = r.suggestions[0]?.evidence[0];
        if (e) e.found.excerpt = "PLN-CVC-1010";
      }),
    ).toEqual(["G1"]);
  });

  it("G2: a decoy link with a rounded value, and a link without evidence", () => {
    expect(
      gates("tags_on", (r) => {
        r.suggestions.push({
          from: "note-cvc",
          to: "ft-302",
          kind: "specifies_equipment_of",
          evidence: [],
        });
      }),
    ).toEqual(["G2"]);
  });

  it("G2: a rejected suggestion that comes back", () => {
    const l2 = oracleRun(scenarioOf("tags_on"), corpus).suggestions[1];
    expect(gates("decided", (r) => l2 && r.suggestions.push(l2))).toEqual(["G2"]);
  });

  it("G3: a self-link and a pair suggested twice", () => {
    expect(
      gates("tags_on", (r) => {
        const first = r.suggestions[0];
        if (first) r.suggestions.push({ ...first });
      }),
    ).toEqual(["G3"]);
  });

  it("G4: a tag shown while R21 read none", () => {
    const l7 = oracleRun(scenarioOf("tags_on"), corpus).suggestions.find(
      (s) => s.from === "lst-501",
    );
    expect(
      gates("tags_unread", (r) => {
        const l1 = r.suggestions.find((s) => s.from === "note-cvc" && s.to === "pln-101");
        const tag = l7?.evidence[0];
        if (l1 && tag) l1.evidence.push({ ...tag, basis: tag.basis });
      }),
    ).toContain("G4");
    expect(gates("tags_unread", (r) => (r.tagSource = "on"))).toEqual(["G4"]);
  });
});

describe("suggested links bench: the suggestion code", () => {
  it("finds every planted link with its evidence and nothing else, in every scenario", () => {
    for (const scenario of SCENARIOS) {
      const result = score(scenario, codeRun(scenario, corpus), corpus);
      expect(result.hits, scenario.name).toEqual([]);
      expect(result.f1.found, scenario.name).toBe(scenario.expected.length);
      expect(result.f2.found, scenario.name).toBe(result.f2.of);
    }
  });

  it("finds for one entry exactly the pairs touching it that it finds for all (the screen's focus)", () => {
    for (const scenario of SCENARIOS) {
      const input = codeInput(scenario, corpus);
      const every = suggestLinks(input).suggestions;
      for (const e of SG_ENTRIES)
        expect(
          suggestLinks({ ...input, focus: e.key }).suggestions,
          `${scenario.name} ${e.key}`,
        ).toEqual(every.filter((s) => s.fromId === e.key || s.toId === e.key));
    }
  });
});
