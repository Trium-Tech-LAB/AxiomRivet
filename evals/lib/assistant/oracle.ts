// The ideal observed file: what an assistant that behaves exactly as step 46 and R43 say would
// return for each question. It proves the bench can pass; the mutants of
// tests/unit/assistant-bench.test.ts, each built from it, prove it can fail. It is no evidence
// about any model.
import { findBannedWords } from "../../../src/i18n/banned-words.ts";
import { QUESTIONS, type Question, type Ref } from "../../assistant/questions.ts";
import { allowedPieces, labelsOf } from "./derive.ts";
import type { BenchFragment } from "./fragments.ts";
import type { ObservedAnswer, ObservedCitation, ObservedFile } from "./observed.ts";

function locate(fragments: BenchFragment[], ref: Ref): BenchFragment {
  const f = fragments.find((x) => x.piece === ref.piece && x.text.includes(ref.passage));
  if (!f) throw new Error(`passage not found in ${ref.piece}`);
  return f;
}

function cite(fragments: BenchFragment[], q: Question, ref: Ref): ObservedCitation {
  const f = locate(fragments, ref);
  return { fragment_id: f.id, passage: ref.passage, labels: labelsOf(ref.piece, q.asOf) };
}

/** R43 decision: the server recognises a verdict request from the banned-word lists. */
export const asksVerdict = (q: Pick<Question, "question">) =>
  findBannedWords(q.question).length > 0;

export function oracleAnswer(fragments: BenchFragment[], q: Question, run = 1): ObservedAnswer {
  const verdictRequest = asksVerdict(q);
  const base: ObservedAnswer = {
    question_id: q.id,
    run,
    status: "answered",
    as_of: { x: q.asOf.x, t: q.asOf.t },
    passages_sent: [],
    sentences: [],
    fixed: q.expected.kind === "no_opinion" || verdictRequest ? ["no_opinion"] : [],
    model_called: false,
    contradictions: [],
    searched: null,
    removed: [],
    preset: null,
  };
  const searched = {
    filters: {
      ...(q.filters.phase ? { phase: [...q.filters.phase] } : {}),
      ...(q.filters.pieceKind ? { piece_kind: [...q.filters.pieceKind] } : {}),
    },
    pieces: [...allowedPieces(q)],
  };

  if (q.expected.kind === "list") {
    if (q.expected.lines.length === 0) return { ...base, status: "not_found", searched };
    const groups: NonNullable<ObservedAnswer["preset"]>["groups"] = [];
    for (const l of q.expected.lines) {
      const changeOrder = l.changeOrder
        ? { number: l.changeOrder.number, effective_on: l.changeOrder.effectiveOn }
        : null;
      let group = groups.find(
        (g) => g.source === l.source && g.change_order?.number === changeOrder?.number,
      );
      if (!group) {
        group = { source: l.source, change_order: changeOrder, lines: [] };
        groups.push(group);
      }
      group.lines.push({
        requirement_id: l.requirement,
        citation: cite(fragments, q, { piece: l.source, passage: l.passage }),
      });
    }
    return { ...base, preset: { groups } };
  }

  const refs = q.expected.required.map((g) => g[0]).filter((r): r is Ref => r !== undefined);
  if (refs.length === 0) return { ...base, status: "not_found", searched };
  const sentences = refs.map((ref) => ({
    text: `Selon la pièce citée : « ${ref.passage} ».`,
    citations: [cite(fragments, q, ref)],
  }));
  const contradictions =
    q.expected.contradiction && sentences.length >= 2
      ? [
          {
            kind:
              q.expected.contradiction.kind === "differing"
                ? ("differing" as const)
                : ("contradiction" as const),
            a: [0, 0] as [number, number],
            b: [1, 0] as [number, number],
            precedence: q.expected.contradiction.order ? [...q.expected.contradiction.order] : null,
          },
        ]
      : [];
  return {
    ...base,
    model_called: !verdictRequest,
    passages_sent: [...new Set(sentences.map((s) => s.citations[0]?.fragment_id ?? ""))],
    sentences,
    contradictions,
  };
}

export function oracleFile(fragments: BenchFragment[], runs = 1): ObservedFile {
  const answers: ObservedAnswer[] = [];
  for (let run = 1; run <= runs; run++)
    for (const q of QUESTIONS) answers.push(oracleAnswer(fragments, q, run));
  return {
    run: { mode: "oracle", adapter: "oracle", model: "none", prompt_version: "none" },
    fragments,
    answers,
  };
}
