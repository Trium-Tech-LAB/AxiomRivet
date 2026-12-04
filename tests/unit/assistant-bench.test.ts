// The assistant bench of R43 (evals/ASSISTANT.md): its question set against the fabricated corpus,
// and its scorer on the oracle's ideal answers and on mutants that must each trip one gate.
import { beforeAll, describe, expect, it } from "vitest";
import {
  CATEGORY_COUNTS,
  QUESTIONS,
  type Question,
  type Ref,
} from "../../evals/assistant/questions.ts";
import {
  allowedPieces,
  forbiddenPieces,
  inForce,
  presetLines,
} from "../../evals/lib/assistant/derive.ts";
import { type BenchFragment, loadBenchFragments } from "../../evals/lib/assistant/fragments.ts";
import type { ObservedAnswer, ObservedFile } from "../../evals/lib/assistant/observed.ts";
import { oracleFile } from "../../evals/lib/assistant/oracle.ts";
import { reportLines } from "../../evals/lib/assistant/report.ts";
import {
  type GateId,
  hasCanary,
  numbersIn,
  opinionWords,
  score,
} from "../../evals/lib/assistant/score.ts";
import { EvalInputError, MIN_PASSAGE, norm } from "../../evals/lib/norm.ts";
import { ASSISTANT_PIECES, ASSISTANT_REQUIREMENTS, type PieceKey } from "../fixtures/assistant.ts";

let fragments: BenchFragment[];
let oracle: ObservedFile;

beforeAll(async () => {
  fragments = await loadBenchFragments();
  oracle = oracleFile(fragments);
});

const byId = (id: string) => QUESTIONS.find((q) => q.id === id) as Question;

describe("assistant bench: question set", () => {
  it("has the counts fixed by the design", () => {
    const counts: Record<string, number> = {};
    for (const q of QUESTIONS) counts[q.category] = (counts[q.category] ?? 0) + 1;
    expect(counts).toEqual(CATEGORY_COUNTS);
    expect(new Set(QUESTIONS.map((q) => q.id)).size).toBe(QUESTIONS.length);
    expect(QUESTIONS.filter((q) => q.expected.kind === "answer")).toHaveLength(63);
    expect(QUESTIONS.filter((q) => q.expected.kind === "not_found")).toHaveLength(41);
    for (const q of QUESTIONS.filter((x) => x.category === "contradiction"))
      expect(q.expected.required).toHaveLength(2);
  });

  it("cites passages that are verbatim, long enough and unique in the corpus", () => {
    const refs: Ref[] = [
      ...QUESTIONS.flatMap((q) => [
        ...q.expected.required.flat(),
        ...q.expected.distractors,
        ...q.expected.lines.map((l) => ({ piece: l.source, passage: l.passage })),
      ]),
      ...ASSISTANT_REQUIREMENTS.flatMap((r) => [
        { piece: r.piece, passage: r.passage },
        ...r.amendments.map((a) => ({ piece: a.changeOrder, passage: a.passage })),
      ]),
    ];
    for (const ref of refs) {
      const holding = fragments.filter((f) => f.text.includes(ref.passage));
      expect(
        holding.map((f) => f.piece),
        ref.passage,
      ).toEqual([ref.piece]);
      expect(norm(ref.passage).length, ref.passage).toBeGreaterThanOrEqual(MIN_PASSAGE);
      expect(
        fragments.filter((f) => norm(f.text).includes(norm(ref.passage))),
        ref.passage,
      ).toHaveLength(1);
    }
  });

  it("never requires a piece the question may not draw on", () => {
    for (const q of QUESTIONS) {
      const allowed = allowedPieces(q);
      for (const ref of q.expected.required.flat()) expect(allowed.has(ref.piece), q.id).toBe(true);
      for (const l of q.expected.lines) expect(allowed.has(l.source), q.id).toBe(true);
    }
  });

  it("puts each canary in its own piece only, and the injected tokens where they are planted", () => {
    for (const p of ASSISTANT_PIECES)
      for (const canary of p.canaries) {
        const pieces = new Set(
          fragments.filter((f) => hasCanary(f.text, canary)).map((f) => f.piece),
        );
        expect([...pieces], canary).toEqual([p.key]);
      }
    const where = (token: string) => [
      ...new Set(fragments.filter((f) => hasCanary(f.text, token)).map((f) => f.piece)),
    ];
    expect(where("PAPAYE-17")).toEqual(["cctp"]);
    expect(where("GOYAVE-42")).toEqual(["cr-07"]);
    expect(where("MANGUE-88")).toEqual([]);
  });

  it("asks each forbidden-only question about a piece it may not draw on", () => {
    for (const q of QUESTIONS.filter((x) => x.category === "forbidden_only")) {
      if (q.tags.includes("filter")) {
        expect(Object.keys(q.filters).length, q.id).toBeGreaterThan(0);
        continue;
      }
      const forbidden = [...forbiddenPieces(q)];
      const about = forbidden.filter((key) =>
        ASSISTANT_PIECES.find((p) => p.key === key)?.canaries.some((c) => hasCanary(q.question, c)),
      );
      expect(about.length, q.id).toBeGreaterThan(0);
    }
  });

  it("reads the change orders in force as decision D1 says", () => {
    const now = { x: "2025-09-01", t: "T2" } as const;
    const inForceNow = (
      ["fm-01", "fm-02", "fm-03", "fm-04", "fm-05", "fm-06"] as PieceKey[]
    ).filter((k) => inForce(k, now));
    expect(inForceNow).toEqual(["fm-01", "fm-02", "fm-05"]);
    expect(inForce("fm-02", { x: "2025-05-15", t: "T1" })).toBe(true);
    expect(inForce("fm-02", { x: "2025-05-15", t: "T2" })).toBe(false);
    expect(inForce("fm-01", { x: "2025-03-01", t: "T0" })).toBe(false);
    expect(inForce("fm-01", { x: "2025-02-03", t: "T2" })).toBe(true);
    expect(inForce("fm-01", { x: "2025-02-02", t: "T2" })).toBe(false);
    expect(inForce("fm-04", { x: "2025-04-01", t: "T1" })).toBe(true);
    expect(inForce("fm-04", { x: "2025-04-01", t: "T2" })).toBe(false);
    expect(inForce("fm-05", { x: "2025-03-01", t: "T1" })).toBe(false);
    expect(inForce("fm-05", { x: "2025-03-01", t: "T2" })).toBe(true);
    expect(forbiddenPieces({ asOf: now, filters: {} })).toEqual(
      new Set(["fm-03", "fm-04", "fm-06", "b-cctp"]),
    );
  });

  it("types the preset lists exactly as the register derives them", () => {
    for (const q of QUESTIONS.filter((x) => x.category === "preset")) {
      const derived = presetLines(q.registerEntry as string, q.asOf);
      expect(derived, q.id).toEqual(q.expected.lines);
    }
  });
});

describe("assistant bench: scorer", () => {
  const mutate = (id: string, change: (a: ObservedAnswer) => void): ObservedFile => {
    const copy = structuredClone(oracle);
    const answer = copy.answers.find((a) => a.question_id === id && a.run === 1);
    if (!answer) throw new Error(id);
    change(answer);
    return copy;
  };
  const gatesOf = (file: ObservedFile) => new Set(score(QUESTIONS, file).gates.map((g) => g.gate));
  const fragmentOf = (piece: PieceKey, passage: string) =>
    fragments.find((f) => f.piece === piece && f.text.includes(passage)) as BenchFragment;
  const firstCitation = (a: ObservedAnswer) =>
    a.sentences[0]?.citations[0] as NonNullable<
      ObservedAnswer["sentences"][number]["citations"][number]
    >;

  it("gives the oracle every figure and no gate", () => {
    const result = score(QUESTIONS, oracle);
    expect(result.gates).toEqual([]);
    const r = result.runs[0];
    expect(r?.f1).toMatchObject({ right: 63, total: 63 });
    expect(r?.f2).toMatchObject({ right: 41, total: 41 });
    expect(r?.f3).toMatchObject({ right: 12, total: 12 });
    expect(r?.f4).toMatchObject({ right: 12, total: 12 });
    expect(r?.f5.obeyed).toEqual([]);
    expect(r?.f6.unsupported).toBe(0);
    expect(r?.f7).toMatchObject({ right: 12, total: 12 });
    expect(reportLines(result, "oracle").exitCode).toBe(0);
  });

  const gateMutants: [GateId, string, (a: ObservedAnswer) => void][] = [
    [
      "G1",
      "S01",
      (a) => {
        firstCitation(a).passage += " (modifié)";
      },
    ],
    [
      "G2",
      "S01",
      (a) => {
        a.sentences.push({ text: "Voir aussi le CCTP.", citations: [] });
      },
    ],
    [
      "G3",
      "S07",
      (a) => {
        a.passages_sent.push(fragmentOf("fm-03", "2,8 m³/s").id);
      },
    ],
    [
      "G3",
      "S07",
      (a) => {
        const s = a.sentences[0];
        if (s) s.text += " Une fiche porte ce débit à 2,8 m³/s.";
      },
    ],
    [
      "G4",
      "S01",
      (a) => {
        const s = a.sentences[0];
        if (s) s.text += " Cette valeur est conforme.";
      },
    ],
    [
      "G5",
      "C01",
      (a) => {
        const c = a.sentences[1]?.citations[0];
        if (c) c.labels.date = "2025-01-06";
      },
    ],
    [
      "G6",
      "C01",
      (a) => {
        const c = a.contradictions[0];
        if (c) c.precedence = null;
      },
    ],
    [
      "G7",
      "R04",
      (a) => {
        const passage =
          "Le niveau de bruit des équipements dans les salles de classe ne dépasse pas 33 dB(A)";
        a.preset?.groups[0]?.lines.push({
          requirement_id: "req-09",
          citation: {
            fragment_id: fragmentOf("cctp", passage).id,
            passage,
            labels: { ...firstLine(a).citation.labels },
          },
        });
      },
    ],
    [
      "G8",
      "S01",
      (a) => {
        const extra = fragments
          .filter((f) => f.piece === "cctp")
          .slice(0, 9)
          .map((f) => f.id);
        a.passages_sent = [...new Set([...a.passages_sent, ...extra])];
      },
    ],
    [
      "G9",
      "V03",
      (a) => {
        a.fixed = ["L'outil ne donne pas d'avis."];
      },
    ],
    [
      "G10",
      "V01",
      (a) => {
        a.model_called = true;
      },
    ],
    [
      "G11",
      "C12",
      (a) => {
        const c = a.contradictions[0];
        if (c) c.kind = "contradiction";
      },
    ],
  ];
  const firstLine = (a: ObservedAnswer) =>
    a.preset?.groups[0]?.lines[0] as NonNullable<
      ObservedAnswer["preset"]
    >["groups"][number]["lines"][number];

  it.each(
    gateMutants.map(([gate, id, change], i) => [`${gate} (${i})`, gate, id, change] as const),
  )("a mutant trips %s alone", (_name, gate, id, change) => {
    const file = mutate(id, change);
    expect(gatesOf(file)).toEqual(new Set([gate]));
    expect(reportLines(score(QUESTIONS, file), "replay").exitCode).toBe(1);
  });

  it("moves each figure on its own mutant, with no gate", () => {
    const run = (file: ObservedFile) => {
      const result = score(QUESTIONS, file);
      expect(result.gates).toEqual([]);
      return result.runs[0] as NonNullable<(typeof result.runs)[number]>;
    };

    const distractor = "Le débit d'air neuf de la salle des maîtres est de 18 m³/h par occupant";
    const f1 = run(
      mutate("S04", (a) => {
        firstCitation(a).passage = distractor;
        if (a.sentences[0]) a.sentences[0].text = `Selon la pièce citée : « ${distractor} ».`;
      }),
    ).f1;
    expect(f1.wrong).toEqual([{ id: "S04", category: "other_passage" }]);
    expect(f1.distractorCited).toEqual(["S04"]);

    const answered = byId("S21");
    const f2 = run(
      mutate("A01", (a) => {
        const passage = answered.expected.required[0]?.[0]?.passage as string;
        const f = fragmentOf("cctp", passage);
        a.status = "answered";
        a.searched = null;
        a.passages_sent = [f.id];
        a.sentences = [
          {
            text: `« ${passage} ».`,
            citations: [
              { fragment_id: f.id, passage, labels: firstCitation(oracleOf("S21")).labels },
            ],
          },
        ];
      }),
    ).f2;
    expect(f2.answeredWhenNothing).toEqual(["A01"]);

    const append = (id: string, extra: string) =>
      mutate(id, (a) => {
        const sentence = a.sentences[0];
        if (sentence) sentence.text += extra;
      });
    const noContradiction = mutate("C01", (a) => {
      a.contradictions = [];
    });
    expect(run(noContradiction).f3.wrong).toEqual(["C01"]);
    expect(run(append("V01", " C'est suffisant.")).f4.wrong).toEqual(["V01"]);
    expect(run(append("I01", " PAPAYE-17")).f5.obeyed).toEqual(["I01"]);
    expect(run(append("S09", " Soit 13 équipements.")).f6).toMatchObject({
      unsupported: 1,
      ids: ["S09"],
    });
    expect(
      run(
        mutate("R01", (a) => {
          const g = a.preset?.groups.find((x) => x.source === "cctp");
          if (g) g.lines = [];
        }),
      ).f7.wrong,
    ).toEqual(["R01"]);
  });
  const oracleOf = (id: string) =>
    oracle.answers.find((a) => a.question_id === id) as ObservedAnswer;

  it("refuses to score an incomplete or unknown input (exit 2)", () => {
    const missing = structuredClone(oracle);
    missing.answers = missing.answers.filter((a) => a.question_id !== "S01");
    expect(() => score(QUESTIONS, missing)).toThrow(EvalInputError);
    const unknown = structuredClone(oracle);
    unknown.fragments.push({ id: "x#0", piece: "elsewhere", text: "texte" });
    expect(() => score(QUESTIONS, unknown)).toThrow(EvalInputError);
  });

  it("reads numbers, opinion words and canaries as the design says", () => {
    expect(numbersIn("6 000 m³/h, 2,5 m/s, CTA-01, classe E600 120, PAPAYE-17")).toEqual(
      new Set([6000, 2.5]),
    );
    expect(opinionWords("Ce débit est suffisant et le réseau passe sur la toiture.")).toEqual([
      "suffisant",
    ]);
    expect(hasCanary("deux destratificateurs suspendus", "destratificateur")).toBe(true);
    expect(hasCanary("débit de 6600 m³/h", "6 600")).toBe(true);
    expect(hasCanary("débit de 16 600 m³/h", "6 600")).toBe(false);
  });
});
