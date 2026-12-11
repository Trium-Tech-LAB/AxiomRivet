// Database pipeline: import the sources into a throwaway project of the local Supabase, replay
// the proposals through record_assessment, read everything back under RLS (no service role).

import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { assessProject } from "../../src/lib/assessment/assess.server.ts";
import { PROMPT_VERSION } from "../../src/lib/assessment/prompt.ts";
import type { CommentSource } from "../../src/lib/comments/import.server.ts";
import { importCommentFile } from "../../src/lib/comments/import.server.ts";
import { type AssessmentModel, NoProviderError, SimulatedModel } from "../../src/lib/llm.ts";
import { resolveModel } from "../../src/lib/model-settings/settings.server.ts";
import type { SearchArm } from "../../src/lib/search/arms.ts";
import { importSpecificationFile } from "../../src/lib/specification/import.server.ts";
import { newUser } from "../../tests/db/helpers.ts";
import { EvalInputError } from "./norm.ts";
import {
  type CitationRow,
  judgementKey,
  parseCitations,
  parseReference,
  type Reference,
  type SourceRow,
} from "./reference.ts";
import { matchComments, type Observed, type ObservedAnchor, type Score, score } from "./score.ts";

export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const FIXTURES = resolve(REPO_ROOT, "tests/fixtures");

export const REPLAY_MODEL = "replay";
export const REPLAY_PROMPT_VERSION = "replay";

const proposalsSchema = z.object({
  proposals: z.array(
    z.object({
      id: z.string().min(1),
      technical_merit: z.enum(["justified", "partially_justified", "unjustified", "undetermined"]),
      contract_status: z.enum(["in_scope", "potentially_out_of_scope", "disputed", "undetermined"]),
      proposed_reply: z.string(),
      undetermined_reason: z.string().nullable().default(null),
      citations: z.array(z.object({ file: z.string().min(1), passage: z.string().min(1) })),
    }),
  ),
});
export type Proposals = z.infer<typeof proposalsSchema>["proposals"];

export interface RunInput {
  referencePath: string;
  proposalsPath: string | null;
  judgementsPath: string;
  /** A model to assess with instead of the configured one (the scripted pipeline pass). */
  model?: (reference: Reference) => AssessmentModel;
  /** The search arms of the assessment; none when not given (evals/RETRIEVAL.md, section 2.1). */
  arms?: readonly SearchArm[];
  /** Runs once the sources are imported, before any assessment (R118: the frozen questions). */
  prepare?: (projectId: string) => Promise<void>;
}

export interface RunResult {
  reference: Reference;
  referenceName: string;
  digests: { label: string; sha256: string }[];
  adapter: { name: string; simulated: boolean; model: string; promptVersion: string };
  score: Score;
  judgements: Map<string, string>;
  /** Rows of the citations file as it should now be: current citations to judge, then the older rows. */
  citationRows: CitationRow[];
}

const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

function readInput(path: string, what: string): Uint8Array {
  if (!existsSync(path)) throw new EvalInputError(`${what} not found: ${path}`);
  return new Uint8Array(readFileSync(path));
}

type Page<T> = PromiseLike<{ data: T[] | null; error: { message: string } | null }>;

/** PostgREST caps a response at 1000 rows by default. */
export async function all<T>(query: (from: number, to: number) => Page<T>): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await query(from, from + 999);
    if (error) throw new Error(error.message);
    rows.push(...(data ?? []));
    if ((data ?? []).length < 1000) return rows;
  }
}

function commentSource(source: SourceRow): CommentSource {
  if (source.role === "review_sheet")
    return {
      type: "review_sheet",
      sheet: source.sheet,
      mapping: { comment: source.commentColumn },
    };
  return { type: source.role as "annotated_pdf" | "bcf" };
}

export async function run(input: RunInput): Promise<RunResult> {
  const referenceBytes = readInput(input.referencePath, "reference file");
  const referenceName = basename(input.referencePath);
  const reference = await parseReference(referenceBytes, referenceName);
  if (reference.comments.length === 0)
    throw new EvalInputError(`${referenceName}: the comments sheet has no row`);

  // Without a proposals file, the comments are assessed live by the configured model.
  const live = input.proposalsPath === null;
  for (const s of live ? [] : reference.sources) {
    const absolute = resolve(REPO_ROOT, s.path);
    if (relative(FIXTURES, absolute).startsWith("..") || absolute === FIXTURES)
      throw new EvalInputError(`replay refused: source "${s.source}" is outside tests/fixtures/`);
  }
  const paths = reference.sources.map((s) => resolve(REPO_ROOT, s.path));
  if (new Set(paths).size !== paths.length)
    throw new EvalInputError(
      "two sources point to the same file (a second sheet of one workbook is not imported)",
    );

  const proposalsBytes = input.proposalsPath
    ? readInput(input.proposalsPath, "proposals file")
    : null;
  let proposals: Proposals = [];
  if (input.proposalsPath && proposalsBytes) {
    try {
      proposals = proposalsSchema.parse(
        JSON.parse(new TextDecoder().decode(proposalsBytes)),
      ).proposals;
    } catch (error) {
      throw new EvalInputError(
        `${basename(input.proposalsPath)}: invalid proposals file (${(error as Error).message.slice(0, 200)})`,
      );
    }
  }
  const known = new Set(reference.comments.map((c) => c.id));
  for (const p of proposals)
    if (!known.has(p.id)) throw new EvalInputError(`proposals: unknown reference row id "${p.id}"`);

  const files = reference.sources.map((s) => ({
    source: s,
    bytes: readInput(resolve(REPO_ROOT, s.path), `source "${s.source}"`),
  }));
  const digests = [
    { label: `reference ${referenceName}`, sha256: sha(referenceBytes) },
    ...(input.proposalsPath && proposalsBytes
      ? [{ label: `proposals ${basename(input.proposalsPath)}`, sha256: sha(proposalsBytes) }]
      : []),
    ...files.map((f) => ({ label: `${f.source.role} ${f.source.source}`, sha256: sha(f.bytes) })),
  ];

  const { db } = await newUser();
  const setName = referenceName.replace(/\.xlsx$/, "");
  const project = await db
    .from("project")
    .insert({ name: `eval-${setName}-${new Date().toISOString()}` })
    .select("id")
    .single();
  if (project.error) throw new Error(project.error.message);
  const projectId = project.data.id;

  const refusedSources: string[] = [];
  const ordered = [...files].sort(
    (a, b) => Number(b.source.role === "specification") - Number(a.source.role === "specification"),
  );
  for (const { source, bytes } of ordered) {
    const file = { name: basename(source.path), type: "application/octet-stream", bytes };
    if (source.role === "specification") {
      const result = await importSpecificationFile(db, projectId, file);
      if (!result.ok)
        throw new EvalInputError(`source "${source.source}" refused at import: ${result.error}`);
    } else {
      const result = await importCommentFile(db, projectId, file, commentSource(source));
      if (!result.ok) refusedSources.push(source.source);
    }
  }

  if (input.prepare) await input.prepare(projectId);
  const observed: Observed = await readBack(db, projectId, refusedSources);
  const matches = matchComments(reference, observed);

  // Replay: one assessment per proposal whose comment was extracted.
  const fragmentByFile = (fileName: string, passage: string): string => {
    const document = observed.documents.find(
      (d) => d.type === "specification" && d.fileName === fileName,
    );
    const hits = observed.fragments.filter(
      (f) => f.documentId === document?.id && f.text.includes(passage),
    );
    if (hits.length !== 1)
      throw new EvalInputError(
        `proposals: a citation of "${fileName}" matches ${hits.length} fragments, expected 1`,
      );
    return (hits[0] as { id: string }).id;
  };
  for (const p of proposals) {
    const commentId = matches.get(p.id);
    if (!commentId) continue;
    const recorded = await db.rpc("record_assessment", {
      p_comment_id: commentId,
      p_technical_merit: p.technical_merit,
      p_contract_status: p.contract_status,
      p_proposed_reply: p.proposed_reply,
      p_origin: "llm",
      p_status: "proposed",
      p_citations: p.citations.map((c) => ({
        fragment_id: fragmentByFile(c.file, c.passage),
        passage: c.passage,
      })),
      p_undetermined_reason: p.undetermined_reason ?? undefined,
      p_model: REPLAY_MODEL,
      p_prompt_version: REPLAY_PROMPT_VERSION,
    });
    if (recorded.error)
      throw new EvalInputError(
        `proposals: row ${p.id} rejected by record_assessment (${recorded.error.message})`,
      );
  }
  let model: AssessmentModel | null = null;
  if (live) {
    try {
      model = input.model ? input.model(reference) : await resolveModel("default");
    } catch (error) {
      if (error instanceof NoProviderError)
        throw new EvalInputError(
          "no LLM provider for the live assessment: set ANTHROPIC_API_KEY and LLM_MODEL (or LLM_PROVIDER=simulated), or provide a proposals file",
        );
      throw error;
    }
    // A comment that keeps failing on the model is retried by the next run: bound the runs.
    for (let runs = 0, maxRuns = 1; ; ) {
      const result = await assessProject(db, model, projectId, { arms: input.arms ?? [] });
      const done = result.assessed + result.undetermined + result.skippedHuman;
      if (++runs === 1) maxRuns = Math.ceil((done + result.remaining) / Math.max(done, 1));
      if (result.remaining === 0 || runs >= maxRuns) break;
    }
  }
  const final = await readBack(db, projectId, refusedSources);

  const judgements = new Map<string, string>();
  const previous = existsSync(input.judgementsPath)
    ? await parseCitations(
        readInput(input.judgementsPath, "citations file"),
        basename(input.judgementsPath),
      )
    : [];
  for (const r of previous)
    if (r.judgement) judgements.set(judgementKey(r.id, r.passage), r.judgement);

  const result = score(reference, final, judgements);
  const commentText = new Map(reference.comments.map((c) => [c.id, c.commentText]));
  const current = result.m3.toJudge.map((c) => ({
    id: c.id,
    commentText: commentText.get(c.id) ?? "",
    section: c.section,
    passage: c.passage,
    judgement: (judgements.get(judgementKey(c.id, c.passage)) ?? "") as CitationRow["judgement"],
  }));
  // Judgements of earlier runs stay in the file even when this run no longer cites them.
  const seen = new Set(current.map((r) => judgementKey(r.id, r.passage)));
  const citationRows = [
    ...current,
    ...previous.filter((r) => !seen.has(judgementKey(r.id, r.passage))),
  ];
  return {
    reference,
    referenceName,
    digests,
    adapter: model
      ? {
          name: input.model ? "scripted" : "live",
          simulated: input.model !== undefined || model instanceof SimulatedModel,
          model: model.model,
          promptVersion: PROMPT_VERSION,
        }
      : {
          name: "replay",
          simulated: true,
          model: REPLAY_MODEL,
          promptVersion: REPLAY_PROMPT_VERSION,
        },
    score: result,
    judgements,
    citationRows,
  };
}

type Db = Awaited<ReturnType<typeof newUser>>["db"];

async function readBack(db: Db, projectId: string, refusedSources: string[]): Promise<Observed> {
  const documents = await all((from, to) =>
    db
      .from("document")
      .select("id, type, file_name, skipped_entries")
      .eq("project_id", projectId)
      .order("id")
      .range(from, to),
  );
  const fragments = await all((from, to) =>
    db
      .from("fragment")
      .select("id, document_id, section_path, article, text")
      .eq("project_id", projectId)
      .order("id")
      .range(from, to),
  );
  const comments = await all((from, to) =>
    db
      .from("comment")
      .select("id, document_id, anchor, original_text")
      .eq("project_id", projectId)
      // Ordinal order: indistinguishable comments are paired with their rows in this order.
      .order("document_id")
      .order("ordinal")
      .range(from, to),
  );
  const current = await all((from, to) =>
    db
      .from("current_assessment")
      .select("id, comment_id, technical_merit, contract_status, undetermined_reason")
      .eq("project_id", projectId)
      .order("id")
      .range(from, to),
  );
  const citations = await all((from, to) =>
    db
      .from("citation")
      .select("assessment_id, ordinal, fragment_id, passage")
      .eq("project_id", projectId)
      .order("assessment_id")
      .order("ordinal")
      .range(from, to),
  );
  const byAssessment = new Map<string, { fragmentId: string; passage: string }[]>();
  for (const c of citations) {
    const list = byAssessment.get(c.assessment_id) ?? [];
    list.push({ fragmentId: c.fragment_id, passage: c.passage });
    byAssessment.set(c.assessment_id, list);
  }
  return {
    documents: documents.map((d) => ({
      id: d.id,
      type: d.type,
      fileName: d.file_name,
      skipped: (d.skipped_entries as { anchor: ObservedAnchor }[]) ?? [],
    })),
    fragments: fragments.map((f) => ({
      id: f.id,
      documentId: f.document_id,
      sectionPath: f.section_path,
      article: f.article,
      text: f.text,
    })),
    comments: comments.map((c) => ({
      id: c.id,
      documentId: c.document_id,
      anchor: c.anchor as ObservedAnchor,
      originalText: c.original_text,
    })),
    assessments: current.map((a) => ({
      commentId: a.comment_id,
      technicalMerit: a.technical_merit,
      contractStatus: a.contract_status,
      undeterminedReason: a.undetermined_reason,
      citations: byAssessment.get(a.id) ?? [],
    })),
    refusedSources,
  };
}
