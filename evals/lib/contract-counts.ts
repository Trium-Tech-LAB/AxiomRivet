// `pnpm measure <project id> --contract-counts` (R34, step 54 of docs/PLAN-v3.md, first half):
// what a real project's contract baseline and review comments hold, as counts only. No model call,
// never a file name, a comment, a passage or a code. The interface items of step 54 are counted
// from R48, by their versions (R38).
import type { Db } from "../../tests/db/helpers.ts";
import { MeasureInputError } from "./owner-session.ts";
import { all } from "./run.ts";

export interface ContractCounts {
  /** Pieces of the baseline in force today, by piece kind. */
  piecesByKind: Record<string, number>;
  comments: number;
  /** Comments with a current assessment, whoever wrote it. */
  assessed: number;
  /** Of those, the ones whose current assessment cites at least one fragment. */
  cited: number;
  /** Of the cited ones, those that cite no fragment of a CCTP. */
  citedOutsideCctp: number;
  /** Interface items: all, first proposed by the model, and where each stands now. */
  interfaces: {
    items: number;
    proposedByModel: number;
    validated: number;
    rejected: number;
    undecided: number;
  };
}

/** One version of an interface item, as recorded (R38). */
export type InterfaceVersion = { item_id: string; seq: number; origin: string; review: string };

export interface ContractFacts {
  inForce: { piece_kind: string }[];
  documents: { id: string; piece_kind: string | null }[];
  fragments: { id: string; document_id: string }[];
  comments: number;
  assessments: { id: string }[];
  citations: { assessment_id: string; fragment_id: string }[];
  interfaceVersions: InterfaceVersion[];
}

/** Per item, its first version says who proposed it, its latest where it stands. */
export function countInterfaces(versions: InterfaceVersion[]): ContractCounts["interfaces"] {
  const first = new Map<string, InterfaceVersion>();
  const latest = new Map<string, InterfaceVersion>();
  for (const v of versions) {
    const f = first.get(v.item_id);
    if (!f || v.seq < f.seq) first.set(v.item_id, v);
    const l = latest.get(v.item_id);
    if (!l || v.seq > l.seq) latest.set(v.item_id, v);
  }
  const now = [...latest.values()];
  return {
    items: latest.size,
    proposedByModel: [...first.values()].filter((v) => v.origin === "llm").length,
    validated: now.filter((v) => v.review === "validated").length,
    rejected: now.filter((v) => v.review === "rejected").length,
    undecided: now.filter((v) => v.review === "proposed").length,
  };
}

export function countContract(facts: ContractFacts): ContractCounts {
  const piecesByKind: Record<string, number> = {};
  for (const piece of facts.inForce)
    piecesByKind[piece.piece_kind] = (piecesByKind[piece.piece_kind] ?? 0) + 1;
  const kindOf = new Map(facts.documents.map((d) => [d.id, d.piece_kind]));
  const documentOf = new Map(facts.fragments.map((f) => [f.id, f.document_id]));
  const current = new Set(facts.assessments.map((a) => a.id));
  const cites = new Map<string, boolean>();
  for (const c of facts.citations) {
    if (!current.has(c.assessment_id)) continue;
    const kind = kindOf.get(documentOf.get(c.fragment_id) ?? "");
    cites.set(c.assessment_id, (cites.get(c.assessment_id) ?? false) || kind === "cctp");
  }
  let citedOutsideCctp = 0;
  for (const inCctp of cites.values()) if (!inCctp) citedOutsideCctp++;
  return {
    piecesByKind,
    comments: facts.comments,
    assessed: current.size,
    cited: cites.size,
    citedOutsideCctp,
    interfaces: countInterfaces(facts.interfaceVersions),
  };
}

export function formatContract(counts: ContractCounts): string[] {
  const kinds = Object.entries(counts.piecesByKind).sort(([a], [b]) => a.localeCompare(b));
  const total = kinds.reduce((n, [, k]) => n + k, 0);
  return [
    `baseline_in_force: pieces ${total}${kinds.map(([kind, n]) => `, ${kind} ${n}`).join("")}`,
    `comments: ${counts.comments}, assessed ${counts.assessed}, cited ${counts.cited}, cited_outside_cctp ${counts.citedOutsideCctp}`,
    `interface_items: ${counts.interfaces.items}, proposed_by_model ${counts.interfaces.proposedByModel}, validated ${counts.interfaces.validated}, rejected ${counts.interfaces.rejected}, undecided ${counts.interfaces.undecided}`,
  ];
}

/** One read under the owner's row-level security. */
export async function contractCounts(db: Db, projectId: string): Promise<ContractCounts> {
  const project = await db.from("project").select("id").eq("id", projectId).maybeSingle();
  if (project.error) throw new Error("project lookup failed", { cause: project.error.code });
  if (!project.data) throw new MeasureInputError("project not found");
  const inForce = await db.rpc("baseline_in_force", { p_project_id: projectId });
  if (inForce.error) throw new Error("baseline lookup failed", { cause: inForce.error.code });
  const documents = await all<{ id: string; piece_kind: string | null }>((from, to) =>
    db
      .from("document")
      .select("id, piece_kind")
      .eq("project_id", projectId)
      .order("id")
      .range(from, to),
  );
  const fragments = await all<{ id: string; document_id: string }>((from, to) =>
    db
      .from("live_fragment")
      .select("id, document_id")
      .eq("project_id", projectId)
      .order("id")
      .range(from, to),
  );
  const comments = await db
    .from("comment")
    .select("id", { count: "exact", head: true })
    .eq("project_id", projectId);
  if (comments.error) throw new Error("comment count failed", { cause: comments.error.code });
  const assessments = await all<{ id: string }>((from, to) =>
    db
      .from("current_assessment")
      .select("id")
      .eq("project_id", projectId)
      .order("id")
      .range(from, to),
  );
  const citations = await all<{ assessment_id: string; fragment_id: string }>((from, to) =>
    db
      .from("citation")
      .select("assessment_id, fragment_id")
      .eq("project_id", projectId)
      .order("assessment_id")
      .order("ordinal")
      .range(from, to),
  );
  const interfaceVersions = await all<InterfaceVersion>((from, to) =>
    db
      .from("interface_item_version")
      .select("item_id, seq, origin, review")
      .eq("project_id", projectId)
      .order("seq")
      .range(from, to),
  );
  return countContract({
    inForce: inForce.data,
    documents,
    fragments,
    comments: comments.count ?? 0,
    assessments,
    citations,
    interfaceVersions,
  });
}
