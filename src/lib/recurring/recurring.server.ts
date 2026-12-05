import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../database.types";
import { searchMode } from "../search/config";
import { localEmbedder } from "../search/embedder.server";
import {
  type GroupProposal,
  proposeAdditions,
  proposeGroups,
  type Similar,
  type ThemeMatch,
  threadUnits,
  type Unit,
  wordSimilar,
} from "./group";

type Client = SupabaseClient<Database>;

/** Remarks read for the proposals, latest first: past this, the oldest are left out and the
 * screen says so. */
export const MAX_REMARKS = 3000;
/** Cosine similarity of the local model's vectors that also makes two remarks similar, when
 * hybrid search is on. Not measured on real remarks. */
export const MIN_VECTOR_SIMILARITY = 0.88;

export type VectorState = "off" | "used" | "unavailable";

const pageOf = <T>(rows: T[] | null) => rows ?? [];

async function vectorSimilar(units: Unit[]): Promise<Similar | null> {
  const embedder = await localEmbedder();
  const vectors = new Map<string, number[]>();
  for (let i = 0; i < units.length; i += 64) {
    const batch = units.slice(i, i + 64);
    const out = await embedder.embed(
      batch.map((u) => u.text),
      "query",
    );
    for (const [j, u] of batch.entries()) vectors.set(u.id, out[j] ?? []);
  }
  return (a, b) => {
    const x = vectors.get(a.id);
    const y = vectors.get(b.id);
    if (!x || !y || x.length !== y.length) return false;
    let dot = 0;
    for (let i = 0; i < x.length; i++) dot += (x[i] ?? 0) * (y[i] ?? 0);
    return dot >= MIN_VECTOR_SIMILARITY;
  };
}

/**
 * Everything the recurring-remarks screen shows, on the remarks the caller reads (RLS applies)
 * across every project it reads: confirmed themes with their counts, proposals to confirm, the
 * project managers, and the checklist.
 */
export async function readRecurring(supabase: Client, env: NodeJS.ProcessEnv = process.env) {
  const [comments, returns, links, current, names, counts, projects, labels, packages] =
    await Promise.all([
      supabase
        .from("comment")
        .select("id, project_id, document_id, original_text, created_at, work_package_id")
        .order("created_at", { ascending: false })
        .order("id")
        .limit(MAX_REMARKS + 1),
      supabase.from("review_return").select("document_id, submission(document_code)"),
      supabase
        .from("thread_link")
        .select("from_comment_id, to_comment_id, decision, seq")
        .order("seq"),
      supabase.from("remark_theme_current").select("comment_id, theme_id"),
      supabase.from("remark_theme_name").select("theme_id, name, seq").order("seq"),
      supabase.rpc("remark_theme_counts"),
      supabase.from("project").select("id, name").order("name"),
      supabase.from("project_manager_label").select("project_id, label, seq").order("seq"),
      supabase.from("work_package").select("id, project_id, code, trade"),
    ]);
  for (const r of [comments, returns, links, current, names, counts, projects, labels, packages])
    if (r.error) throw new Error(r.error.message);

  const truncated = pageOf(comments.data).length > MAX_REMARKS;
  const rows = pageOf(comments.data).slice(0, MAX_REMARKS);
  const codeOf = new Map(
    pageOf(returns.data).map((r) => [r.document_id, r.submission?.document_code ?? null]),
  );
  // Latest decision per pair.
  const decided = new Map<string, { fromId: string; toId: string; decision: string }>();
  for (const l of pageOf(links.data))
    decided.set(`${l.from_comment_id}>${l.to_comment_id}`, {
      fromId: l.from_comment_id,
      toId: l.to_comment_id,
      decision: l.decision,
    });
  const units = threadUnits(
    rows.map((c) => ({
      id: c.id,
      projectId: c.project_id,
      deliverable: `${c.project_id}|${codeOf.get(c.document_id) ?? c.document_id}`,
      text: c.original_text,
      at: c.created_at,
    })),
    [...decided.values()].filter((l) => l.decision === "confirmed"),
  );
  const themeOf = new Map(pageOf(current.data).map((a) => [a.comment_id, a.theme_id as string]));
  const themedUnits: { themeId: string; unit: Unit }[] = [];
  const free: Unit[] = [];
  for (const u of units) {
    const theme = u.commentIds.map((id) => themeOf.get(id)).find(Boolean);
    if (theme) themedUnits.push({ themeId: theme, unit: u });
    else free.push(u);
  }

  let vectors: VectorState = "off";
  let similar = wordSimilar(units);
  if (searchMode(env) === "hybrid") {
    try {
      const byVector = await vectorSimilar(units);
      if (byVector) {
        const words = similar;
        similar = (a, b) => words(a, b) || byVector(a, b);
        vectors = "used";
      }
    } catch {
      vectors = "unavailable";
    }
  }
  const additions: ThemeMatch[] = proposeAdditions(free, themedUnits, similar);
  const added = new Set(additions.map((a) => a.unit.id));
  const groups: GroupProposal[] = proposeGroups(
    free.filter((u) => !added.has(u.id)),
    similar,
  );

  const nameOf = new Map<string, string>();
  for (const n of pageOf(names.data)) nameOf.set(n.theme_id, n.name);
  const labelOf = new Map<string, string>();
  for (const l of pageOf(labels.data)) labelOf.set(l.project_id, l.label);
  const projectName = new Map(pageOf(projects.data).map((p) => [p.id, p.name]));
  const packageOf = new Map(pageOf(packages.data).map((w) => [w.id, w]));
  const commentOf = new Map(rows.map((c) => [c.id, c]));

  // Per confirmed theme, how often it comes back per trade and per project manager.
  const themes = pageOf(counts.data)
    .map((c) => {
      const members = pageOf(current.data).filter((a) => a.theme_id === c.theme_id);
      const perTrade = new Map<string, number>();
      const perManager = new Map<string, number>();
      for (const m of members) {
        const comment = commentOf.get(m.comment_id);
        if (!comment) continue;
        const trade =
          (comment.work_package_id && packageOf.get(comment.work_package_id)?.trade) || "";
        perTrade.set(trade, (perTrade.get(trade) ?? 0) + 1);
        const manager = labelOf.get(comment.project_id) ?? "";
        perManager.set(manager, (perManager.get(manager) ?? 0) + 1);
      }
      return {
        id: c.theme_id,
        name: nameOf.get(c.theme_id) ?? "",
        remarks: Number(c.remarks),
        deliverables: Number(c.deliverables),
        projects: Number(c.projects),
        perTrade: [...perTrade].map(([trade, count]) => ({ trade, count })),
        perManager: [...perManager].map(([label, count]) => ({ label, count })),
        sample: members
          .map((m) => commentOf.get(m.comment_id)?.original_text)
          .filter((t): t is string => Boolean(t))
          .slice(0, 3),
      };
    })
    .filter((t) => t.remarks > 0)
    .sort((a, b) => b.deliverables - a.deliverables || b.remarks - a.remarks);

  const unitView = (u: Unit) => ({
    id: u.id,
    commentIds: u.commentIds,
    text: u.text,
    project: projectName.get(u.projectId) ?? "",
    occurrences: u.commentIds.length,
  });
  return {
    truncated,
    vectors,
    themes,
    proposals: groups.map((g) => ({
      units: g.units.map(unitView),
      deliverables: g.deliverables,
      projects: g.projects,
    })),
    additions: additions.map((a) => ({
      themeId: a.themeId,
      themeName: nameOf.get(a.themeId) ?? "",
      unit: unitView(a.unit),
    })),
    projectManagers: pageOf(projects.data).map((p) => ({
      projectId: p.id,
      project: p.name,
      label: labelOf.get(p.id) ?? null,
    })),
  };
}
