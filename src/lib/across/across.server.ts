import type { SupabaseClient } from "@supabase/supabase-js";
import { readChains } from "../chains/import.server";
import { remarkRoutes } from "../chains/routes.server";
import { readChainView } from "../chains/view.server";
import type { Anchor } from "../comments/types";
import type { Database, Json } from "../database.types";
import { all } from "../tags/tags.server";
import {
  type BlankPages,
  comparePassage,
  type IndexFragment,
  type Location,
  locate,
} from "./compare";

type Client = SupabaseClient<Database>;

/** Why a return, or a remark of it, is not compared with the previous index. */
export type NoveltyDecision = "confirmed" | "rejected";

export type Candidate = {
  commentId: string;
  ordinal: number;
  text: string;
  location: Location;
  /** The paragraphs compared, as they read in the reviewed index. */
  passage: string[];
  fragmentId: string | null;
  decision: NoveltyDecision | null;
};

/** A remark a person confirmed that the server no longer proposes (a link to an earlier
 * occurrence, a text imported again): listed so that a person can reject it. */
export type NoLongerProposed = {
  commentId: string;
  documentCode: string;
  toIndex: string;
  text: string;
  evidence: Json;
};

export const NOT_PROPOSED = [
  "earlierOccurrence",
  "otherDocument",
  "noLocation",
  "modified",
  "absent",
  "noText",
] as const;
export type NotProposed = (typeof NOT_PROPOSED)[number];

export type ReturnComparison = {
  returnId: string;
  documentCode: string;
  entryId: string | null;
  fromIndex: string | null;
  toIndex: string;
  /** Set when the whole return is not compared. */
  notCompared: "drawing" | "firstIndex" | "noText" | "noEntry" | null;
  documentIds: { previous: string; reviewed: string } | null;
  candidates: Candidate[];
  /** Remarks of a compared return that are not candidates, counted per reason. */
  counts: Record<NotProposed, number>;
};

/** The evidence stored with a person's decision: what the server showed when it was taken. */
export type NoveltyEvidence = {
  documentCode: string;
  fromIndex: string;
  toIndex: string;
  location: Location;
  documentIds: { previous: string; reviewed: string };
};

const emptyCounts = () =>
  Object.fromEntries(NOT_PROPOSED.map((k) => [k, 0])) as Record<NotProposed, number>;

/** Pages the import listed as without text (the reader's `pageWithoutText`). */
function blankPages(skipped: Json): Set<number> {
  const pages = new Set<number>();
  if (Array.isArray(skipped))
    for (const item of skipped)
      if (
        item &&
        typeof item === "object" &&
        !Array.isArray(item) &&
        item.reason === "pageWithoutText" &&
        typeof item.page === "number"
      )
        pages.add(item.page);
  return pages;
}

/**
 * For each return of the project the caller reads (RLS applies), the remarks proposed as new on a
 * passage not modified since the previous index, and what was not compared and why. The text of
 * an index is the execution document imported for that entry and index (the latest import).
 */
export async function compareReturns(
  supabase: Client,
  projectId: string,
): Promise<{ returns: ReturnComparison[]; noLongerProposed: NoLongerProposed[] }> {
  const [chains, entries, documents, decisions] = await Promise.all([
    readChains(supabase, projectId),
    supabase.from("register_entry").select("id, code, kind").eq("project_id", projectId),
    supabase
      .from("document")
      .select("id, register_entry_id, index_label, imported_at, skipped_entries")
      .eq("project_id", projectId)
      .eq("type", "execution_document")
      .order("imported_at"),
    supabase
      .from("remark_novelty")
      .select("comment_id, decision, evidence, seq")
      .eq("project_id", projectId)
      .order("seq"),
  ]);
  for (const r of [entries, documents, decisions]) if (r.error) throw new Error(r.error.message);
  const entryByCode = new Map((entries.data ?? []).map((e) => [e.code, e]));
  // The latest import of each entry and index.
  const textOf = new Map<string, string>();
  const blankOf = new Map<string, Set<number>>();
  for (const d of documents.data ?? []) {
    blankOf.set(d.id, blankPages(d.skipped_entries));
    if (d.register_entry_id && d.index_label)
      textOf.set(`${d.register_entry_id}|${d.index_label}`, d.id);
  }
  const decisionOf = new Map<string, { decision: NoveltyDecision; evidence: Json }>();
  for (const d of decisions.data ?? [])
    decisionOf.set(d.comment_id, { decision: d.decision, evidence: d.evidence });

  const fragmentCache = new Map<string, Promise<(IndexFragment & { id: string })[]>>();
  const fragmentsOf = (documentId: string) => {
    let found = fragmentCache.get(documentId);
    if (!found) {
      found = (async () => {
        const rows = await supabase
          .from("live_fragment")
          .select("id, page, article, text, ordinal")
          .eq("document_id", documentId)
          .order("ordinal")
          .order("part");
        if (rows.error) throw new Error(rows.error.message);
        return rows.data.map((f) => ({ id: f.id, page: f.page, article: f.article, text: f.text }));
      })();
      fragmentCache.set(documentId, found);
    }
    return found;
  };

  const out: ReturnComparison[] = [];
  const proposed = new Set<string>();
  for (const chain of chains) {
    const entry = entryByCode.get(chain.documentCode) ?? null;
    const view = await readChainView(supabase, projectId, chain.documentCode);
    if (!view) continue;
    // A remark linked from the previous return (proposed or confirmed) has an earlier occurrence.
    const linkedTo = new Set(view.links.filter((l) => l.state !== "rejected").map((l) => l.toId));
    for (const [index, ret] of view.returns.entries()) {
      // The previous index: an index may be returned by several files.
      const previous = view.returns
        .slice(0, index)
        .reverse()
        .find((r) => r.revision !== ret.revision);
      const base: ReturnComparison = {
        returnId: ret.id,
        documentCode: chain.documentCode,
        entryId: entry?.id ?? null,
        fromIndex: previous?.revision ?? null,
        toIndex: ret.revision,
        notCompared: null,
        documentIds: null,
        candidates: [],
        counts: emptyCounts(),
      };
      const previousText = entry && previous && textOf.get(`${entry.id}|${previous.revision}`);
      const reviewedText = entry && textOf.get(`${entry.id}|${ret.revision}`);
      if (!entry) base.notCompared = "noEntry";
      else if (entry.kind === "drawing") base.notCompared = "drawing";
      else if (!previous) base.notCompared = "firstIndex";
      else if (!previousText || !reviewedText) base.notCompared = "noText";
      if (base.notCompared || !previousText || !reviewedText || !previous) {
        out.push(base);
        continue;
      }
      base.documentIds = { previous: previousText, reviewed: reviewedText };
      const blank: BlankPages = {
        previous: blankOf.get(previousText) ?? new Set(),
        reviewed: blankOf.get(reviewedText) ?? new Set(),
      };
      const [before, now, anchors, routes] = await Promise.all([
        fragmentsOf(previousText),
        fragmentsOf(reviewedText),
        // Page by page: the remarks are partitioned below by the return that holds them.
        all((from, to) =>
          supabase
            .from("comment")
            .select("id, ordinal, anchor, original_text, reviewed_document")
            .eq("document_id", ret.documentId)
            .order("ordinal")
            .order("id")
            .range(from, to),
        ),
        remarkRoutes(supabase, ret.documentId),
      ]);
      // The remarks about this return's document: the file may return other documents, and a
      // remark naming a document it does not return is held by a return without being about it.
      for (const c of anchors) {
        const route = routes.get(c.id);
        if (route?.returnId !== ret.id || !route.about) {
          base.counts.otherDocument++;
          continue;
        }
        if (linkedTo.has(c.id)) {
          base.counts.earlierOccurrence++;
          continue;
        }
        const location = locate(c.anchor as Anchor, c.original_text);
        if (!location) {
          base.counts.noLocation++;
          continue;
        }
        const { state, passage } = comparePassage(location, before, now, blank);
        if (state !== "unchanged") {
          base.counts[state]++;
          continue;
        }
        proposed.add(c.id);
        base.candidates.push({
          commentId: c.id,
          ordinal: c.ordinal,
          text: c.original_text,
          location,
          passage,
          // The first paragraph compared, for the source viewer.
          fragmentId: now.find((f) => f.text === passage[0])?.id ?? null,
          decision: decisionOf.get(c.id)?.decision ?? null,
        });
      }
      out.push(base);
    }
  }
  const stale = [...decisionOf].filter(
    ([id, d]) => d.decision === "confirmed" && !proposed.has(id),
  );
  const staleTexts =
    stale.length === 0
      ? []
      : ((
          await supabase
            .from("comment")
            .select("id, original_text")
            .in(
              "id",
              stale.map(([id]) => id),
            )
        ).data ?? []);
  const staleText = new Map(staleTexts.map((c) => [c.id, c.original_text]));
  const noLongerProposed = stale.flatMap(([commentId, d]) => {
    const e = (d.evidence ?? {}) as { documentCode?: unknown; toIndex?: unknown };
    const text = staleText.get(commentId);
    return text === undefined
      ? []
      : [
          {
            commentId,
            documentCode: typeof e.documentCode === "string" ? e.documentCode : "",
            toIndex: typeof e.toIndex === "string" ? e.toIndex : "",
            text,
            evidence: d.evidence,
          },
        ];
  });
  return { returns: out, noLongerProposed };
}

/** The evidence of a remark that is a candidate now; null when it no longer is. */
export function evidenceOf(
  comparisons: ReturnComparison[],
  commentId: string,
): NoveltyEvidence | null {
  for (const c of comparisons) {
    const candidate = c.candidates.find((x) => x.commentId === commentId);
    if (candidate && c.fromIndex && c.documentIds)
      return {
        documentCode: c.documentCode,
        fromIndex: c.fromIndex,
        toIndex: c.toIndex,
        location: candidate.location,
        documentIds: c.documentIds,
      };
  }
  return null;
}

/**
 * Records a person's decision on a candidate. A confirmation is taken only while the server still
 * proposes the remark, with the evidence the server computes (never the browser's); a rejection
 * is always recorded.
 */
export async function decideNovelty(
  supabase: Client,
  projectId: string,
  commentId: string,
  decision: NoveltyDecision,
) {
  const evidence = evidenceOf((await compareReturns(supabase, projectId)).returns, commentId);
  if (decision === "confirmed" && !evidence)
    return { error: { code: "23514", message: "not a candidate" } };
  const result = await supabase.rpc("decide_remark_novelty", {
    p_comment_id: commentId,
    p_decision: decision,
    p_evidence: (evidence ?? {}) as unknown as Json,
  });
  return { error: result.error };
}

export type ReRaised = {
  commentId: string;
  text: string;
  documentCode: string;
  partyId: string | null;
  partyName: string | null;
  raisedAsId: string;
  raisedAsText: string;
  sentAt: string;
  themeId: string | null;
  themeName: string | null;
};

/**
 * Remarks accepted at the sort for rework, sent to the design office, and linked by a person to a
 * remark of the next return: one row per remark, counted per design office.
 */
export async function reRaised(supabase: Client, projectId: string) {
  const [rows, counts] = await Promise.all([
    supabase.rpc("re_raised_remarks", { p_project_id: projectId }),
    supabase.rpc("across_index_counts", { p_project_id: projectId }),
  ]);
  for (const r of [rows, counts]) if (r.error) throw new Error(r.error.message);
  const list = rows.data ?? [];
  const ids = [...new Set(list.flatMap((r) => [r.comment_id, r.raised_as_id]))];
  const partyIds = [...new Set(list.flatMap((r) => (r.party_id ? [r.party_id] : [])))];
  const entryIds = [...new Set(list.map((r) => r.entry_id))];
  const [comments, parties, entries, themes, names] = await Promise.all([
    supabase.from("comment").select("id, original_text").in("id", ids),
    supabase.from("party").select("id, name").in("id", partyIds),
    supabase.from("register_entry").select("id, code").in("id", entryIds),
    // R37b: the confirmed theme of each re-raised remark.
    supabase
      .from("remark_theme_current")
      .select("comment_id, theme_id")
      .in(
        "comment_id",
        list.map((r) => r.comment_id),
      ),
    supabase.from("remark_theme_name").select("theme_id, name, seq").order("seq"),
  ]);
  for (const r of [comments, parties, entries, themes, names])
    if (r.error) throw new Error(r.error.message);
  const themeOf = new Map((themes.data ?? []).map((t) => [t.comment_id, t.theme_id as string]));
  const themeName = new Map<string, string>();
  for (const n of names.data ?? []) themeName.set(n.theme_id, n.name);
  const textOf = new Map((comments.data ?? []).map((c) => [c.id, c.original_text]));
  const nameOf = new Map((parties.data ?? []).map((p) => [p.id, p.name]));
  const codeOf = new Map((entries.data ?? []).map((e) => [e.id, e.code]));
  const remarks: ReRaised[] = list.map((r) => ({
    commentId: r.comment_id,
    text: textOf.get(r.comment_id) ?? "",
    documentCode: codeOf.get(r.entry_id) ?? "",
    partyId: r.party_id,
    partyName: r.party_id ? (nameOf.get(r.party_id) ?? null) : null,
    raisedAsId: r.raised_as_id,
    raisedAsText: textOf.get(r.raised_as_id) ?? "",
    sentAt: r.sent_at,
    themeId: themeOf.get(r.comment_id) ?? null,
    themeName: themeName.get(themeOf.get(r.comment_id) ?? "") ?? null,
  }));
  const perParty = new Map<
    string,
    { partyId: string | null; name: string | null; count: number }
  >();
  for (const r of remarks) {
    const key = r.partyId ?? "";
    const row = perParty.get(key) ?? { partyId: r.partyId, name: r.partyName, count: 0 };
    row.count++;
    perParty.set(key, row);
  }
  const perTheme = new Map<
    string,
    { themeId: string | null; name: string | null; count: number }
  >();
  for (const r of remarks) {
    const key = r.themeId ?? "";
    const row = perTheme.get(key) ?? { themeId: r.themeId, name: r.themeName, count: 0 };
    row.count++;
    perTheme.set(key, row);
  }
  const total = counts.data?.[0];
  return {
    remarks,
    perParty: [...perParty.values()].sort((a, b) => b.count - a.count),
    perTheme: [...perTheme.values()].sort((a, b) => b.count - a.count),
    counts: {
      newOnUnchanged: Number(total?.new_on_unchanged ?? 0),
      reRaised: Number(total?.re_raised ?? 0),
    },
  };
}
