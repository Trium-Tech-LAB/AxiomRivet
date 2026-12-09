import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../database.types";
import { searchMode } from "../search/config";
import { localEmbedder } from "../search/embedder.server";
import { all, allIn } from "../tags/tags.server";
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
export /** Remarks listed per theme, to take one out: the counts above cover all of them. */
const MEMBERS_SHOWN = 50;
const MAX_REMARKS = 3000;
/** Cosine similarity of the local model's vectors that also makes two remarks similar, when
 * hybrid search is on. Not measured on real remarks. */
export const MIN_VECTOR_SIMILARITY = 0.88;

export type VectorState = "off" | "used" | "unavailable";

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
  // The latest remarks, page by page (the API returns 1,000 rows at most), one more than the cap
  // to know whether older ones were left out.
  const rows: {
    id: string;
    project_id: string;
    document_id: string;
    original_text: string;
    created_at: string;
  }[] = [];
  for (let from = 0; from <= MAX_REMARKS; from += 1000) {
    const page = await supabase
      .from("comment")
      .select("id, project_id, document_id, original_text, created_at")
      .order("created_at", { ascending: false })
      .order("id")
      .range(from, Math.min(from + 999, MAX_REMARKS));
    if (page.error) throw new Error(page.error.message);
    rows.push(...page.data);
    if (page.data.length < 1000) break;
  }
  const truncated = rows.length > MAX_REMARKS;
  rows.splice(MAX_REMARKS);
  const ids = rows.map((r) => r.id);
  const documentIds = [...new Set(rows.map((r) => r.document_id))];

  const [returns, links, assignments, names, counts, breakdown, samples, projects, labels] =
    await Promise.all([
      allIn(documentIds, (chunk, from, to) =>
        supabase
          .from("return_remark")
          .select("comment_id, document_code")
          .in("document_id", chunk)
          .order("comment_id")
          .range(from, to),
      ),
      all((from, to) =>
        supabase
          .from("thread_link")
          .select("from_comment_id, to_comment_id, decision, seq")
          .order("seq")
          .range(from, to),
      ),
      // Every act on the remarks read: the latest is the theme, a null one a removal.
      allIn(ids, (chunk, from, to) =>
        supabase
          .from("remark_theme_assignment")
          .select("comment_id, theme_id, seq")
          .in("comment_id", chunk)
          .order("seq")
          .range(from, to),
      ),
      all((from, to) =>
        supabase
          .from("remark_theme_latest_name")
          .select("theme_id, name")
          .order("theme_id")
          .range(from, to),
      ),
      all((from, to) => supabase.rpc("remark_theme_counts").order("theme_id").range(from, to)),
      all((from, to) =>
        supabase.rpc("remark_theme_breakdown").order("theme_id").order("axis").range(from, to),
      ),
      all((from, to) => supabase.rpc("remark_theme_samples").order("theme_id").range(from, to)),
      all((from, to) => supabase.from("project").select("id, name").order("name").range(from, to)),
      all((from, to) =>
        supabase
          .from("project_manager_current")
          .select("project_id, label")
          .order("project_id")
          .range(from, to),
      ),
    ]);

  // The document a remark is about: the one of the return it is routed to (as the view
  // remark_theme_member reads it), else its file.
  const codeOf = new Map(returns.map((r) => [r.comment_id, r.document_code]));
  // Latest decision per pair.
  const decided = new Map<string, { fromId: string; toId: string; decision: string }>();
  for (const l of links)
    decided.set(`${l.from_comment_id}>${l.to_comment_id}`, {
      fromId: l.from_comment_id,
      toId: l.to_comment_id,
      decision: l.decision,
    });
  const units = threadUnits(
    rows.map((c) => ({
      id: c.id,
      projectId: c.project_id,
      deliverable: `${c.project_id}|${codeOf.get(c.id) ?? c.document_id}`,
      text: c.original_text,
      at: c.created_at,
    })),
    [...decided.values()].filter((l) => l.decision === "confirmed"),
  );
  const themeOf = new Map<string, string | null>();
  const removedFrom = new Map<string, string>();
  for (const a of assignments) {
    const before = themeOf.get(a.comment_id);
    if (a.theme_id === null && before) removedFrom.set(a.comment_id, before);
    themeOf.set(a.comment_id, a.theme_id);
  }
  // A thread whose remarks are in a theme: its remarks in none are proposed for that theme (the
  // most frequent one in the thread); a thread in no theme may join or form a group. A remark a
  // person took out of a theme is not proposed for it again.
  const themedUnits: { themeId: string; unit: Unit }[] = [];
  const free: Unit[] = [];
  const additions: ThemeMatch[] = [];
  for (const u of units) {
    const tally = new Map<string, number>();
    for (const id of u.commentIds) {
      const theme = themeOf.get(id);
      if (theme) tally.set(theme, (tally.get(theme) ?? 0) + 1);
    }
    const theme = [...tally].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0];
    if (!theme) {
      free.push(u);
      continue;
    }
    themedUnits.push({ themeId: theme, unit: u });
    const loose = u.commentIds.filter((id) => !themeOf.get(id) && removedFrom.get(id) !== theme);
    if (loose.length > 0) additions.push({ themeId: theme, unit: { ...u, commentIds: loose } });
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
  for (const match of proposeAdditions(free, themedUnits, similar)) {
    const loose = match.unit.commentIds.filter((id) => removedFrom.get(id) !== match.themeId);
    if (loose.length > 0) additions.push({ ...match, unit: { ...match.unit, commentIds: loose } });
  }
  const added = new Set(additions.map((a) => a.unit.id));
  const groups: GroupProposal[] = proposeGroups(
    free.filter((u) => !added.has(u.id)),
    similar,
  );

  const nameOf = new Map(names.map((n) => [n.theme_id, n.name]));
  const projectName = new Map(projects.map((p) => [p.id, p.name]));
  const labelOf = new Map(labels.map((l) => [l.project_id, l.label]));
  const themes = counts
    .map((c) => {
      const mine = breakdown.filter((b) => b.theme_id === c.theme_id);
      const axis = (name: string) =>
        mine
          .filter((b) => b.axis === name)
          .map((b) => ({ key: b.key, deliverables: Number(b.deliverables) }))
          .sort((a, b) => b.deliverables - a.deliverables);
      return {
        id: c.theme_id,
        name: nameOf.get(c.theme_id) ?? "",
        occurrences: Number(c.occurrences),
        deliverables: Number(c.deliverables),
        projects: Number(c.projects),
        perTrade: axis("trade"),
        perManager: axis("manager"),
        sample: samples.filter((x) => x.theme_id === c.theme_id).map((x) => x.original_text),
        // The remarks this person reads in the theme, latest first: each can be taken out of it.
        members: rows
          .filter((r) => themeOf.get(r.id) === c.theme_id)
          .slice(0, MEMBERS_SHOWN)
          .map((r) => ({ commentId: r.id, text: r.original_text })),
      };
    })
    .sort((a, b) => b.deliverables - a.deliverables || b.occurrences - a.occurrences);

  const unitView = (u: Unit) => ({
    id: u.id,
    commentIds: u.commentIds,
    text: u.text,
    project: projectName.get(u.projectId) ?? "",
    occurrences: u.commentIds.length,
  });
  return {
    truncated,
    maxRemarks: MAX_REMARKS,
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
    projectManagers: projects.map((p) => ({
      projectId: p.id,
      project: p.name,
      label: labelOf.get(p.id) ?? null,
    })),
  };
}
