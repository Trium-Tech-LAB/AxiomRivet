// `pnpm measure <project id> --tender-file` (R93, M-tender): what the tender file of a real
// project holds, what its readings found and what people made of it, as counts only. No model
// call, never a file name, a passage, an article number, a tag, a designation or an amount: kinds,
// states, counts, shares and durations. Read under the owner's row-level security, like every
// screen of the tender file (the owner always reads it; the server's own key reads none of it).
import type { Db } from "../../tests/db/helpers.ts";
import { MeasureInputError } from "./owner-session.ts";
import { all } from "./run.ts";

export type PieceFacts = {
  id: string;
  kind: string;
  page_count: number | null;
  pages_without_text: number[] | null;
  source_entry_count: number | null;
  skipped_entries: unknown;
};
export type FragmentFacts = { piece_id: string; price_state: string | null };
export type ReadingFacts = {
  id: string;
  seq: number;
  pass: string;
  counts: Record<string, unknown> | null;
};
export type ReadingPairFacts = { reading_id: string; state: string };
export type FindingFacts = {
  reading_id: string;
  pass: string;
  kind: string;
  object_key: string;
  informative: boolean;
  finding_key: string;
  created_at: string;
};
export type TriageFacts = {
  kind: string;
  object_key: string;
  finding_key: string;
  status: string;
  reason: string | null;
  decided_at: string;
  seq: number;
};
export type ItemFacts = { id: string; origin: string };
export type ItemVersionFacts = { item_id: string; seq: number; status: string };
export type RunEndFacts = { run_id: string; reason: string };
export type ScanFacts = {
  outcome: string;
  proposed: number;
  refused: number;
  input_tokens: number;
  output_tokens: number;
};
export type ComparisonFacts = { outcome: string };
export type ExchangeFacts = { model_called: boolean; status: string };

export type TenderFacts = {
  pieces: PieceFacts[];
  fragments: FragmentFacts[];
  readings: ReadingFacts[];
  pairs: ReadingPairFacts[];
  findings: FindingFacts[];
  triage: TriageFacts[];
  items: ItemFacts[];
  versions: ItemVersionFacts[];
  runs: { id: string }[];
  runEnds: RunEndFacts[];
  itemCalls: number;
  scans: ScanFacts[];
  quoteCalls: number;
  comparisons: ComparisonFacts[];
  exchanges: ExchangeFacts[];
};

type PieceCounts = {
  pieces: number;
  pages: number;
  pagesWithoutText: number;
  entries: number;
  skipped: number;
  /** Rows of the piece by the state of their price cell: whether one is written, never what. */
  priceStates: Record<string, number>;
};
type KindTriage = {
  findings: number;
  informative: number;
  inLatestReading: number;
  triaged: number;
  dismissed: number;
  watchPoint: number;
  question: number;
  reasons: Record<string, number>;
};

export type TenderCounts = {
  piecesByKind: Record<string, PieceCounts>;
  readingsByPass: Record<string, number>;
  /** R87: the pairs of the latest reading of the documents as priced, per state. */
  pairsByState: Record<string, number>;
  /** The counts each pass stored with its latest reading, by name (whole numbers only). */
  latestCounts: Record<string, Record<string, number>>;
  /**
   * R88: the rows of the pricing studies of the latest coverage reading, summed over its work
   * package groups. Of the numbered rows at the lowest level of a study that follows a contract
   * piece, those whose number found its article or row (`matched`, `null` for a reading recorded
   * before R93 stored it) and those reported without an article: the share is matched over both.
   */
  pricingRows: {
    rows: number;
    withoutNumber: number;
    otherNumbering: number;
    matched: number | null;
    withoutArticle: number;
  } | null;
  /** Per pass and kind, over every finding key of the project: its latest status. */
  triage: Record<string, KindTriage>;
  /** Median hours from a finding's first appearance to its first status set by a person. */
  medianHoursToTriage: number | null;
  /** R90: items by origin, then by their latest status. */
  items: Record<string, Record<string, number>>;
  /** R90: model runs by how they ended, and the calls and tokens of every scan. */
  runs: { runs: number; open: number; ended: Record<string, number> };
  scans: {
    calls: number;
    scans: Record<string, number>;
    proposed: number;
    refused: number;
    inputTokens: number;
    outputTokens: number;
  };
  /** R91 and R92: model calls whose tokens the database does not keep. */
  quotes: { calls: number; comparisons: Record<string, number> };
  assistant: { exchanges: number; modelCalled: number; byStatus: Record<string, number> };
};

const median = (values: number[]) => {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? (sorted[mid] as number)
    : ((sorted[mid - 1] as number) + (sorted[mid] as number)) / 2;
};
const bump = (into: Record<string, number>, key: string, by = 1) => {
  into[key] = (into[key] ?? 0) + by;
};
const wholeNumbers = (counts: Record<string, unknown> | null) => {
  const out: Record<string, number> = {};
  for (const [name, n] of Object.entries(counts ?? {}))
    if (typeof n === "number" && Number.isInteger(n) && n >= 0 && /^[a-z_]+$/.test(name))
      out[name] = n;
  return out;
};

export function countTender(facts: TenderFacts): TenderCounts {
  // --- Pieces, by kind. ---
  const kindOf = new Map(facts.pieces.map((p) => [p.id, p.kind]));
  const piecesByKind: Record<string, PieceCounts> = {};
  const pieceRow = (kind: string) => {
    piecesByKind[kind] ??= {
      pieces: 0,
      pages: 0,
      pagesWithoutText: 0,
      entries: 0,
      skipped: 0,
      priceStates: {},
    };
    return piecesByKind[kind] as PieceCounts;
  };
  for (const p of facts.pieces) {
    const row = pieceRow(p.kind);
    row.pieces++;
    row.pages += p.page_count ?? 0;
    row.pagesWithoutText += p.pages_without_text?.length ?? 0;
    row.entries += p.source_entry_count ?? 0;
    row.skipped += Array.isArray(p.skipped_entries) ? p.skipped_entries.length : 0;
  }
  for (const f of facts.fragments) {
    const kind = kindOf.get(f.piece_id);
    if (kind && f.price_state) bump(pieceRow(kind).priceStates, f.price_state);
  }

  // --- Readings: the latest one of each pass. ---
  const readingsByPass: Record<string, number> = {};
  const latest = new Map<string, ReadingFacts>();
  for (const r of facts.readings) {
    bump(readingsByPass, r.pass);
    if ((latest.get(r.pass)?.seq ?? -1) < r.seq) latest.set(r.pass, r);
  }
  const latestIds = new Set([...latest.values()].map((r) => r.id));
  const pairsByState: Record<string, number> = {};
  const priced = latest.get("documents_as_priced");
  for (const p of facts.pairs) if (p.reading_id === priced?.id) bump(pairsByState, p.state);
  const latestCounts: TenderCounts["latestCounts"] = {};
  for (const [pass, r] of latest) latestCounts[pass] = wholeNumbers(r.counts);

  const coverage = latest.get("pricing_coverage");
  let pricingRows: TenderCounts["pricingRows"] = null;
  if (coverage) {
    const c = wholeNumbers(coverage.counts);
    const rows = c.pricing_rows ?? 0;
    const withoutNumber = c.pricing_rows_without_number ?? 0;
    const otherNumbering = c.pricing_rows_other_numbering ?? 0;
    pricingRows = {
      rows,
      withoutNumber,
      otherNumbering,
      // A reading with no group compared nothing: nothing matched, and nothing is missing.
      matched: c.pricing_rows_matched ?? (c.groups === 0 ? 0 : null),
      withoutArticle: facts.findings.filter(
        (f) => f.reading_id === coverage.id && f.kind === "pricing_line_without_article",
      ).length,
    };
  }

  // --- Findings and their status, as the register states them: one key is one finding across
  // readings; its status is the latest one set on its object (kind and object key), and holds
  // only while that status was set on this very key (`tender_register`). ---
  const object = (kind: string, objectKey: string) => `${kind}\u0000${objectKey}`;
  const key = (kind: string, objectKey: string, findingKey: string) =>
    `${object(kind, objectKey)}\u0000${findingKey}`;
  const firstSeen = new Map<string, FindingFacts>();
  const current = new Set<string>();
  for (const f of facts.findings) {
    const k = key(f.kind, f.object_key, f.finding_key);
    const seen = firstSeen.get(k);
    if (!seen || f.created_at < seen.created_at) firstSeen.set(k, f);
    if (latestIds.has(f.reading_id)) current.add(k);
  }
  const latestOnObject = new Map<string, TriageFacts>();
  const firstSorted = new Map<string, TriageFacts>();
  for (const t of facts.triage) {
    const o = object(t.kind, t.object_key);
    if ((latestOnObject.get(o)?.seq ?? -1) < t.seq) latestOnObject.set(o, t);
    const k = key(t.kind, t.object_key, t.finding_key);
    if (t.status !== "to_triage" && (firstSorted.get(k)?.seq ?? Number.POSITIVE_INFINITY) > t.seq)
      firstSorted.set(k, t);
  }
  const triage: Record<string, KindTriage> = {};
  const hours: number[] = [];
  for (const [k, f] of firstSeen) {
    const name = `${f.pass}/${f.kind}`;
    triage[name] ??= {
      findings: 0,
      informative: 0,
      inLatestReading: 0,
      triaged: 0,
      dismissed: 0,
      watchPoint: 0,
      question: 0,
      reasons: {},
    };
    const row = triage[name] as KindTriage;
    row.findings++;
    if (f.informative) row.informative++;
    if (current.has(k)) row.inLatestReading++;
    const onObject = latestOnObject.get(object(f.kind, f.object_key));
    const now = onObject?.finding_key === f.finding_key ? onObject : undefined;
    if (now && now.status !== "to_triage") {
      row.triaged++;
      if (now.status === "dismissed") {
        row.dismissed++;
        bump(row.reasons, now.reason ?? "none");
      }
      if (now.status === "watch_point") row.watchPoint++;
      if (now.status === "question") row.question++;
    }
    const sorted = firstSorted.get(k);
    if (sorted) hours.push((Date.parse(sorted.decided_at) - Date.parse(f.created_at)) / 3_600_000);
  }

  // --- Offer items (R90): the latest version of each. ---
  const latestVersion = new Map<string, ItemVersionFacts>();
  for (const v of facts.versions)
    if ((latestVersion.get(v.item_id)?.seq ?? -1) < v.seq) latestVersion.set(v.item_id, v);
  const items: TenderCounts["items"] = {};
  for (const i of facts.items) {
    items[i.origin] ??= {};
    bump(items[i.origin] as Record<string, number>, latestVersion.get(i.id)?.status ?? "none");
  }

  const ended: Record<string, number> = {};
  const endedRuns = new Set<string>();
  for (const e of facts.runEnds) {
    bump(ended, e.reason);
    endedRuns.add(e.run_id);
  }
  const scans: Record<string, number> = {};
  for (const s of facts.scans) bump(scans, s.outcome);
  const comparisons: Record<string, number> = {};
  for (const c of facts.comparisons) bump(comparisons, c.outcome);
  const byStatus: Record<string, number> = {};
  for (const e of facts.exchanges) bump(byStatus, e.status);

  return {
    piecesByKind,
    readingsByPass,
    pairsByState,
    latestCounts,
    pricingRows,
    triage,
    medianHoursToTriage: median(hours),
    items,
    runs: {
      runs: facts.runs.length,
      open: facts.runs.filter((r) => !endedRuns.has(r.id)).length,
      ended,
    },
    scans: {
      calls: facts.itemCalls,
      scans,
      proposed: facts.scans.reduce((n, s) => n + s.proposed, 0),
      refused: facts.scans.reduce((n, s) => n + s.refused, 0),
      inputTokens: facts.scans.reduce((n, s) => n + Number(s.input_tokens), 0),
      outputTokens: facts.scans.reduce((n, s) => n + Number(s.output_tokens), 0),
    },
    quotes: { calls: facts.quoteCalls, comparisons },
    assistant: {
      exchanges: facts.exchanges.length,
      modelCalled: facts.exchanges.filter((e) => e.model_called).length,
      byStatus,
    },
  };
}

const share = (part: number, whole: number) => (whole === 0 ? "-" : (part / whole).toFixed(2));
const pairs = (record: Record<string, number>) =>
  Object.entries(record)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, n]) => `${k} ${n}`)
    .join(", ");

export function formatTender(counts: TenderCounts): string[] {
  const lines: string[] = [];
  const kinds = Object.entries(counts.piecesByKind).sort(([a], [b]) => a.localeCompare(b));
  if (kinds.length === 0) lines.push("tender_file: no piece yet");
  for (const [kind, p] of kinds)
    lines.push(
      `pieces ${kind}: ${p.pieces}, pages ${p.pages}, pages_without_text ${p.pagesWithoutText}, entries ${p.entries}, skipped ${p.skipped}${Object.keys(p.priceStates).length ? `, price cells ${pairs(p.priceStates)}` : ""}`,
    );
  lines.push(`readings: ${pairs(counts.readingsByPass) || "none"}`);
  lines.push(`pairs (latest documents_as_priced reading): ${pairs(counts.pairsByState) || "none"}`);
  for (const [pass, c] of Object.entries(counts.latestCounts).sort(([a], [b]) =>
    a.localeCompare(b),
  ))
    lines.push(`counts ${pass} (latest reading): ${pairs(c) || "none"}`);
  const r = counts.pricingRows;
  lines.push(
    r
      ? `pricing_rows: ${r.rows}, without_number ${r.withoutNumber}, other_numbering ${r.otherNumbering} (share ${share(r.otherNumbering, r.rows)}), without_article ${r.withoutArticle}, matched_by_number ${r.matched === null ? "- (reading older than R93: read the coverage again)" : `${r.matched} (share of matched and without_article ${share(r.matched, r.matched + r.withoutArticle)})`}`
      : "pricing_rows: no pricing coverage reading yet",
  );
  for (const [name, t] of Object.entries(counts.triage).sort(([a], [b]) => a.localeCompare(b)))
    lines.push(
      `findings ${name}: ${t.findings}${t.informative ? ` (informative ${t.informative})` : ""}, in_latest_reading ${t.inLatestReading}, triaged ${t.triaged}, dismissed ${t.dismissed} (share ${share(t.dismissed, t.triaged)}${Object.keys(t.reasons).length ? `; ${pairs(t.reasons)}` : ""}), watch_point ${t.watchPoint}, question ${t.question}`,
    );
  lines.push(
    `median_hours_to_triage: ${counts.medianHoursToTriage === null ? "-" : counts.medianHoursToTriage.toFixed(1)}`,
  );
  for (const [origin, statuses] of Object.entries(counts.items).sort(([a], [b]) =>
    a.localeCompare(b),
  ))
    lines.push(`offer_items ${origin}: ${pairs(statuses)}`);
  if (Object.keys(counts.items).length === 0) lines.push("offer_items: none");
  lines.push(
    `offer_item_runs: ${counts.runs.runs}, open ${counts.runs.open}${Object.keys(counts.runs.ended).length ? `, ended ${pairs(counts.runs.ended)}` : ""}`,
  );
  const s = counts.scans;
  lines.push(
    `offer_item_calls: ${s.calls}, scans ${pairs(s.scans) || "none"}, items_proposed ${s.proposed}, items_refused ${s.refused}, input_tokens ${s.inputTokens}, output_tokens ${s.outputTokens}`,
  );
  lines.push(
    `quote_calls: ${counts.quotes.calls} (tokens not recorded), comparisons ${pairs(counts.quotes.comparisons) || "none"}`,
  );
  const a = counts.assistant;
  lines.push(
    `assistant_exchanges: ${a.exchanges}, model_called ${a.modelCalled} (tokens not recorded)${a.exchanges ? `, ${pairs(a.byStatus)}` : ""}`,
  );
  return lines;
}

/** One read under the owner's row-level security. */
export async function tenderCounts(db: Db, projectId: string): Promise<TenderCounts> {
  const project = await db.from("project").select("id").eq("id", projectId).maybeSingle();
  if (project.error) throw new Error("project lookup failed", { cause: project.error.code });
  if (!project.data) throw new MeasureInputError("project not found");
  const reads = await db.rpc("reads_tender", { p_project_id: projectId });
  if (reads.error) throw new Error("reads_tender failed", { cause: reads.error.code });
  if (reads.data !== true)
    throw new MeasureInputError("this account does not read the tender file of the project");
  // Ordered on a unique key, so that no row is skipped or read twice across pages.
  const page = <T>(table: string, columns: string, order: string[]) =>
    all<T>((from, to) => {
      let q = db
        .from(table as "tender_piece")
        .select(columns)
        .eq("project_id", projectId);
      for (const column of order) q = q.order(column);
      return q.range(from, to) as unknown as PromiseLike<{
        data: T[] | null;
        error: { message: string } | null;
      }>;
    });
  const howMany = async (table: string) => {
    const { count, error } = await db
      .from(table as "tender_piece")
      .select("id", { count: "exact", head: true })
      .eq("project_id", projectId);
    if (error) throw new Error(`${table}: ${error.message}`);
    return count ?? 0;
  };
  const [pieces, fragments, readings, findings, triage, items, versions, runs, runEnds] =
    await Promise.all([
      page<PieceFacts>(
        "tender_piece",
        "id, kind, page_count, pages_without_text, source_entry_count, skipped_entries",
        ["seq"],
      ),
      // Rows of a sheet only: a paragraph of a document has no price cell.
      all<FragmentFacts>((from, to) =>
        db
          .from("tender_fragment")
          .select("piece_id, price_state")
          .eq("project_id", projectId)
          .not("price_state", "is", null)
          .order("id")
          .range(from, to),
      ),
      page<ReadingFacts>("tender_reading", "id, seq, pass, counts", ["seq"]),
      page<FindingFacts>(
        "tender_finding",
        "reading_id, pass, kind, object_key, informative, finding_key, created_at",
        ["seq"],
      ),
      page<TriageFacts>(
        "tender_finding_triage",
        "kind, object_key, finding_key, status, reason, decided_at, seq",
        ["seq"],
      ),
      page<ItemFacts>("tender_item", "id, origin", ["seq"]),
      page<ItemVersionFacts>("tender_item_version", "item_id, seq, status", ["seq"]),
      page<{ id: string }>("tender_item_run", "id", ["seq"]),
      page<RunEndFacts>("tender_item_run_end", "run_id, reason", ["seq"]),
    ]);
  const [scans, comparisons, exchanges, itemCalls, quoteCalls] = await Promise.all([
    page<ScanFacts>("tender_item_scan", "outcome, proposed, refused, input_tokens, output_tokens", [
      "seq",
    ]),
    page<ComparisonFacts>("tender_quote_comparison", "outcome", ["seq"]),
    page<ExchangeFacts>("tender_assistant_exchange", "model_called, status", ["seq"]),
    howMany("tender_item_call"),
    howMany("tender_quote_call"),
  ]);
  // The pairs of the latest reading of the documents as priced only.
  const priced = readings
    .filter((r) => r.pass === "documents_as_priced")
    .reduce<ReadingFacts | null>((a, r) => (a && a.seq > r.seq ? a : r), null);
  const pairs = priced
    ? await all<ReadingPairFacts>((from, to) =>
        db
          .from("tender_reading_pair")
          .select("reading_id, state")
          .eq("reading_id", priced.id)
          .order("ordinal")
          .range(from, to),
      )
    : [];
  return countTender({
    pieces,
    fragments,
    readings,
    pairs,
    findings,
    triage,
    items,
    versions,
    runs,
    runEnds,
    itemCalls,
    scans,
    quoteCalls,
    comparisons,
    exchanges,
  });
}
