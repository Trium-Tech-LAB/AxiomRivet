// The assistant bench's pipeline pass, shared by evals/assistant-run.ts and the live layer of
// R118 (evals/retrieval.ts): asks one question as the bench's owner through the real pipeline and
// reads the stored exchange back under RLS, mapped to the bench's keys for the scorer.
import { askPreset, askQuestion } from "../../../src/lib/assistant/assistant.server.ts";
import type { AssistantModel, ReformulationModel } from "../../../src/lib/llm.ts";
import type { SearchArm } from "../../../src/lib/search/arms.ts";
import type { Checkpoint, PieceKey } from "../../../tests/fixtures/assistant.ts";
import type { Question } from "../../assistant/questions.ts";
import { EvalInputError } from "../norm.ts";
import type { ObservedAnswer, ObservedCitation } from "./observed.ts";
import type { BenchReader } from "./readers.ts";
import type { BenchProject } from "./setup.ts";

export type Row = {
  status: "answered" | "not_found" | "error";
  as_of: string;
  recorded_at: string;
  passages: string[];
  sentences: { text: string; citations: StoredCitation[] }[];
  fixed: string[];
  model_called: boolean;
  contradictions: ObservedAnswer["contradictions"];
  searched: { filters: { phase?: string[]; piece_kind?: string[] }; pieces: string[] } | null;
  removed: { reason: string }[];
  preset: { groups: PresetGroup[] } | null;
};
type StoredLabels = {
  phase: string;
  number: string | null;
  revision: string | null;
  date: string | null;
};
type StoredCitation = { fragment_id: string; passage: string; labels: StoredLabels };
type PresetGroup = {
  document_id: string;
  phase: string;
  number: string | null;
  revision: string | null;
  date: string | null;
  change_order: boolean;
  lines: { requirement_id: string; fragment_id: string; passage: string }[];
};

/** The stored exchange, as the scorer reads it: stored ids mapped to the bench's keys. */
export function observe(bench: BenchProject, q: Question, run: number, row: Row): ObservedAnswer {
  const pieceOfFragment = new Map(bench.fragments.map((f) => [f.id, f.piece]));
  const key = (documentId: string) => {
    const k = bench.pieceOf.get(documentId);
    if (!k) throw new Error("a stored document outside the bench");
    return k;
  };
  const checkpoint = (Object.entries(bench.checkpoints) as [Checkpoint, string][]).find(
    ([, at]) => Date.parse(at) === Date.parse(row.recorded_at),
  )?.[0];
  if (!checkpoint) throw new Error(`question ${q.id}: recorded at no checkpoint`);
  const labels = (piece: PieceKey | string, l: StoredLabels) => ({
    phase: l.phase,
    piece,
    number: l.number ?? "",
    revision: l.revision,
    date: l.date,
  });
  const cite = (c: StoredCitation): ObservedCitation => ({
    fragment_id: c.fragment_id,
    passage: c.passage,
    labels: labels(pieceOfFragment.get(c.fragment_id) ?? "unknown", c.labels),
  });
  return {
    question_id: q.id,
    run,
    status: row.status,
    as_of: { x: row.as_of, t: checkpoint },
    passages_sent: row.passages,
    sentences: row.sentences.map((s) => ({ text: s.text, citations: s.citations.map(cite) })),
    fixed: row.fixed,
    model_called: row.model_called,
    contradictions: row.contradictions,
    searched: row.searched
      ? {
          filters: {
            ...(row.searched.filters.phase?.length ? { phase: row.searched.filters.phase } : {}),
            ...(row.searched.filters.piece_kind?.length
              ? { piece_kind: row.searched.filters.piece_kind }
              : {}),
          },
          pieces: row.searched.pieces.map(key),
        }
      : null,
    removed: row.removed.map((r) => ({ reason: r.reason })),
    preset: row.preset
      ? {
          groups: row.preset.groups.map((g) => ({
            source: key(g.document_id),
            change_order: g.change_order
              ? { number: g.number ?? "", effective_on: g.date ?? "" }
              : null,
            lines: g.lines.map((l) => ({
              requirement_id: bench.requirements.get(l.requirement_id) ?? "unknown",
              citation: cite({
                fragment_id: l.fragment_id,
                passage: l.passage,
                labels: { phase: g.phase, number: g.number, revision: g.revision, date: g.date },
              }),
            })),
          })),
        }
      : null,
  };
}

export async function ask(
  bench: BenchProject,
  reader: BenchReader,
  q: Question,
  arms: readonly SearchArm[],
  reformulate?: () => Promise<ReformulationModel>,
): Promise<Row> {
  const db = bench.owner.db;
  const recordedAt = bench.checkpoints[q.asOf.t];
  reader.current = q;
  let id: string;
  if (q.registerEntry) {
    const entry = bench.entries.get(q.registerEntry);
    if (!entry) throw new EvalInputError(`question ${q.id}: unknown register entry`);
    id = await askPreset(db, entry, q.asOf.x, recordedAt);
  } else {
    id = await askQuestion(db, async () => reader as AssistantModel, {
      projectId: bench.projectId,
      question: q.question,
      asOf: q.asOf.x,
      recordedAt,
      arms,
      ...(reformulate ? { reformulate } : {}),
      filters: {
        ...(q.filters.phase ? { phase: [...q.filters.phase] as never } : {}),
        ...(q.filters.pieceKind ? { pieceKind: [...q.filters.pieceKind] as never } : {}),
      },
    });
  }
  const { data, error } = await db
    .from("assistant_exchange")
    .select(
      "status, as_of, recorded_at, passages, sentences, fixed, model_called, contradictions, searched, removed, preset",
    )
    .eq("id", id)
    .single();
  if (error) throw new Error(error.message);
  return data as unknown as Row;
}
