// R87: the tender documents as priced, set against the baseline in force on a day. Both sides are
// read under the caller's own session; the differences are computed here (compare.ts), without a
// model and without the rule engine, and recorded by `record_tender_reading`, which works out the
// pairs itself and accepts a difference only within a pair a person confirmed.
import type { SupabaseClient } from "@supabase/supabase-js";
import { leadingArticle } from "../baseline-review/articles";
import type { Database, Json } from "../database.types";
import { compareRows, compareText, type Row, splitRowText, type TextFragment } from "./compare";
import { type PairCandidate, proposePair } from "./pairing";

type Client = SupabaseClient<Database>;

// Every row of a query, page by page; a failure is told by its code, never by the database's
// message (nothing of the tender file reaches a log line).
const PAGE = 1000;
type Paged<T> = PromiseLike<{ data: T[] | null; error: { code?: string } | null }>;
async function all<T>(page: (from: number, to: number) => Paged<T>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await page(from, from + PAGE - 1);
    if (error) throw new Error(`tender comparison: ${error.code ?? "read"}`);
    out.push(...(data ?? []));
    if ((data ?? []).length < PAGE) return out;
  }
}
const CHUNK = 100;
async function allIn<T>(
  ids: string[],
  page: (chunk: string[], from: number, to: number) => Paged<T>,
): Promise<T[]> {
  const out: T[] = [];
  for (let at = 0; at < ids.length; at += CHUNK) {
    const chunk = ids.slice(at, at + CHUNK);
    out.push(...(await all((from, to) => page(chunk, from, to))));
  }
  return out;
}
type PairState = Database["public"]["Enums"]["tender_pair_state"];
type FindingKind = Database["public"]["Enums"]["tender_finding_kind"];

/** Fragments cited per side of a finding; the rest is counted in its detail. */
const CITED = 5;
const PASSAGE_MAX = 4000;
const BASIS_MAX = 2000;

const today = () => new Date().toISOString().slice(0, 10);
const short = (text: string | null, max = 50) =>
  text === null ? null : [...text].slice(0, max).join("");
/** The start of a fragment, whole code points: a prefix is an exact substring. */
const passageOf = (text: string) =>
  text.length <= PASSAGE_MAX ? text : [...text].slice(0, PASSAGE_MAX).join("");

async function tenderDocuments(supabase: Client, projectId: string) {
  const pieces = await all((from, to) =>
    supabase
      .from("tender_piece")
      .select(
        "id, file_name, piece_kind, piece_index, dated_on, tender_piece_work_package(work_package_id)",
      )
      .eq("project_id", projectId)
      .eq("kind", "tender_document")
      .order("seq")
      .range(from, to),
  );
  return pieces.map((p) => ({
    id: p.id,
    fileName: p.file_name,
    pieceKind: p.piece_kind,
    index: p.piece_index,
    datedOn: p.dated_on,
    workPackageIds: p.tender_piece_work_package.map((l) => l.work_package_id),
  }));
}

async function baselineDocuments(supabase: Client, ids: string[]) {
  const docs = await allIn(ids, (chunk, from, to) =>
    supabase
      .from("document")
      .select("id, file_name, piece_kind, index_label, document_work_package(work_package_id)")
      .in("id", chunk)
      .order("id")
      .range(from, to),
  );
  return docs.map((d) => ({
    id: d.id,
    fileName: d.file_name,
    pieceKind: d.piece_kind,
    index: d.index_label,
    workPackageIds: d.document_work_package.map((l) => l.work_package_id),
  }));
}

export type TenderPairRow = {
  state: PairState;
  piece: { id: string; fileName: string; pieceKind: string | null; index: string | null } | null;
  document: { id: string; fileName: string; pieceKind: string | null; index: string | null } | null;
  /** For an undecided tender piece: the piece of the baseline the rules would set it against. */
  proposedDocumentId: string | null;
};

export type TenderFindingRow = {
  id: string;
  kind: FindingKind;
  informative: boolean;
  pieceId: string | null;
  documentId: string | null;
  detail: Record<string, Json | undefined>;
  sources: { side: "tender" | "baseline"; name: string; passage: string | null }[];
};

export type TenderComparisonView = {
  effectiveOn: string;
  /** The pairs as they stand now, at that day. */
  pairs: TenderPairRow[];
  /** The pieces of the baseline in force that day: what a tender piece can be set against. */
  candidates: { id: string; fileName: string; pieceKind: string | null; index: string | null }[];
  /** The latest reading of this pass, whatever its day. */
  reading: {
    id: string;
    effectiveOn: string;
    recordedAt: string;
    counts: Record<string, number>;
    /** The pairs are no longer those this reading saw on its day: its findings may be stale. */
    pairsChangedSince: boolean;
    findings: TenderFindingRow[];
  } | null;
};

/** The pairs at a day, with the rules' proposal for each undecided piece, and the latest reading. */
export async function readTenderComparison(
  supabase: Client,
  projectId: string,
  effectiveOn: string = today(),
): Promise<TenderComparisonView> {
  const [pairs, pieces] = await Promise.all([
    all((from, to) =>
      supabase
        .rpc("tender_pairs_at", { p_project_id: projectId, p_effective_on: effectiveOn })
        .range(from, to),
    ),
    tenderDocuments(supabase, projectId),
  ]);
  const inForce = await all((from, to) =>
    supabase
      .rpc("tender_baseline_pieces", {
        p_project_id: projectId,
        p_effective_on: effectiveOn,
        p_recorded_at: new Date().toISOString(),
      })
      .order("document_id")
      .range(from, to),
  );
  const documents = await baselineDocuments(supabase, [
    ...new Set([
      ...inForce.map((d) => d.document_id),
      ...pairs.flatMap((p) => (p.document_id ? [p.document_id] : [])),
    ]),
  ]);
  const pieceOf = new Map(pieces.map((p) => [p.id, p]));
  const documentOf = new Map(documents.map((d) => [d.id, d]));
  const inForceIds = new Set(inForce.map((d) => d.document_id));
  const candidates: (PairCandidate & { index: string | null })[] = documents
    .filter((d) => inForceIds.has(d.id))
    .map((d) => ({ documentId: d.id, ...d }));

  const latest = await supabase
    .from("tender_reading")
    .select("id, effective_on, recorded_at, counts")
    .eq("project_id", projectId)
    .eq("pass", "documents_as_priced")
    .order("seq", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (latest.error) throw new Error(`tender_reading: ${latest.error.code}`);

  // As a reading records it: while a tender piece is to decide, a signed piece nothing is set
  // against may still be its counterpart, and is not called absent from the tender file.
  const toDecide = pairs.some((p) => p.state === "undecided");
  const shown = (state: PairState): PairState =>
    state === "only_in_baseline" && toDecide ? "undecided" : state;

  let reading: TenderComparisonView["reading"] = null;
  if (latest.data) {
    const readingId = latest.data.id;
    // Told only for the day read: the pairs of another day are other pairs.
    let pairsChangedSince = false;
    if (latest.data.effective_on === effectiveOn) {
      const seen = await all((from, to) =>
        supabase
          .from("tender_reading_pair")
          .select("piece_id, document_id, state")
          .eq("reading_id", readingId)
          .order("ordinal")
          .range(from, to),
      );
      const key = (piece: string | null, document: string | null, state: PairState) =>
        `${piece}:${document}:${state}`;
      const now = pairs.map((p) => key(p.piece_id, p.document_id, shown(p.state))).sort();
      const then = seen.map((p) => key(p.piece_id, p.document_id, p.state)).sort();
      pairsChangedSince = now.length !== then.length || now.some((k, i) => k !== then[i]);
    }
    const findings = await all((from, to) =>
      supabase
        .from("tender_finding")
        .select("id, kind, informative, piece_id, document_id, detail")
        .eq("reading_id", readingId)
        .order("seq")
        .range(from, to),
    );
    const sources = await allIn(
      findings.map((f) => f.id),
      (chunk, from, to) =>
        supabase
          .from("tender_finding_source")
          .select("finding_id, ordinal, side, piece_id, document_id, passage")
          .in("finding_id", chunk)
          .order("finding_id")
          .order("ordinal")
          .range(from, to),
    );
    // A piece cited by an earlier reading may no longer be in force: named all the same.
    const missing = [
      ...new Set(
        sources.flatMap((s) =>
          s.document_id && !documentOf.has(s.document_id) ? [s.document_id] : [],
        ),
      ),
    ];
    for (const d of await baselineDocuments(supabase, missing)) documentOf.set(d.id, d);
    reading = {
      id: readingId,
      effectiveOn: latest.data.effective_on,
      recordedAt: latest.data.recorded_at,
      counts: latest.data.counts as Record<string, number>,
      pairsChangedSince,
      findings: findings.map((f) => ({
        id: f.id,
        kind: f.kind,
        informative: f.informative,
        pieceId: f.piece_id,
        documentId: f.document_id,
        detail: (f.detail ?? {}) as Record<string, Json | undefined>,
        sources: sources
          .filter((s) => s.finding_id === f.id)
          .map((s) => ({
            side: s.side,
            name:
              (s.side === "tender"
                ? pieceOf.get(s.piece_id ?? "")?.fileName
                : documentOf.get(s.document_id ?? "")?.fileName) ?? "",
            passage: s.passage,
          })),
      })),
    };
  }

  const named = <
    T extends { id: string; fileName: string; pieceKind: string | null; index: string | null },
  >(
    x: T | undefined,
  ) => (x ? { id: x.id, fileName: x.fileName, pieceKind: x.pieceKind, index: x.index } : null);
  return {
    effectiveOn,
    pairs: pairs.map((p) => {
      const piece = p.piece_id ? pieceOf.get(p.piece_id) : undefined;
      return {
        state: shown(p.state),
        piece: named(piece),
        document: named(p.document_id ? documentOf.get(p.document_id) : undefined),
        proposedDocumentId:
          p.state === "undecided" && piece ? proposePair(piece, candidates) : null,
      };
    }),
    candidates: candidates.map((c) => ({
      id: c.documentId,
      fileName: c.fileName,
      pieceKind: c.pieceKind,
      index: c.index,
    })),
    reading,
  };
}

type FindingIn = {
  kind: FindingKind;
  piece_id: string;
  document_id: string;
  ref: string;
  detail: Record<string, string | number | string[] | null>;
  sources: { side: "tender" | "baseline"; fragment_id: string; passage: string }[];
  basis: { side: "tender" | "baseline"; fragment_id: string }[];
};

const cite = (side: "tender" | "baseline", fragments: { id: string; text: string }[]) =>
  fragments.slice(0, CITED).map((f) => ({ side, fragment_id: f.id, passage: passageOf(f.text) }));
const rest = (side: "tender" | "baseline", fragments: { id: string }[]) =>
  fragments.slice(0, BASIS_MAX / 2).map((f) => ({ side, fragment_id: f.id }));

function textFindings(
  pieceId: string,
  documentId: string,
  tender: TextFragment[],
  baseline: TextFragment[],
) {
  const result = compareText(tender, baseline);
  const findings: FindingIn[] = result.differences.map((d) => ({
    kind: d.kind,
    piece_id: pieceId,
    document_id: documentId,
    ref: d.article,
    detail: {
      article: d.article,
      tender_fragments: d.tender.length,
      baseline_fragments: d.baseline.length,
    },
    sources: [...cite("tender", d.citeTender), ...cite("baseline", d.citeBaseline)],
    // What the difference rests on: every unmatched fragment; for an article that only grew
    // on one side, the fragment cited on the other.
    basis: [
      ...rest("tender", d.tender.length ? d.tender : d.citeTender),
      ...rest("baseline", d.baseline.length ? d.baseline : d.citeBaseline),
    ],
  }));
  return { findings, counts: result.counts };
}

function rowFindings(pieceId: string, documentId: string, tender: Row[], baseline: Row[]) {
  const result = compareRows(tender, baseline);
  const findings: FindingIn[] = result.differences.map((d) => {
    const mine = "tender" in d ? d.tender : null;
    const theirs = "baseline" in d ? d.baseline : null;
    const sides = [
      ...(mine ? [{ side: "tender" as const, id: mine.id, text: mine.text }] : []),
      ...(theirs ? [{ side: "baseline" as const, id: theirs.id, text: theirs.text }] : []),
    ];
    return {
      kind: d.kind,
      piece_id: pieceId,
      document_id: documentId,
      ref: d.ref,
      // A designation that differs is read on the two passages: nothing more is written of it.
      detail:
        d.kind === "row_designation_differs"
          ? {}
          : {
              ...(mine
                ? { tender_quantity: short(mine.quantity), tender_unit: short(mine.unit) }
                : {}),
              ...(theirs
                ? { baseline_quantity: short(theirs.quantity), baseline_unit: short(theirs.unit) }
                : {}),
              ...("changed" in d ? { changed: d.changed } : {}),
            },
      sources: sides.map((s) => ({ side: s.side, fragment_id: s.id, passage: passageOf(s.text) })),
      basis: sides.map((s) => ({ side: s.side, fragment_id: s.id })),
    };
  });
  return { findings, counts: result.counts };
}

export type RunTenderComparisonResult =
  | { ok: true; readingId: string }
  | { ok: false; error: "forbidden" | "pairsChanged" | "tooManyFindings" };

/**
 * Compares every confirmed pair of different pieces at a day and records the reading. A pair of
 * a workbook and a text piece, or of two drawings, has nothing to compare line by line: it stays
 * a difference between two pieces.
 */
export async function runTenderComparison(
  supabase: Client,
  projectId: string,
  effectiveOn: string = today(),
): Promise<RunTenderComparisonResult> {
  const writes = await supabase.rpc("writes_tender", { p_project_id: projectId });
  if (writes.error) throw new Error(`writes_tender: ${writes.error.code}`);
  if (writes.data !== true) return { ok: false, error: "forbidden" };
  const pairs = await all((from, to) =>
    supabase
      .rpc("tender_pairs_at", { p_project_id: projectId, p_effective_on: effectiveOn })
      .range(from, to),
  );

  const findings: FindingIn[] = [];
  const counts: Record<string, number> = {};
  const add = (more: Record<string, number>) => {
    for (const [name, n] of Object.entries(more)) {
      const key = name.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
      counts[key] = (counts[key] ?? 0) + n;
    }
  };
  add({ pairsNotCompared: 0 });
  /** The pairs compared here: the database records nothing if they are no longer its own. */
  const compared: { piece_id: string; document_id: string }[] = [];
  for (const pair of pairs) {
    if (pair.state !== "different" || !pair.piece_id || !pair.document_id) continue;
    const pieceId = pair.piece_id;
    const documentId = pair.document_id;
    compared.push({ piece_id: pieceId, document_id: documentId });
    const [tender, baseline] = await Promise.all([
      all((from, to) =>
        supabase
          .from("tender_fragment")
          .select("id, article, text, row_number, unit, quantity")
          .eq("piece_id", pieceId)
          .order("ordinal")
          .range(from, to),
      ),
      all((from, to) =>
        supabase
          .from("fragment")
          .select("id, article, text, row_number")
          .eq("document_id", documentId)
          .order("ordinal")
          .range(from, to),
      ),
    ]);
    const tenderRows = tender.length > 0 && tender.every((f) => f.row_number !== null);
    const baselineRows = baseline.length > 0 && baseline.every((f) => f.row_number !== null);
    if (tender.length === 0 || baseline.length === 0 || tenderRows !== baselineRows) {
      add({ pairsNotCompared: 1 });
      continue;
    }
    if (tenderRows) {
      const compared = rowFindings(
        pieceId,
        documentId,
        tender.map((f) => {
          const amount = [f.quantity, f.unit].filter(Boolean).join(" ");
          const designation =
            amount && f.text.endsWith(` — ${amount}`)
              ? f.text.slice(0, -(amount.length + 3))
              : f.text;
          return {
            id: f.id,
            text: f.text,
            article: f.article,
            designation,
            quantity: f.quantity,
            unit: f.unit,
          };
        }),
        baseline.map((f) => {
          const split = splitRowText(f.text);
          return {
            id: f.id,
            text: f.text,
            article: f.article ?? leadingArticle(split.designation),
            articleFromText: f.article === null,
            ...split,
          };
        }),
      );
      findings.push(...compared.findings);
      add(compared.counts);
    } else {
      const compared = textFindings(pieceId, documentId, tender, baseline);
      findings.push(...compared.findings);
      add(compared.counts);
    }
  }
  // What `record_tender_reading` checks and stores within the time a call has.
  if (findings.length > 1500) return { ok: false, error: "tooManyFindings" };

  const recorded = await supabase.rpc("record_tender_reading", {
    p_project_id: projectId,
    p_pass: "documents_as_priced",
    p_effective_on: effectiveOn,
    p_findings: findings as unknown as Json,
    p_counts: counts,
    p_compared: compared,
  });
  if (recorded.error) {
    // A code only: the database's message may name a position, never a text, and is not shown.
    console.warn(`tender: a reading was not recorded (${recorded.error.code})`);
    if (recorded.error.code === "42501") return { ok: false, error: "forbidden" };
    // A pair decided otherwise between the reading of the pairs and the recording.
    if (recorded.error.code === "AR121") return { ok: false, error: "pairsChanged" };
    // The call ran out of time: more than the database checks and stores in one reading.
    if (recorded.error.code === "57014") return { ok: false, error: "tooManyFindings" };
    throw new Error(`record_tender_reading: ${recorded.error.code}`);
  }
  return { ok: true, readingId: recorded.data };
}

export type PairDecision = Database["public"]["Enums"]["tender_pair_decision"];

/** A person's decision on one piece of the tender documents. */
export async function recordTenderPair(
  supabase: Client,
  pieceId: string,
  decision: PairDecision,
  documentId: string | null,
): Promise<{ ok: true } | { ok: false; error: "forbidden" | "notInBaseline" }> {
  const { error } = await supabase.rpc("record_tender_pair", {
    p_piece_id: pieceId,
    p_decision: decision,
    p_document_id: documentId ?? undefined,
  });
  if (!error) return { ok: true };
  if (error.code === "23514" || error.code === "22023")
    return { ok: false, error: "notInBaseline" };
  if (error.code === "42501") return { ok: false, error: "forbidden" };
  throw new Error(`record_tender_pair: ${error.code}`);
}
