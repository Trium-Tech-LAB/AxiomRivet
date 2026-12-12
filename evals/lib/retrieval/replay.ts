// R118 (evals/RETRIEVAL.md, section 5): the questions of R116 and the variants of R117 are written
// once by the deployment's model on the fictional benches, frozen in evals/retrieval/generated/,
// and replayed by every later run through the injectable models. A missing key is a refusal, never
// a live call. The files hold fabricated text only: the bench corpora are fabricated.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { QuestionModel, ReformulationModel } from "../../../src/lib/llm.ts";
import { writeMissingQuestions } from "../../../src/lib/search/questions.server.ts";
import { QUESTIONS_PROMPT_VERSION } from "../../../src/lib/search/questions-prompt.ts";
import { REFORMULATION_PROMPT_VERSION } from "../../../src/lib/search/reformulation.ts";
import { type Db, newUser, ownerSql, serviceClient } from "../../../tests/db/helpers.ts";
import { EvalInputError } from "../norm.ts";
import { REPO_ROOT } from "../run.ts";

export const GENERATED = join(REPO_ROOT, "evals/retrieval/generated");
export const sha = (text: string) => createHash("sha256").update(text).digest("hex");

export type Header = {
  /** Provenance: the commit that held the freeze when the file was written (a squash merge
   * leaves it outside main's history, so it is never checked). */
  freeze_commit: string;
  /** SHA-256 of FROZEN.sha256 as it stood: what search and live check against the freeze. */
  freeze_digest: string;
  prompt_version: number;
  model: string;
  date: string;
  counts: Record<string, number>;
};
/** Stored questions per passage (keyed by the SHA-256 of its text); null: left out after failures. */
export type QuestionsFile = { header: Header; passages: Record<string, string[] | null> };
/** Variants per question (keyed by the SHA-256 of its text); null: the call failed. */
export type VariantsFile = { header: Header; variants: Record<string, string[] | null> };

const safe = (model: string) => model.replace(/[^A-Za-z0-9._-]+/g, "_");
export const questionsName = (model: string) =>
  `questions.p${QUESTIONS_PROMPT_VERSION}.${safe(model)}.json`;
export const variantsName = (model: string) =>
  `variants.p${REFORMULATION_PROMPT_VERSION}.${safe(model)}.json`;

export function headCommit(): string {
  return execFileSync("git", ["rev-parse", "HEAD"], { cwd: REPO_ROOT }).toString().trim();
}

/** Writes a frozen file; an existing one is never overwritten. */
export function writeFrozen(dir: string, name: string, content: QuestionsFile | VariantsFile) {
  mkdirSync(dir, { recursive: true });
  const path = join(dir, name);
  if (existsSync(path))
    throw new EvalInputError(`${name} already exists: a frozen file is never rewritten`);
  writeFileSync(path, `${JSON.stringify(content, null, 2)}\n`, { flag: "wx" });
  return path;
}

/** The frozen pair of one model: the only one in the folder unless a model is named. */
export function readFrozen(
  dir: string,
  model?: string,
): { questions: QuestionsFile; variants: VariantsFile } {
  if (!existsSync(dir))
    throw new EvalInputError(`no frozen files in ${dir} (pnpm eval:retrieval generate)`);
  const files = readdirSync(dir);
  const pick = (prefix: string, name?: string) => {
    const found = name
      ? files.filter((f) => f === name)
      : files.filter((f) => f.startsWith(prefix) && f.endsWith(".json"));
    if (found.length !== 1)
      throw new EvalInputError(
        `${found.length} frozen ${prefix} files in ${dir}: name the model (--model)`,
      );
    return JSON.parse(readFileSync(join(dir, found[0] as string), "utf8"));
  };
  const questions = pick(
    `questions.p${QUESTIONS_PROMPT_VERSION}.`,
    model ? questionsName(model) : undefined,
  ) as QuestionsFile;
  const variants = pick(
    `variants.p${REFORMULATION_PROMPT_VERSION}.`,
    model ? variantsName(model) : undefined,
  ) as VariantsFile;
  if (questions.header.model !== variants.header.model)
    throw new EvalInputError("the frozen questions and variants come from two models");
  if (!questions.header.freeze_digest || !variants.header.freeze_digest)
    throw new EvalInputError("a frozen file names no freeze digest");
  if (questions.header.freeze_digest !== variants.header.freeze_digest)
    throw new EvalInputError("the frozen questions and variants come from two freezes");
  if (
    questions.header.prompt_version !== QUESTIONS_PROMPT_VERSION ||
    variants.header.prompt_version !== REFORMULATION_PROMPT_VERSION
  )
    throw new EvalInputError("a frozen file was written by another prompt version");
  if (questions.header.model === "simulated")
    throw new EvalInputError("a simulated provider measures no arm (evals/RETRIEVAL.md, 2.4)");
  return { questions, variants };
}

/** A question model answering from the frozen file; a passage it never saw stops the run. */
export function replayQuestions(file: QuestionsFile): QuestionModel {
  return {
    model: file.header.model,
    async writeQuestions(_prompt, passages) {
      const items = [];
      for (const p of passages) {
        const key = sha(p.text);
        if (!(key in file.passages))
          throw new EvalInputError(
            "a passage of the bench has no frozen questions (generate again)",
          );
        const questions = file.passages[key] ?? null;
        // A passage left out after its failures is omitted again: it fails as it did.
        if (questions) items.push({ index: p.index, questions });
      }
      return { items };
    },
  };
}

/** A reformulation model answering from the frozen file. */
export function replayVariants(file: VariantsFile): ReformulationModel {
  return {
    model: file.header.model,
    async reformulate(_prompt, question) {
      const key = sha(question);
      if (!(key in file.variants))
        throw new EvalInputError("a question has no frozen variants (generate again)");
      const variants = file.variants[key] ?? null;
      if (variants === null) throw new Error("the reformulation failed when it was written");
      return { variants };
    },
  };
}

/** Throws when some question of the run has no frozen variants: checked before anything runs. */
export function assertVariants(file: VariantsFile, questions: readonly string[]) {
  const missing = questions.filter((q) => !(sha(q) in file.variants)).length;
  if (missing > 0)
    throw new EvalInputError(`${missing} questions have no frozen variants (generate again)`);
}

/**
 * A deployment administrator, for the switch of the questions (deployment-wide). The grant is
 * revoked when the process exits (ownerSql is synchronous, so it runs in the exit handler).
 */
export async function benchAdmin(): Promise<Db> {
  const admin = await newUser();
  ownerSql(`insert into public.deployment_admin_grant (user_id, action, display_name,
    granted_by_name) values ('${admin.userId}', 'grant', 'Bench Admin', 'Bench operator')`);
  process.once("exit", () => {
    ownerSql(`insert into public.deployment_admin_grant (user_id, action, display_name,
      granted_by_name) values ('${admin.userId}', 'revoke', 'Bench Admin', 'Bench operator')`);
  });
  return admin.db;
}

/** Whether the questions arm is on in the deployment now: the latest row, off when none. */
const switchState = (): boolean =>
  ownerSql(`select coalesce((select enabled from public.search_arm_setting
    where arm = 'reverse_questions' order by seq desc limit 1), false)`).trim() === "t";

/**
 * Refuses a bench run while the deployment's questions are on: every import of a bench project
 * would then start a background run with the deployment's own model, spending calls outside the
 * printed plan and racing the replay of the frozen questions (only missing passages are written,
 * so the indexes could hold fresh questions instead of the frozen ones).
 */
export function assertQuestionsSwitchOff(): void {
  if (switchState())
    throw new EvalInputError(
      "the reverse questions are on in this deployment: turn them off before a bench run (each import would write questions with the deployment's model)",
    );
}

const setSwitch = async (admin: Db, enabled: boolean) => {
  const { error } = await admin.rpc("set_search_arm", {
    p_arm: "reverse_questions",
    p_enabled: enabled,
    p_operator_name: "Retrieval bench",
  });
  if (error) throw new Error(`switch: ${error.message}`);
};

/**
 * Writes the questions of every document of a project with the given model, the switch on for the
 * run only, and refuses a project left partly indexed (evals/RETRIEVAL.md, section 2.2).
 */
export async function writeProjectQuestions(
  admin: Db,
  projectId: string,
  model: QuestionModel,
  maxCalls?: number,
) {
  const service = serviceClient();
  const docs = await service.from("document").select("id").eq("project_id", projectId).order("id");
  if (docs.error) throw new Error(docs.error.message);
  const before = switchState();
  if (!before) await setSwitch(admin, true);
  try {
    const run = await writeMissingQuestions({
      db: service,
      resolve: async () => model,
      documentIds: docs.data.map((d) => d.id),
      ...(maxCalls === undefined ? {} : { maxCalls }),
    });
    if (run.stopped) throw new EvalInputError(`the questions stopped: ${run.stopped}`);
    // Filtered by the server: the whole list is cut at 1000 rows on a database with many projects.
    const left = await service
      .rpc("reverse_question_documents", { p_prompt_version: QUESTIONS_PROMPT_VERSION })
      .eq("project_id", projectId);
    if (left.error) throw new Error(left.error.message);
    if (left.data.length >= 1000) throw new Error("1000 documents or more: page this read");
    const toWrite = left.data
      .filter((d) => d.project_id === projectId)
      .reduce((s, d) => s + Number(d.to_write), 0);
    if (toWrite > 0)
      throw new EvalInputError(`${toWrite} passages still to write: a partial index is refused`);
    return run;
  } finally {
    // The switch is put back as it was, never left off for a deployment that had it on.
    if (!before) await setSwitch(admin, false);
  }
}

/** The stored questions of a project, by passage text, for the frozen file. Service role. */
export async function exportQuestions(projectId: string): Promise<{
  passages: Record<string, string[] | null>;
  counts: { passages: number; questions: number; empty: number; failed: number };
}> {
  const service = serviceClient();
  const page = async <T>(
    q: (
      from: number,
      to: number,
    ) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
  ) => {
    const rows: T[] = [];
    for (let from = 0; ; from += 1000) {
      const r = await q(from, from + 999);
      if (r.error) throw new Error(r.error.message);
      rows.push(...(r.data ?? []));
      if ((r.data ?? []).length < 1000) return rows;
    }
  };
  const fragments = await page((from, to) =>
    service
      .from("fragment")
      .select("id, text, phase, comment_id, reply_id")
      .eq("project_id", projectId)
      .order("id")
      .range(from, to),
  );
  const questions = await page((from, to) =>
    service
      .from("reverse_question")
      .select("fragment_id, ordinal, question")
      .eq("project_id", projectId)
      .eq("prompt_version", QUESTIONS_PROMPT_VERSION)
      .order("fragment_id")
      .order("ordinal")
      .range(from, to),
  );
  const none = new Set(
    (
      await page((from, to) =>
        service
          .from("reverse_question_none")
          .select("fragment_id")
          .eq("project_id", projectId)
          .eq("prompt_version", QUESTIONS_PROMPT_VERSION)
          .order("fragment_id")
          .range(from, to),
      )
    ).map((n) => n.fragment_id),
  );
  const byFragment = new Map<string, string[]>();
  for (const q of questions)
    byFragment.set(q.fragment_id, [...(byFragment.get(q.fragment_id) ?? []), q.question]);
  const passages: Record<string, string[] | null> = {};
  const counts = { passages: 0, questions: questions.length, empty: 0, failed: 0 };
  for (const f of fragments) {
    if (f.phase === "reference" || f.comment_id || f.reply_id) continue;
    counts.passages++;
    const key = sha(f.text);
    const own = byFragment.get(f.id) ?? (none.has(f.id) ? [] : null);
    if (own === null) counts.failed++;
    else if (own.length === 0) counts.empty++;
    // Two passages of the same text: the first written answer stands for both.
    if (!(key in passages) || passages[key] === null) passages[key] = own;
  }
  return { passages, counts };
}
