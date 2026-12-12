// Contradiction sets of the retrieval bench (evals/RETRIEVAL.md, sections 11 and 12): the
// fabricated project of a set, its own freeze and its search layer. Each set and its corpus are in
// the set's folder (contradiction-sets.ts); an item that fails the check goes back to its author
// and is never edited here. No model call in this file: questions and variants are the frozen ones.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Document, Packer, Paragraph } from "docx";
import { gatherQuestion, questionPassages } from "../../../src/lib/assistant/assistant.server.ts";
import { importChangeOrderFile } from "../../../src/lib/change-orders/import.server.ts";
import { importMinutesFile } from "../../../src/lib/execution/import.server.ts";
import type { ReformulationModel } from "../../../src/lib/llm.ts";
import type { SearchArm } from "../../../src/lib/search/arms.ts";
import { QUESTIONS_PROMPT_VERSION } from "../../../src/lib/search/questions-prompt.ts";
import { REFORMULATION_PROMPT_VERSION } from "../../../src/lib/search/reformulation.ts";
import { importSpecificationFile } from "../../../src/lib/specification/import.server.ts";
import { type Db, newUser } from "../../../tests/db/helpers.ts";
import { EvalInputError } from "../norm.ts";
import { REPO_ROOT } from "../run.ts";
import type { ContradictionSet, CorpusPiece, Stratum } from "./contradiction-sets.ts";
import { CONTRADICTION_STRATA } from "./contradictions-check.ts";
import { seededGlossary } from "./project.ts";

/** The set's freeze file, committed before any generation. */
export const frozenPath = (set: ContradictionSet) => join(set.dir, "FROZEN.sha256");
/** The folder of the questions and variants generated for the set. */
export const generatedDir = (set: ContradictionSet) => join(set.dir, "generated");

const sha = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");

/** The piece's bytes, built the same way every time: one paragraph per heading and per line. */
export async function pieceDocx(piece: CorpusPiece): Promise<Uint8Array> {
  const children: Paragraph[] = [];
  for (const s of piece.sections) {
    children.push(new Paragraph(`${s.number} ${s.title}`));
    for (const line of s.body) children.push(new Paragraph(line));
  }
  const doc = new Document({
    creator: "AxiomRivet fixtures",
    lastModifiedBy: "AxiomRivet fixtures",
    title: `${piece.number} (fixture)`,
    sections: [{ children }],
  });
  return new Uint8Array(await Packer.toBuffer(doc));
}

export type ContradictionProject = {
  owner: Awaited<ReturnType<typeof newUser>>;
  projectId: string;
  /** Per item, per group, the fragment ids that fill the group. */
  groups: Map<string, string[][]>;
};

const must = <T>(r: { data: T; error: { message: string } | null }, what: string) => {
  if (r.error) throw new Error(`${what}: ${r.error.message}`);
  return r.data as NonNullable<T>;
};

/** The fabricated project of the set, imported as a person would, change orders accepted. */
export async function setupContradictionProject(
  set: ContradictionSet,
): Promise<ContradictionProject> {
  const owner = await newUser();
  const db: Db = owner.db;
  const projectId = must(
    await db
      .from("project")
      .insert({ name: `bench-contradictions-${Date.now()}` })
      .select("id")
      .single(),
    "project",
  ).id;
  const packages = [] as string[];
  for (const [code, name, trade] of [
    ["CVC", "Ventilation", "hvac"],
    ["DES", "Désenfumage", "smoke_control"],
  ] as const)
    packages.push(
      must(
        await db.rpc("create_work_package", {
          p_project_id: projectId,
          p_code: code,
          p_name: name,
          p_trade: trade,
        }),
        "work package",
      ),
    );
  const idOf = new Map<string, string>();
  for (const p of set.corpus) {
    const file = {
      name: `contradictions-${p.key}.docx`,
      type: "application/octet-stream",
      bytes: await pieceDocx(p),
    };
    if (p.kind === "cctp" || p.kind === "ccap") {
      const imported = await importSpecificationFile(db, projectId, file, {
        kind: p.kind,
        effectiveOn: p.date,
        workPackageIds: packages,
      });
      if (!imported.ok) throw new Error(`import ${p.key}: ${imported.error}`);
      must(
        await db.rpc("record_piece_reference", {
          p_document_id: imported.documentId,
          p_number: p.number,
        }),
        `reference ${p.key}`,
      );
      idOf.set(p.key, imported.documentId);
    } else if (p.kind === "change_order") {
      const imported = await importChangeOrderFile(db, projectId, file, {
        number: p.number,
        workPackageIds: packages,
      });
      if (!imported.ok) throw new Error(`import ${p.key}: ${imported.error}`);
      for (const status of ["submitted", "accepted"] as const)
        must(
          await db.rpc("record_change_order_status", {
            p_document_id: imported.documentId,
            p_status: status,
            p_reason: `Bench status ${status}`,
            ...(status === "accepted" ? { p_effective_on: p.date } : {}),
          }),
          `${p.key} ${status}`,
        );
      idOf.set(p.key, imported.documentId);
    } else {
      const imported = await importMinutesFile(db, projectId, file, {
        meetingNumber: p.number,
        meetingOn: p.date,
        workPackageIds: packages,
      });
      if (!imported.ok) throw new Error(`import ${p.key}: ${imported.error}`);
      idOf.set(p.key, imported.documentId);
    }
  }
  const fragmentsOf = new Map<string, { id: string; text: string }[]>();
  for (const [key, documentId] of idOf)
    fragmentsOf.set(
      key,
      must(
        await db.from("fragment").select("id, text").eq("document_id", documentId).order("ordinal"),
        `fragments ${key}`,
      ),
    );
  const groups = new Map<string, string[][]>();
  for (const item of set.items)
    groups.set(
      item.id,
      item.groups.map((group) =>
        group.map((p) => {
          const found = (fragmentsOf.get(p.piece) ?? []).filter((f) => f.text.includes(p.passage));
          if (found.length !== 1)
            throw new EvalInputError(
              `${item.id}: ${found.length} fragments of ${p.piece} hold a passage`,
            );
          return (found[0] as { id: string }).id;
        }),
      ),
    );
  return { owner, projectId, groups };
}

/** The freeze of a set: its file, the prompts, the seeded glossary, the rule of its section. */
export function contradictionFreezeLines(set: ContradictionSet): string[] {
  const retrieval = readFileSync(join(REPO_ROOT, "evals/RETRIEVAL.md"), "utf8");
  const start = retrieval.indexOf(`\n## ${set.section}.`);
  if (start < 0) throw new EvalInputError(`evals/RETRIEVAL.md has no section ${set.section}`);
  const next = retrieval.indexOf("\n## ", start + 1);
  const section = retrieval.slice(start, next < 0 ? undefined : next);
  return [
    ...[
      `${set.folder}/set.ts`,
      "src/lib/search/questions-prompt.ts",
      "src/lib/search/reformulation.ts",
    ].map((f) => `${sha(readFileSync(join(REPO_ROOT, f)))}  ${f}`),
    `${sha(section)}  evals/RETRIEVAL.md#${set.section}`,
    `${sha(seededGlossary())}  glossary-seed`,
    `questions_prompt_version ${QUESTIONS_PROMPT_VERSION}`,
    `reformulation_prompt_version ${REFORMULATION_PROMPT_VERSION}`,
  ];
}

/** Writes the set's FROZEN.sha256 once; it is committed before any generation. */
export function writeContradictionFreeze(set: ContradictionSet): string[] {
  if (existsSync(frozenPath(set)))
    throw new EvalInputError(`the contradiction set ${set.name} is frozen once`);
  const lines = contradictionFreezeLines(set);
  writeFileSync(frozenPath(set), `${lines.join("\n")}\n`, { flag: "wx" });
  return lines;
}

/** Refuses when an input differs from the set's freeze. */
export function assertContradictionFrozen(set: ContradictionSet): void {
  if (!existsSync(frozenPath(set)))
    throw new EvalInputError(`the contradiction set ${set.name} is not frozen yet`);
  const want = readFileSync(frozenPath(set), "utf8").trim().split("\n");
  const got = contradictionFreezeLines(set);
  const differ = got.filter((l, i) => want[i] !== l);
  if (differ.length > 0 || want.length !== got.length)
    throw new EvalInputError(
      `an input differs from the contradiction freeze: ${differ.map((l) => l.split(/\s+/).pop()).join(", ")}`,
    );
}

/** SHA-256 of the set's FROZEN.sha256, carried by the files generated under it. */
export const contradictionFreezeDigest = (set: ContradictionSet) =>
  sha(readFileSync(frozenPath(set)));

export type ContradictionFigures = {
  config: string;
  /** Items whose every group had a passage sent by the assistant, per stratum. */
  found: Record<Stratum, number>;
  /** Contradiction items where exactly one side was sent. */
  oneSideLost: string[];
  /** Per item, whether every group was sent: for the pairings of sections 11 and 12. */
  byItem: Map<string, boolean>;
};

/** The assistant's passages of every item under one config. */
export async function contradictionFigures(
  set: ContradictionSet,
  project: ContradictionProject,
  config: readonly SearchArm[],
  reformulate: () => Promise<ReformulationModel>,
): Promise<ContradictionFigures> {
  const found = Object.fromEntries(Object.keys(set.strata).map((s) => [s, 0])) as Record<
    Stratum,
    number
  >;
  const out: ContradictionFigures = {
    config: config.length === 0 ? "none" : config.join("+"),
    found,
    oneSideLost: [],
    byItem: new Map(),
  };
  for (const item of set.items) {
    const g = await gatherQuestion(project.owner.db, {
      projectId: project.projectId,
      question: item.question,
      asOf: "2099-12-31",
      filters: {},
      arms: [...config],
    });
    const sent = new Set(
      (await questionPassages(g, item.question, reformulate)).rows.map((r) => r.fragment_id),
    );
    const filled = (project.groups.get(item.id) ?? []).map((ids) => ids.some((id) => sent.has(id)));
    const all = filled.length > 0 && filled.every(Boolean);
    out.byItem.set(item.id, all);
    if (all) found[item.stratum]++;
    else if (CONTRADICTION_STRATA.includes(item.stratum) && filled.some(Boolean))
      out.oneSideLost.push(item.id);
  }
  return out;
}

/** The texts the variants are written for: every question of the set. */
export const contradictionVariantTexts = (set: ContradictionSet): string[] => [
  ...new Set(set.items.map((i) => i.question)),
];
