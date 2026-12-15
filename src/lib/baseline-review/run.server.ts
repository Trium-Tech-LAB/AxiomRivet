// R79 to R84: a review run advanced one bounded batch at a time, with the caller's own rights.
//
// Each call claims the run's lease (a token per claim), does one bounded unit of the pass in
// order, writes what it computed through the server's own client for the caller (findings,
// readings, counters: never forgeable by a member), and releases the lease. The screen calls it
// again while it stays open; a closed screen pauses the run, and any authorized member resumes it.

import type { SupabaseClient } from "@supabase/supabase-js";
import { readCalculationNote } from "../calc-note/read";
import { type EngineOutcome, EngineUnavailable, runEngine } from "../checks/engine.server";
import { checkWithLean, leanInputFor } from "../checks/lean.server";
import { combine, engineRequest, type Snapshot } from "../checks/run.server";
import type { Database, Json } from "../database.types";
import { proposeInterfaces } from "../interfaces/propose.server";
import { CallCapError, type ModelClient, NoProviderError } from "../llm";
import { withPdf } from "../pdf-document";
import { REQUIREMENT_PROMPT_VERSION } from "../requirements/prompt";
import { proposeRequirements } from "../requirements/propose.server";
import { findTags, tagRegex } from "../tags/pattern";
import { readDrawingTags } from "../tags/read.server";
import { all, allIn, currentPattern } from "../tags/tags.server";
import { type ArticleFragment, compareArticles, type DpgfRow } from "./articles";
import { compareCitedIndices } from "./indices";
import { comparePieceList, type ListLine, type Piece } from "./piece-list";
import { pieceReferences } from "./references.server";
import { MODEL_PASSES, PASS_ORDER, type PieceKind, type ReviewPass } from "./review";
import { roomRowsNotBalanced, sheetTables, type TableCheck, tableChecks } from "./tables";
import { findDifferingValues, type StatedRequirement } from "./values";

type Client = SupabaseClient<Database>;
type FindingKind = Database["public"]["Enums"]["review_finding_kind"];

/** What one call does at most, so that a call stays within a request's time. */
export const BATCH = { readings: 4, tableDocuments: 1, calls: 20 } as const;
const LEASE_SECONDS = 240;

export type ModelResolver = (
  task: "requirement_extraction" | "interface_proposal",
) => Promise<ModelClient>;

export type AdvanceResult =
  | {
      ok: true;
      pass: ReviewPass | null;
      finished: boolean;
      /** The run waits at this pass for a person: more calls, or skipping what remains. */
      waiting?: "run_cap";
    }
  | { ok: false; error: "busy" | "closed" | "forbidden" };

type Run = {
  id: string;
  project_id: string;
  effective_on: string;
  passes: ReviewPass[];
  call_cap: number;
  piece_list_id: string | null;
};

type Step = Database["public"]["Tables"]["baseline_review_step"]["Row"];
type RunDocument = { document_id: string; sha256: string; piece_kind: PieceKind };

const must = <T>(r: { data: T; error: { message: string } | null }): NonNullable<T> => {
  if (r.error) throw new Error(r.error.message);
  if (r.data === null || r.data === undefined) throw new Error("no row returned");
  return r.data as NonNullable<T>;
};

/** A write whose answer is empty (void, or null for a finding already recorded). */
const written = <T>(r: { data: T; error: { message: string } | null }): T => {
  if (r.error) throw new Error(r.error.message);
  return r.data;
};

/** The pass a run is at: the first chosen one, in order, without a `done` step. */
export function currentPass(passes: readonly ReviewPass[], steps: Pick<Step, "pass" | "state">[]) {
  const done = new Set(steps.filter((s) => s.state === "done").map((s) => s.pass));
  return PASS_ORDER.find((p) => passes.includes(p) && !done.has(p)) ?? null;
}

/** Calls made and calls allowed: the run's cap plus every extension. */
export function callBudget(callCap: number, steps: Pick<Step, "calls" | "extra_calls">[]) {
  const used = steps.reduce((n, s) => n + s.calls, 0);
  const cap = callCap + steps.reduce((n, s) => n + s.extra_calls, 0);
  return { used, cap, left: Math.max(0, cap - used) };
}

/** Pages of a PDF and the ones without a text layer (fewer than 20 visible characters). */
export async function pdfPages(bytes: Uint8Array): Promise<{ pages: number; empty: number[] }> {
  return withPdf(bytes, async (pdf) => {
    const empty: number[] = [];
    for (let n = 1; n <= pdf.numPages; n++) {
      const content = await (await pdf.getPage(n)).getTextContent();
      const chars = (content.items as { str?: string }[])
        .map((i) => i.str ?? "")
        .join("")
        .replace(/\s+/g, "").length;
      if (chars < 20) empty.push(n);
    }
    return { pages: pdf.numPages, empty };
  });
}

const isPdf = (b: Uint8Array) => b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46;

/** The first line of a text, cut to 200 characters: always an exact substring. */
const headLine = (text: string) => (text.split("\n").find((l) => l.trim()) ?? text).slice(0, 200);

/** The line of a text holding `needle`, cut around it, an exact substring. */
function lineWith(text: string, needle: string): string {
  const at = text.indexOf(needle);
  if (at < 0) return headLine(text);
  const start = text.lastIndexOf("\n", at) + 1;
  const end = text.indexOf("\n", at);
  const line = text.slice(start, end < 0 ? undefined : end);
  if (line.length <= 300) return line;
  const from = Math.max(start, at - 100);
  return text.slice(from, Math.min(from + 300, end < 0 ? text.length : end));
}

class Writer {
  /** Keys written by this advance, so that two objects written alike never collapse into one. */
  private used = new Map<string, number>();

  constructor(
    private service: Client,
    private actor: string,
    private reviewId: string,
    private token: string,
  ) {}

  /** Renews the lease; throws when it was lost, so that no further call is made under it. */
  async renew() {
    written(await this.service.rpc("renew_review_lease", this.base));
  }

  private get base() {
    return { p_actor_id: this.actor, p_review_id: this.reviewId, p_token: this.token };
  }

  async finding(
    kind: FindingKind,
    objectKey: string,
    workPackageId: string | null,
    detail: Record<string, unknown>,
    sources: { document_id: string; fragment_id?: string; passage?: string }[],
    counterparts: string[] = [],
    packages: string[] = [],
  ) {
    if (sources.length === 0) return null;
    // The same object written twice in one advance (two tables with the same header and label)
    // is two findings: the second takes its rank, so that every gap counted is listed.
    const base = `${kind}|${objectKey.slice(0, 290)}`;
    const n = (this.used.get(base) ?? 0) + 1;
    this.used.set(base, n);
    const key = n === 1 ? objectKey.slice(0, 290) : `${objectKey.slice(0, 290)} #${n}`;
    // Null only when an advance that stopped before its step is replayed: the finding is there.
    return written(
      await this.service.rpc("record_baseline_finding", {
        ...this.base,
        p_kind: kind,
        p_object_key: key,
        p_work_package_id: workPackageId as string,
        p_detail: detail as Json,
        p_sources: sources.slice(0, 50) as Json,
        p_counterparts: counterparts,
        p_packages: [...new Set(packages)],
      }),
    );
  }

  async step(
    pass: ReviewPass | null,
    state: "progress" | "done" | "stopped" | "finished",
    extra: {
      reason?: string;
      calls?: number;
      inputTokens?: number;
      outputTokens?: number;
      counts?: Record<string, unknown>;
    } = {},
  ) {
    written(
      await this.service.rpc("record_review_step", {
        ...this.base,
        p_pass: (pass ?? null) as ReviewPass,
        p_state: state,
        p_reason: (extra.reason ?? null) as string,
        p_calls: extra.calls ?? 0,
        p_input_tokens: extra.inputTokens ?? 0,
        p_output_tokens: extra.outputTokens ?? 0,
        p_counts: (extra.counts ?? {}) as Json,
      }),
    );
  }

  async reading(row: {
    documentId: string;
    pages: number | null;
    empty: number[];
    fragments: number;
    rowsRead: number | null;
    rowsSkipped: number | null;
    unreadable: string | null;
    tags: { tag: string; page: number }[] | null;
  }) {
    written(
      await this.service.rpc("record_review_reading", {
        ...this.base,
        p_document_id: row.documentId,
        p_pages: row.pages as number,
        p_pages_without_text: row.empty,
        p_fragments: row.fragments,
        p_rows_read: row.rowsRead as number,
        p_rows_skipped: row.rowsSkipped as number,
        p_unreadable: row.unreadable as string,
        p_tags: row.tags as Json,
      }),
    );
  }
}

type Context = {
  user: Client;
  writer: Writer;
  run: Run;
  documents: RunDocument[];
  steps: Step[];
  resolveModel: ModelResolver;
  /** A person chose to leave what remains of a pass stopped at the run's cap. */
  skip: boolean;
};

/**
 * The model as the passes see it: every call first renews the run's lease (a lost lease stops the
 * batch before the call) and is counted here, so that the calls made are recorded even when the
 * batch ends on an error.
 */
export function metered(model: ModelClient, renew: () => Promise<void>) {
  const meter = { calls: 0, inputTokens: 0, outputTokens: 0 };
  const proxy = new Proxy(model, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver);
      if (typeof value !== "function") return value;
      return async (...args: unknown[]) => {
        await renew();
        meter.calls++;
        const answer = await value.apply(target, args);
        const usage = (answer as { usage?: { inputTokens?: number; outputTokens?: number } })
          ?.usage;
        meter.inputTokens += usage?.inputTokens ?? 0;
        meter.outputTokens += usage?.outputTokens ?? 0;
        return answer;
      };
    },
  });
  return { model: proxy, meter };
}

/** The last step of a pass, when it stopped at the run's cap and nothing was added since. */
function waitingAtCap(steps: Step[], pass: ReviewPass) {
  const last = steps.at(-1);
  return last?.pass === pass && last.state === "stopped" && last.reason === "run_cap";
}

type PassOutcome =
  | { done: true; counts?: Record<string, unknown>; reason?: string }
  | { done: false; counts?: Record<string, unknown>; waiting?: "run_cap" };

async function fragmentsOf(user: Client, documentIds: string[]) {
  return allIn(documentIds, (chunk, from, to) =>
    user
      .from("live_fragment")
      .select("id, document_id, ordinal, article, section_path, page, sheet, row_number, text")
      .in("document_id", chunk)
      .order("document_id")
      .order("ordinal")
      .order("part")
      .range(from, to),
  );
}

/** The pieces, with the number and index a person recorded on each (R43) where there is one. */
async function documentsOf(user: Client, documentIds: string[]) {
  const [docs, refs] = await Promise.all([
    rawDocumentsOf(user, documentIds),
    pieceReferences(user, documentIds),
  ]);
  return docs.map((d) => {
    const ref = refs.get(d.id);
    return { ...d, number: ref?.number ?? null, index_label: ref?.index ?? d.index_label };
  });
}

async function rawDocumentsOf(user: Client, documentIds: string[]) {
  return allIn(documentIds, (chunk, from, to) =>
    user
      .from("document")
      .select(
        "id, file_name, piece_kind, index_label, storage_path, language, source_entry_count, skipped_entries",
      )
      .in("id", chunk)
      .order("id")
      .range(from, to),
  );
}

async function packageLinks(user: Client, documentIds: string[]) {
  const links = await allIn(documentIds, (chunk, from, to) =>
    user
      .from("document_work_package")
      .select("document_id, work_package_id")
      .in("document_id", chunk)
      .order("id")
      .range(from, to),
  );
  const of = new Map<string, string[]>();
  for (const l of links)
    of.set(l.document_id, [...(of.get(l.document_id) ?? []), l.work_package_id]);
  return of;
}

async function download(user: Client, path: string | null): Promise<Uint8Array | null> {
  if (!path) return null;
  const file = await user.storage.from("documents").download(path);
  if (file.error || !file.data) return null;
  return new Uint8Array(await file.data.arrayBuffer());
}

// R79: what was read of each piece; a drawing's tags on its text layer, never the OCR.
async function readingPass(ctx: Context): Promise<PassOutcome> {
  const read = await all((from, to) =>
    ctx.user
      .from("baseline_review_reading")
      .select("document_id")
      .eq("review_id", ctx.run.id)
      .order("document_id")
      .range(from, to),
  );
  const done = new Set(read.map((r) => r.document_id));
  const todo = ctx.documents.filter((d) => !done.has(d.document_id)).slice(0, BATCH.readings);
  if (todo.length === 0) return { done: true };
  const docs = await documentsOf(
    ctx.user,
    todo.map((d) => d.document_id),
  );
  const pattern = todo.some((d) => d.piece_kind === "drawing")
    ? await currentPattern(ctx.user, ctx.run.project_id)
    : null;
  for (const doc of docs) {
    const count = await ctx.user
      .from("live_fragment")
      .select("id", { count: "exact", head: true })
      .eq("document_id", doc.id);
    const fragments = count.count ?? 0;
    const row = {
      documentId: doc.id,
      pages: null as number | null,
      empty: [] as number[],
      fragments,
      rowsRead: null as number | null,
      rowsSkipped: null as number | null,
      unreadable: null as string | null,
      tags: null as { tag: string; page: number }[] | null,
    };
    if (doc.piece_kind === "dpgf") {
      row.rowsRead = fragments;
      row.rowsSkipped = Array.isArray(doc.skipped_entries) ? doc.skipped_entries.length : 0;
    } else {
      const bytes = await download(ctx.user, doc.storage_path);
      if (!bytes) row.unreadable = "file_missing";
      else if (isPdf(bytes)) {
        try {
          const pages = await pdfPages(bytes);
          row.pages = pages.pages;
          row.empty = pages.empty;
          if (doc.piece_kind === "drawing" && pattern) {
            // No OCR in a review: the budget is already spent, so a page without a text layer is
            // listed, never sent to it.
            const tags = await readDrawingTags(bytes, pattern, { mode: "auto", budgetMs: -1 });
            row.tags = tags.occurrences.map((o) => ({ tag: o.tag, page: o.page }));
          }
        } catch {
          row.unreadable = "format_refused";
        }
      }
    }
    await ctx.writer.reading(row);
  }
  return { done: false };
}

// R80, pass 1.
async function pieceListPass(ctx: Context): Promise<PassOutcome> {
  if (!ctx.run.piece_list_id) return { done: true, reason: "nothing_to_do", counts: { noList: 1 } };
  const listId = ctx.run.piece_list_id;
  const [list, lines, matches] = await Promise.all([
    ctx.user
      .from("piece_list")
      .select("citation_fragment_id, citation_passage")
      .eq("id", listId)
      .single(),
    all((from, to) =>
      ctx.user
        .from("piece_list_line")
        .select("rank, title, piece_kind, index_label, dated_on")
        .eq("list_id", listId)
        .order("rank")
        .range(from, to),
    ),
    // Append-only: every correction counts, so the whole history, in order, page by page.
    all((from, to) =>
      ctx.user
        .from("piece_list_match")
        .select("rank, document_id, seq")
        .eq("list_id", listId)
        .order("seq")
        .range(from, to),
    ),
  ]);
  const { citation_fragment_id: citationId, citation_passage: citation } = must(list);
  const latest = new Map<number, string | null>();
  for (const m of matches) latest.set(m.rank, m.document_id);
  const docs = await documentsOf(
    ctx.user,
    ctx.documents.map((d) => d.document_id),
  );
  // A change order postdates the list it would amend: never "not listed".
  const pieces: Piece[] = docs
    .filter((d) => d.piece_kind !== "change_order")
    .map((d) => ({
      documentId: d.id,
      fileName: d.file_name,
      pieceKind: d.piece_kind as PieceKind,
      indexLabel: d.index_label,
    }));
  const listLines: ListLine[] = lines.map((l) => ({
    rank: l.rank,
    title: l.title,
    pieceKind: l.piece_kind,
    indexLabel: l.index_label,
    datedOn: l.dated_on,
    match: latest.has(l.rank) ? (latest.get(l.rank) ?? null) : undefined,
  }));
  // The clause stating the list, when its piece is in the run: the list's own side.
  let citationDocument: string | null = null;
  if (citationId) {
    const row = await ctx.user
      .from("fragment")
      .select("document_id")
      .eq("id", citationId)
      .maybeSingle();
    if (row.error) throw new Error(row.error.message);
    citationDocument = row.data?.document_id ?? null;
  }
  const { gaps, ambiguousLines } = comparePieceList(listLines, pieces, citationDocument);
  const listSource =
    citationId &&
    citation &&
    citationDocument &&
    ctx.documents.some((d) => d.document_id === citationDocument)
      ? [{ document_id: citationDocument, fragment_id: citationId, passage: citation }]
      : [];
  let uncited = 0;
  for (const gap of gaps) {
    if (gap.kind === "piece_not_received") {
      if (listSource.length === 0) {
        uncited++;
        continue;
      }
      await ctx.writer.finding(
        gap.kind,
        `line:${gap.line.title}`,
        null,
        {
          title: gap.line.title,
          rank: gap.line.rank,
          pieceKind: gap.line.pieceKind,
          byPerson: gap.byPerson,
        },
        listSource,
        pieces.filter((p) => p.pieceKind === gap.line.pieceKind).map((p) => p.documentId),
      );
    } else if (gap.kind === "piece_not_listed") {
      await ctx.writer.finding(
        gap.kind,
        `piece:${gap.piece.fileName}`,
        null,
        { fileName: gap.piece.fileName, pieceKind: gap.piece.pieceKind },
        [{ document_id: gap.piece.documentId }, ...listSource],
      );
    } else {
      await ctx.writer.finding(
        gap.kind,
        `line:${gap.line.title}|${gap.piece.fileName}`,
        null,
        {
          title: gap.line.title,
          fileName: gap.piece.fileName,
          listedIndex: gap.line.indexLabel,
          indexInForce: gap.piece.indexLabel,
          byPerson: gap.byPerson,
        },
        [...listSource, { document_id: gap.piece.documentId }],
      );
    }
  }
  return { done: true, counts: { lines: listLines.length, ambiguousLines, uncited } };
}

async function packageCodes(user: Client, projectId: string) {
  const rows = must(await user.from("work_package").select("id, code").eq("project_id", projectId));
  return new Map(rows.map((w) => [w.id, w.code]));
}

// R80, pass 2.
async function articlesPass(ctx: Context): Promise<PassOutcome> {
  const docs = ctx.documents.filter((d) => d.piece_kind === "cctp" || d.piece_kind === "dpgf");
  const ids = docs.map((d) => d.document_id);
  const [fragments, links, codes] = await Promise.all([
    fragmentsOf(ctx.user, ids),
    packageLinks(ctx.user, ids),
    packageCodes(ctx.user, ctx.run.project_id),
  ]);
  const groups = new Map<string, { cctp: string[]; dpgf: string[] }>();
  for (const d of docs)
    for (const wp of links.get(d.document_id) ?? ["common"]) {
      const g = groups.get(wp) ?? { cctp: [], dpgf: [] };
      (d.piece_kind === "cctp" ? g.cctp : g.dpgf).push(d.document_id);
      groups.set(wp, g);
    }
  const totals: Record<string, number> = {
    leafArticles: 0,
    generalArticles: 0,
    articlesWithoutNumber: 0,
    rows: 0,
    rowsWithoutNumber: 0,
    dpgfWithoutNumbers: 0,
    groups: 0,
  };
  for (const [wp, g] of groups) {
    if (g.cctp.length === 0 || g.dpgf.length === 0) continue;
    totals.groups = (totals.groups ?? 0) + 1;
    const cctp: ArticleFragment[] = fragments
      .filter((f) => g.cctp.includes(f.document_id))
      .map((f) => ({
        fragmentId: f.id,
        documentId: f.document_id,
        article: f.article,
        title: f.section_path.at(-1) ?? headLine(f.text),
        text: f.text,
      }));
    const dpgf: DpgfRow[] = fragments
      .filter((f) => g.dpgf.includes(f.document_id))
      .map((f) => ({
        fragmentId: f.id,
        documentId: f.document_id,
        article: f.article,
        text: f.text,
        sheet: f.sheet,
        rowNumber: f.row_number,
      }));
    const result = compareArticles(cctp, dpgf);
    for (const [k, v] of Object.entries(result.counts)) totals[k] = (totals[k] ?? 0) + v;
    if (result.dpgfWithoutNumbers) totals.dpgfWithoutNumbers = (totals.dpgfWithoutNumbers ?? 0) + 1;
    const code = wp === "common" ? "common" : (codes.get(wp) ?? wp);
    const wpId = wp === "common" ? null : wp;
    for (const gap of result.gaps) {
      if (gap.kind === "article_without_row")
        await ctx.writer.finding(
          gap.kind,
          `${code}|${gap.article}`,
          wpId,
          { article: gap.article, title: gap.source.title },
          [
            {
              document_id: gap.source.documentId,
              fragment_id: gap.source.fragmentId,
              passage: headLine(gap.source.text),
            },
          ],
          g.dpgf,
        );
      else
        await ctx.writer.finding(
          gap.kind,
          `${code}|row ${gap.article}`,
          wpId,
          { article: gap.article, sheet: gap.source.sheet, row: gap.source.rowNumber },
          [
            {
              document_id: gap.source.documentId,
              fragment_id: gap.source.fragmentId,
              passage: headLine(gap.source.text),
            },
          ],
          g.cctp,
        );
    }
  }
  return { done: true, counts: totals };
}

// R80, pass 3: tags on the drawings of the run against the equipment schedules and the DPGF of
// the run. A works planning (kind `schedule`) lists no equipment: it is not read here.
async function tagsPass(ctx: Context): Promise<PassOutcome> {
  const pattern = await currentPattern(ctx.user, ctx.run.project_id);
  if (!pattern) return { done: true, reason: "nothing_to_do", counts: { noPattern: 1 } };
  const regex = tagRegex(pattern);
  const listingIds = ctx.documents
    .filter((d) => d.piece_kind === "equipment_schedule" || d.piece_kind === "dpgf")
    .map((d) => d.document_id);
  const drawingIds = ctx.documents
    .filter((d) => d.piece_kind === "drawing")
    .map((d) => d.document_id);
  const [fragments, readings, links, codes] = await Promise.all([
    fragmentsOf(ctx.user, listingIds),
    allIn(drawingIds, (chunk, from, to) =>
      ctx.user
        .from("baseline_review_reading")
        .select("document_id, tags")
        .eq("review_id", ctx.run.id)
        .in("document_id", chunk)
        .order("document_id")
        .range(from, to),
    ),
    packageLinks(ctx.user, [...listingIds, ...drawingIds]),
    packageCodes(ctx.user, ctx.run.project_id),
  ]);
  const listed = new Map<string, { documentId: string; fragmentId: string; text: string }[]>();
  for (const f of fragments)
    for (const m of findTags(f.text, pattern, regex))
      if (!(listed.get(m.tag) ?? []).some((l) => l.fragmentId === f.id))
        listed.set(m.tag, [
          ...(listed.get(m.tag) ?? []),
          { documentId: f.document_id, fragmentId: f.id, text: f.text },
        ]);
  const onDrawings = new Map<string, { documentId: string; pages: number[] }[]>();
  for (const r of readings)
    for (const t of (r.tags as { tag: string; page: number }[] | null) ?? []) {
      const list = onDrawings.get(t.tag) ?? [];
      const at = list.find((x) => x.documentId === r.document_id);
      if (at) at.pages.push(t.page);
      else list.push({ documentId: r.document_id, pages: [t.page] });
      onDrawings.set(t.tag, list);
    }
  const counts = {
    listed: listed.size,
    onDrawings: onDrawings.size,
    drawingsRead: readings.filter((r) => r.tags !== null).length,
  };
  // Without listings, every tag on a drawing would be "extra": nothing to compare.
  if (listed.size === 0 || counts.drawingsRead === 0)
    return { done: true, reason: "nothing_to_do", counts };
  const wpOf = (documentId: string) => {
    const wps = links.get(documentId) ?? [];
    return wps.length === 1 ? (wps[0] ?? null) : null;
  };
  for (const [tag, where] of listed) {
    if (onDrawings.has(tag)) continue;
    await ctx.writer.finding(
      "tag_gap",
      `missing:${tag}`,
      wpOf(where[0]?.documentId ?? ""),
      { tag, side: "listed_not_drawn" },
      where.map((w) => ({
        document_id: w.documentId,
        fragment_id: w.fragmentId,
        passage: lineWith(w.text, tag),
      })),
      drawingIds,
      where.flatMap((w) => links.get(w.documentId) ?? []),
    );
  }
  for (const [tag, where] of onDrawings) {
    if (listed.has(tag)) continue;
    const wp = wpOf(where[0]?.documentId ?? "");
    await ctx.writer.finding(
      "tag_gap",
      `extra:${tag}`,
      wp,
      {
        tag,
        side: "drawn_not_listed",
        pages: where.map((w) => ({ documentId: w.documentId, pages: w.pages.slice(0, 20) })),
        workPackage: wp ? codes.get(wp) : null,
      },
      where.map((w) => ({ document_id: w.documentId })),
      listingIds,
      where.flatMap((w) => links.get(w.documentId) ?? []),
    );
  }
  return { done: true, counts };
}

// R80, pass 4.
async function indicesPass(ctx: Context): Promise<PassOutcome> {
  const ids = ctx.documents.map((d) => d.document_id);
  const [docs, fragments] = await Promise.all([
    documentsOf(ctx.user, ids),
    fragmentsOf(ctx.user, ids),
  ]);
  const gaps = compareCitedIndices(
    docs.map((d) => ({
      documentId: d.id,
      fileName: d.file_name,
      indexLabel: d.index_label,
      number: d.number,
    })),
    fragments.map((f) => ({ fragmentId: f.id, documentId: f.document_id, text: f.text })),
  );
  for (const g of gaps)
    await ctx.writer.finding(
      "index_cited_differs",
      `${g.code}|${g.cited}`,
      null,
      { code: g.code, cited: g.cited, inForce: g.inForce, fileName: g.piece.fileName },
      [
        {
          document_id: g.fragment.documentId,
          fragment_id: g.fragment.fragmentId,
          passage: g.passage,
        },
        { document_id: g.piece.documentId },
      ],
    );
  return { done: true, counts: { citations: gaps.length } };
}

type RequirementRow = {
  id: string;
  requirement_id: string;
  seq: number;
  status: string;
  fragment_id: string | null;
  passage: string;
  quantity_kind: string | null;
  comparator: string | null;
  threshold: string | null;
  unit: string | null;
  tolerance: string | null;
  requirement: { fragment_id: string; work_package_id: string | null };
};

/** The latest version of each requirement on a fragment of the run, proposed or validated. */
async function runRequirements(ctx: Context) {
  const rows = (await all((from, to) =>
    ctx.user
      .from("requirement_version")
      .select(
        "id, requirement_id, seq, status, fragment_id, passage, quantity_kind, comparator, threshold, unit, tolerance, requirement!inner(fragment_id, work_package_id)",
      )
      .eq("project_id", ctx.run.project_id)
      .order("seq")
      .range(from, to),
  )) as RequirementRow[];
  const fragmentIds = [...new Set(rows.map((r) => r.fragment_id ?? r.requirement.fragment_id))];
  const fragments = await allIn(fragmentIds, (chunk, from, to) =>
    ctx.user
      .from("fragment")
      .select("id, document_id, article, text")
      .in("id", chunk)
      .order("id")
      .range(from, to),
  );
  const fragment = new Map(fragments.map((f) => [f.id, f]));
  const kind = new Map(ctx.documents.map((d) => [d.document_id, d.piece_kind]));
  // The latest version read on a piece of this run: an amendment by a change order outside the
  // baseline at the run's date leaves the reading it would amend in force.
  const inRun = (r: RequirementRow) => {
    const f = fragment.get(r.fragment_id ?? r.requirement.fragment_id);
    return f !== undefined && kind.has(f.document_id);
  };
  const latest = new Map<string, RequirementRow>();
  for (const r of rows) if (inRun(r)) latest.set(r.requirement_id, r);
  return [...latest.values()].flatMap((r) => {
    const f = fragment.get(r.fragment_id ?? r.requirement.fragment_id);
    if (!f) return [];
    if (r.status !== "proposed" && r.status !== "validated") return [];
    if (!r.quantity_kind || !r.comparator || !r.threshold || !r.unit) return [];
    return [{ row: r, fragment: f, pieceKind: kind.get(f.document_id) as string }];
  });
}

/**
 * The fragments the model passes read: of the pieces other than drawings, a common piece (no
 * package) with the chosen packages, a linked one only for them.
 */
export async function modelScope(
  user: Client,
  documents: { document_id: string; piece_kind: PieceKind }[],
  packages: string[],
) {
  const ids = documents.filter((d) => d.piece_kind !== "drawing").map((d) => d.document_id);
  const links = await packageLinks(user, ids);
  const inScope = ids.filter((id) => {
    const wps = links.get(id) ?? [];
    return wps.length === 0 || wps.some((w) => packages.includes(w));
  });
  return fragmentsOf(user, inScope);
}

/** What remains for a model pass, without a call: the passes' own selection, run with no budget. */
export async function remainingCalls(
  user: Client,
  projectId: string,
  pass: "requirements" | "interfaces",
  fragmentIds: Set<string>,
  documentIds: ReadonlySet<string>,
) {
  const stand = { model: "none" } as unknown as ModelClient;
  const run =
    pass === "requirements"
      ? await proposeRequirements(user, stand, projectId, { fragmentIds, limit: 0 })
      : await proposeInterfaces(user, stand, projectId, { fragmentIds, limit: 0, documentIds });
  return run.remaining;
}

// R81: the requirement proposals of step 20 over the run's fragments in the chosen packages.
async function modelPass(ctx: Context, pass: "requirements" | "interfaces"): Promise<PassOutcome> {
  const budget = callBudget(ctx.run.call_cap, ctx.steps);
  const packages = must(
    await ctx.user
      .from("baseline_review_package")
      .select("work_package_id")
      .eq("review_id", ctx.run.id),
  ).map((p) => p.work_package_id);
  const fragments = await modelScope(ctx.user, ctx.documents, packages);
  const fragmentIds = new Set(fragments.map((f) => f.id));
  if (pass === "requirements") await reuseIdenticalText(ctx, fragments);
  if (budget.left === 0) {
    const probe = await runModelPass(ctx, pass, fragmentIds, 0, null);
    if (probe.remaining === 0) return { done: true };
    // At the cap the run waits for a person: more calls (an extension), or leaving the rest.
    if (ctx.skip)
      return {
        done: true,
        reason: "left_by_person",
        counts: { remaining: probe.remaining, stopped: "left_by_person" },
      };
    if (!waitingAtCap(ctx.steps, pass))
      await ctx.writer.step(pass, "stopped", {
        reason: "run_cap",
        counts: { remaining: probe.remaining },
      });
    return { done: false, waiting: "run_cap" };
  }
  let model: ModelClient;
  try {
    model = await ctx.resolveModel(
      pass === "requirements" ? "requirement_extraction" : "interface_proposal",
    );
  } catch (error) {
    if (!(error instanceof NoProviderError)) throw error;
    await ctx.writer.step(pass, "stopped", { reason: "no_provider" });
    return { done: true, counts: { stopped: "no_provider" } };
  }
  const { model: counted, meter } = metered(model, () => ctx.writer.renew());
  let result: Awaited<ReturnType<typeof runModelPass>> | null = null;
  let failure: unknown = null;
  try {
    result = await runModelPass(
      ctx,
      pass,
      fragmentIds,
      Math.min(BATCH.calls, budget.left),
      counted,
    );
  } catch (error) {
    failure = error;
  }
  // The calls made are recorded whatever ended the batch.
  await ctx.writer.step(pass, "progress", {
    calls: meter.calls,
    inputTokens: meter.inputTokens,
    outputTokens: meter.outputTokens,
    counts: result
      ? { proposed: result.proposed, examined: result.examined, refused: result.refused.length }
      : { interrupted: 1 },
  });
  if (failure) {
    if (!(failure instanceof CallCapError)) throw failure;
    await ctx.writer.step(pass, "stopped", { reason: "call_cap" });
    return { done: true, counts: { stopped: "call_cap" } };
  }
  if (!result) return { done: true };
  // A call the model failed is never counted as read: when nothing else remains, or when no call
  // of the batch got an answer, the pass stops on it, said so on the reading sheet, rather than
  // finishing as if every fragment had been examined.
  const failed = result.refused.filter((r) => r.reason === "model_error").length;
  if (failed > 0 && (result.remaining === 0 || result.examined === 0)) {
    await ctx.writer.step(pass, "stopped", {
      reason: "model_error",
      counts: { failed, remaining: result.remaining },
    });
    return { done: true, counts: { failed, remaining: result.remaining, stopped: "model_error" } };
  }
  if (result.remaining === 0) return { done: true };
  if (meter.calls === 0) {
    // Calls were allowed and none was made with work left: what remains may not be sent to the
    // model (a deployment's switch on standards, R17); nothing more will come of this pass.
    await ctx.writer.step(pass, "stopped", {
      reason: "not_sent",
      counts: { remaining: result.remaining },
    });
    return { done: true, counts: { remaining: result.remaining, stopped: "not_sent" } };
  }
  return { done: false };
}

async function runModelPass(
  ctx: Context,
  pass: "requirements" | "interfaces",
  fragmentIds: Set<string>,
  limit: number,
  model: ModelClient | null,
) {
  // With no call allowed, no model is touched: the run only counts what remains.
  const stand = model ?? ({ model: "none" } as unknown as ModelClient);
  return pass === "requirements"
    ? proposeRequirements(ctx.user, stand, ctx.run.project_id, { fragmentIds, limit })
    : proposeInterfaces(ctx.user, stand, ctx.run.project_id, {
        fragmentIds,
        limit,
        documentIds: new Set(ctx.documents.map((d) => d.document_id)),
      });
}

/**
 * R84: a fragment whose text an earlier fragment already had, examined under the same prompt
 * version, takes that answer without a call: none, or the same proposal on its own fragment.
 */
async function reuseIdenticalText(ctx: Context, fragments: { id: string; text: string }[]) {
  const [scans, requirements] = await Promise.all([
    all((from, to) =>
      ctx.user
        .from("requirement_scan")
        .select("fragment_id, model, outcome")
        .eq("project_id", ctx.run.project_id)
        .eq("prompt_version", REQUIREMENT_PROMPT_VERSION)
        .order("fragment_id")
        .range(from, to),
    ),
    all((from, to) =>
      ctx.user
        .from("requirement")
        .select("id, fragment_id")
        .eq("project_id", ctx.run.project_id)
        .order("id")
        .range(from, to),
    ),
  ]);
  const scanned = new Map(scans.map((s) => [s.fragment_id, s]));
  const withRequirement = new Map(requirements.map((r) => [r.fragment_id, r.id]));
  const todo = fragments.filter((f) => !scanned.has(f.id) && !withRequirement.has(f.id));
  if (todo.length === 0) return;
  const earlierIds = [...scanned.keys()].filter((id) => !fragmentIds(fragments).has(id));
  const earlier = await allIn(earlierIds, (chunk, from, to) =>
    ctx.user.from("fragment").select("id, text").in("id", chunk).order("id").range(from, to),
  );
  const byText = new Map<string, string>();
  for (const e of earlier) if (!byText.has(e.text)) byText.set(e.text, e.id);
  for (const f of todo) {
    const sourceId = byText.get(f.text);
    const scan = sourceId ? scanned.get(sourceId) : undefined;
    if (!sourceId || !scan) continue;
    if (scan.outcome === "proposed") {
      const requirementId = withRequirement.get(sourceId);
      if (!requirementId) continue;
      const first = must(
        await ctx.user
          .from("requirement_version")
          .select(
            "text, passage, quantity_kind, comparator, threshold, unit, model, prompt_version, origin",
          )
          .eq("requirement_id", requirementId)
          .order("seq")
          .limit(1)
          .single(),
      );
      if (first.origin !== "llm" || !first.passage) continue;
      const proposed = await ctx.user.rpc("propose_requirement", {
        p_fragment_id: f.id,
        p_text: first.text,
        p_passage: first.passage,
        p_origin: "llm",
        p_model: first.model as string,
        p_prompt_version: first.prompt_version as string,
        ...(first.quantity_kind && {
          p_quantity_kind: first.quantity_kind,
          p_comparator: first.comparator as Database["public"]["Enums"]["comparator"],
          p_threshold: first.threshold as string,
          p_unit: first.unit as string,
        }),
      });
      if (proposed.error) continue;
    } else if (scan.outcome !== "no_requirement") continue;
    const marked = await ctx.user.rpc("mark_fragment_examined", {
      p_fragment_id: f.id,
      p_model: scan.model,
      p_prompt_version: REQUIREMENT_PROMPT_VERSION,
      p_outcome: scan.outcome,
    });
    if (marked.error) throw new Error(marked.error.message);
  }
}

const fragmentIds = (fragments: { id: string }[]) => new Set(fragments.map((f) => f.id));

// R81: values that differ between pieces, found here.
async function differingPass(ctx: Context): Promise<PassOutcome> {
  const reqs = await runRequirements(ctx);
  const [links, codes] = await Promise.all([
    packageLinks(
      ctx.user,
      ctx.documents.map((d) => d.document_id),
    ),
    packageCodes(ctx.user, ctx.run.project_id),
  ]);
  const stated: StatedRequirement[] = reqs.map(({ row, fragment, pieceKind }) => {
    const wps = links.get(fragment.document_id) ?? [];
    return {
      versionId: row.id,
      requirementId: row.requirement_id,
      fragmentId: fragment.id,
      documentId: fragment.document_id,
      pieceKind,
      workPackageId:
        row.requirement.work_package_id ?? (wps.length === 1 ? (wps[0] ?? null) : null),
      article: fragment.article,
      passage: row.passage,
      status: row.status as "proposed" | "validated",
      quantityKind: row.quantity_kind as string,
      comparator: row.comparator as string,
      threshold: row.threshold as string,
      unit: row.unit as string,
    };
  });
  const found = findDifferingValues(stated);
  for (const d of found)
    await ctx.writer.finding(
      "differing_values",
      `${d.object.replace(/^art:[^:]+:/, `art:${d.workPackageId ? (codes.get(d.workPackageId) ?? "") : "common"}:`)}|${d.quantityKind}|${d.comparator}`,
      d.workPackageId,
      {
        quantityKind: d.quantityKind,
        comparator: d.comparator,
        sides: d.sides.map((s) => ({
          versionId: s.versionId,
          requirementId: s.requirementId,
          status: s.status,
          threshold: s.threshold,
          unit: s.unit,
        })),
      },
      d.sides.map((s) => ({
        document_id: s.documentId,
        fragment_id: s.fragmentId,
        passage: s.passage,
      })),
      [],
      stated.flatMap((x) =>
        x.workPackageId && d.sides.some((s) => s.versionId === x.versionId)
          ? [x.workPackageId]
          : [],
      ),
    );
  return { done: true, counts: { requirements: stated.length, pairs: found.length } };
}

// R81: the interface flags of R38, from items a person validated, on pieces of the run.
async function interfaceFlags(ctx: Context): Promise<Record<string, unknown>> {
  const documents = ctx.documents.map((d) => d.document_id);
  const flags = (await all((from, to) =>
    ctx.user
      .rpc("interface_flags", { p_project_id: ctx.run.project_id, p_documents: documents })
      .range(from, to),
  )) as unknown as {
    item_id: string;
    flag: string;
    citations: { documentId: string; fragmentId: string; passage: string }[];
  }[];
  const itemIds = [
    ...new Set(flags.filter((f) => f.flag === "gap" || f.flag === "overlap").map((f) => f.item_id)),
  ];
  const versions = await allIn(itemIds, (chunk, from, to) =>
    ctx.user
      .from("interface_item_version")
      .select("item_id, subject, side_a_work_package_id, side_b_work_package_id, seq")
      .in("item_id", chunk)
      .order("seq")
      .range(from, to),
  );
  const subject = new Map<string, { subject: string; sideA: string; sideB: string }>();
  for (const v of versions)
    subject.set(v.item_id, {
      subject: v.subject,
      sideA: v.side_a_work_package_id,
      sideB: v.side_b_work_package_id,
    });
  const inRun = new Set(ctx.documents.map((d) => d.document_id));
  let recorded = 0;
  for (const f of flags) {
    if (f.flag !== "gap" && f.flag !== "overlap") continue;
    // The citations of the item's current version, on pieces in force that the run read.
    const sources = (f.citations ?? [])
      .filter((c) => inRun.has(c.documentId))
      .map((c) => ({ document_id: c.documentId, fragment_id: c.fragmentId, passage: c.passage }));
    const s = subject.get(f.item_id);
    if (!s || sources.length === 0) continue;
    await ctx.writer.finding(
      f.flag === "gap" ? "interface_gap" : "interface_overlap",
      `${s.sideA}|${s.sideB}|${s.subject}`,
      null,
      { itemId: f.item_id, subject: s.subject, sideA: s.sideA, sideB: s.sideB },
      sources,
      [],
      [s.sideA, s.sideB],
    );
    recorded++;
  }
  return { flags: recorded };
}

// R82: the arithmetic of the project manager's own tables; possible gaps only.
async function tablesPass(ctx: Context): Promise<PassOutcome> {
  const handled = new Set(
    ctx.steps
      .filter((s) => s.pass === "tables" && s.state === "progress")
      .map((s) => (s.counts as { documentId?: string }).documentId),
  );
  const next = ctx.documents.find(
    (d) =>
      (d.piece_kind === "equipment_schedule" || d.piece_kind === "technical_note") &&
      !handled.has(d.document_id),
  );
  if (!next) {
    // The pass's totals on its done step: what the screen shows, counts only.
    const totals: Record<string, number> = { documents: handled.size };
    for (const s of ctx.steps)
      if (s.pass === "tables" && s.state === "progress")
        for (const [k, v] of Object.entries(s.counts as Record<string, unknown>))
          if (typeof v === "number") totals[k] = (totals[k] ?? 0) + v;
    return { done: true, counts: totals };
  }
  const [doc] = await documentsOf(ctx.user, [next.document_id]);
  const counts = {
    documentId: next.document_id,
    checks: 0,
    gaps: 0,
    noGap: 0,
    notVerifiable: 0,
    engineUnavailable: 0,
    uncited: 0,
    unread: 0,
    roomRows: 0,
  };
  const bytes = doc ? await download(ctx.user, doc.storage_path) : null;
  let reading: Awaited<ReturnType<typeof readCalculationNote>> | null = null;
  try {
    reading = bytes
      ? await readCalculationNote(bytes, { language: doc?.language === "english" ? "en" : "fr" })
      : null;
  } catch {
    reading = null;
  }
  if (!reading) {
    counts.unread = 1;
    await ctx.writer.step("tables", "progress", { counts });
    return { done: false };
  }
  const links = await packageLinks(ctx.user, [next.document_id]);
  const wps = links.get(next.document_id) ?? [];
  const wp = wps.length === 1 ? (wps[0] ?? null) : null;
  // The piece by its number where a person recorded one (R43), stable from one index to the next,
  // so that a rerun on the new index finds the same objects (R84).
  let piece = doc?.number ?? doc?.file_name ?? next.document_id;
  if (doc && !doc.number) {
    // Two pieces of the run under one file name (two packages' "schedule.xlsx"): the content's
    // digest tells them apart, so that neither one's findings hide the other's.
    const named = must(
      await ctx.user
        .from("document")
        .select("id")
        .eq("project_id", ctx.run.project_id)
        .eq("file_name", doc.file_name)
        .limit(1000),
    );
    const inRun = new Set(ctx.documents.map((d) => d.document_id));
    if (named.filter((d) => inRun.has(d.id)).length > 1)
      piece = `${doc.file_name}@${next.sha256.slice(0, 12)}`;
  }
  const stored = await fragmentsOf(ctx.user, [next.document_id]);
  const checks = tableChecks(reading.values, reading.unreadable, sheetTables(reading.fragments));
  counts.checks = checks.length;
  counts.roomRows = roomRowsNotBalanced(reading.values);
  for (const check of checks) {
    const cites = check.cites.flatMap((v) => {
      // The value with its row's label when they stand close together ("Total ... 300 m3/h"),
      // else the value as written: an exact passage of the stored fragment either way.
      const text = reading?.fragments[v.fragment]?.text ?? "";
      const start = v.label ? text.lastIndexOf(v.label, v.offset) : -1;
      const row =
        start >= 0 && v.offset - start <= 200
          ? text.slice(start, v.offset + v.passage.length)
          : v.passage;
      // The stored fragment at the value's own place: the reader's ordinal, else its sheet row or
      // page; a passage found elsewhere is evidence only when no other fragment holds it.
      const read = reading?.fragments[v.fragment];
      const atPlace = (f: (typeof stored)[number]) =>
        f.ordinal === v.fragment ||
        (read?.sheet !== undefined && f.sheet === read.sheet && f.row_number === read.rowNumber) ||
        (read?.page != null && read.sheet === undefined && f.page === read.page);
      const pick = (needle: string) => {
        const holding = stored.filter((f) => f.text.includes(needle));
        return holding.find(atPlace) ?? (holding.length === 1 ? holding[0] : undefined);
      };
      const at = pick(row) ?? pick(v.passage);
      if (!at) return [];
      const passage = at.text.includes(row) ? row : v.passage;
      return [
        { document_id: next.document_id, fragment_id: at.id, passage: passage.slice(0, 4000) },
      ];
    });
    if (cites.length < check.cites.length) {
      counts.uncited++;
      continue;
    }
    const outcome = await evaluate(check);
    if (outcome === "no_gap") counts.noGap++;
    else if (outcome === "not_verifiable") counts.notVerifiable++;
    else if (outcome === "unavailable") counts.engineUnavailable++;
    else {
      counts.gaps++;
      await ctx.writer.finding(
        check.kind,
        `${piece}|${check.object}`,
        wp,
        {
          rule: check.rule,
          inputs: check.inputs,
          threshold: check.requirement,
          assurance: outcome.assurance,
          computed: outcome.computed,
          notValidated: true,
        },
        dedupe(cites),
        [],
        wps,
      );
    }
  }
  await ctx.writer.step("tables", "progress", { counts });
  return { done: false };
}

const dedupe = <T extends { fragment_id: string; passage: string }>(list: T[]) =>
  list.filter(
    (s, i) =>
      list.findIndex((o) => o.fragment_id === s.fragment_id && o.passage === s.passage) === i,
  );

/**
 * One check on values nobody validated: the engine, then Lean on a gap only. A result that finds
 * no gap is only counted (R82); a gap Lean could not refute keeps the assurance `calculation`.
 */
async function evaluate(
  check: TableCheck,
): Promise<
  "no_gap" | "not_verifiable" | "unavailable" | { assurance: string; computed: string | null }
> {
  const snapshot: Snapshot = {
    check_id: "baseline-review",
    rule: check.rule,
    requirement: {
      comparator: check.requirement.comparator,
      threshold: check.requirement.threshold,
      unit: check.requirement.unit,
      ...(check.requirement.tolerance && { tolerance: check.requirement.tolerance }),
    },
    inputs: check.inputs.map((i, n) => ({
      id: String(n),
      name: i.name,
      value: i.value,
      unit: i.unit,
    })),
  };
  const request = engineRequest(snapshot);
  let engine: EngineOutcome;
  try {
    engine = await runEngine(request);
  } catch (error) {
    if (error instanceof EngineUnavailable) return "unavailable";
    throw error;
  }
  if (engine.state === "satisfied") return "no_gap";
  if (engine.state !== "violated") return "not_verifiable";
  const input = leanInputFor(request, engine);
  const combined = combine(engine, input ? await checkWithLean(input) : null);
  return {
    assurance: combined.assurance === "formal_proof" ? "formal_proof" : "calculation",
    computed: engine.computed?.decimal ?? engine.value?.decimal ?? null,
  };
}

/** One bounded unit of the run, under a lease the caller claims and releases here. */
export async function advanceReview(
  user: Client,
  service: Client,
  userId: string,
  reviewId: string,
  resolveModel: ModelResolver,
  options: { skip?: boolean } = {},
): Promise<AdvanceResult> {
  const claimed = await user.rpc("claim_review_lease", {
    p_review_id: reviewId,
    p_seconds: LEASE_SECONDS,
  });
  if (claimed.error?.code === "AR091") return { ok: false, error: "busy" };
  if (claimed.error?.code === "AR092") return { ok: false, error: "closed" };
  if (claimed.error?.code === "42501") return { ok: false, error: "forbidden" };
  if (claimed.error) throw new Error(claimed.error.message);
  const token = claimed.data;
  const writer = new Writer(service, userId, reviewId, token);
  // A heartbeat for the batch's long calls; a lost lease surfaces at the next write or call.
  const heartbeat = setInterval(() => {
    writer.renew().catch(() => {});
  }, 60_000);
  try {
    const [run, documents, steps] = await Promise.all([
      user
        .from("baseline_review")
        .select("id, project_id, effective_on, passes, call_cap, piece_list_id")
        .eq("id", reviewId)
        .single(),
      all((from, to) =>
        user
          .from("baseline_review_document")
          .select("document_id, sha256, piece_kind")
          .eq("review_id", reviewId)
          .order("document_id")
          .range(from, to),
      ),
      all((from, to) =>
        user
          .from("baseline_review_step")
          .select("*")
          .eq("review_id", reviewId)
          .order("seq")
          .range(from, to),
      ),
    ]);
    const ctx: Context = {
      user,
      writer,
      run: must(run) as Run,
      documents: documents as RunDocument[],
      steps,
      resolveModel,
      skip: options.skip === true,
    };
    const pass = currentPass(ctx.run.passes, steps);
    if (!pass) {
      await ctx.writer.step(null, "finished");
      return { ok: true, pass: null, finished: true };
    }
    let outcome: PassOutcome;
    switch (pass) {
      case "reading":
        outcome = await readingPass(ctx);
        break;
      case "piece_list":
        outcome = await pieceListPass(ctx);
        break;
      case "cctp_dpgf":
        outcome = await articlesPass(ctx);
        break;
      case "tags":
        outcome = await tagsPass(ctx);
        break;
      case "indices":
        outcome = await indicesPass(ctx);
        break;
      case "tables":
        outcome = await tablesPass(ctx);
        break;
      case "requirements":
        outcome = await modelPass(ctx, "requirements");
        break;
      case "differing_values":
        outcome = await differingPass(ctx);
        break;
      case "interfaces": {
        outcome = await modelPass(ctx, "interfaces");
        if (outcome.done)
          outcome = { ...outcome, counts: { ...outcome.counts, ...(await interfaceFlags(ctx)) } };
        break;
      }
    }
    if (outcome.done)
      await ctx.writer.step(pass, "done", {
        ...(outcome.reason && { reason: outcome.reason }),
        ...(outcome.counts && { counts: outcome.counts }),
      });
    if (!outcome.done && outcome.waiting)
      return { ok: true, pass, finished: false, waiting: outcome.waiting };
    return { ok: true, pass, finished: false };
  } finally {
    clearInterval(heartbeat);
    await user.rpc("release_review_lease", { p_review_id: reviewId, p_token: token });
  }
}

export { MODEL_PASSES };
