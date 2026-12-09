import { describe, expect, it } from "vitest";
import { countTender, formatTender, type TenderFacts } from "../../evals/lib/tender-counts";

// R93: the M-tender counts, from facts as the database returns them. Counts only.

const facts: TenderFacts = {
  pieces: [
    {
      id: "p1",
      kind: "pricing_study",
      page_count: null,
      pages_without_text: null,
      source_entry_count: 40,
      skipped_entries: [{ row: 2 }],
    },
    {
      id: "p2",
      kind: "tender_document",
      page_count: 12,
      pages_without_text: [3, 9],
      source_entry_count: null,
      skipped_entries: [],
    },
    {
      id: "p3",
      kind: "tender_document",
      page_count: 4,
      pages_without_text: [],
      source_entry_count: null,
      skipped_entries: null,
    },
  ],
  fragments: [
    { piece_id: "p1", price_state: "filled" },
    { piece_id: "p1", price_state: "filled" },
    { piece_id: "p1", price_state: "empty" },
    { piece_id: "p2", price_state: null },
  ],
  readings: [
    { id: "r1", seq: 1, pass: "documents_as_priced", counts: { pairs: 3 } },
    { id: "r2", seq: 2, pass: "pricing_coverage", counts: null },
    {
      id: "r3",
      seq: 3,
      pass: "pricing_coverage",
      counts: {
        pricing_rows: 40,
        pricing_rows_without_number: 6,
        pricing_rows_other_numbering: 4,
        pricing_rows_matched: 27,
        groups: 2,
        // Anything but a whole number by a plain name is never printed.
        "bad name": 1,
        note: "text",
        half: 0.5,
      },
    },
  ],
  pairs: [
    { reading_id: "r1", state: "identical" },
    { reading_id: "r1", state: "different" },
    { reading_id: "r1", state: "different" },
    { reading_id: "r0", state: "undecided" },
  ],
  findings: [
    {
      reading_id: "r1",
      pass: "documents_as_priced",
      kind: "article_changed",
      object_key: "a1",
      informative: false,
      finding_key: "k1",
      created_at: "2026-12-08T08:00:00Z",
    },
    {
      reading_id: "r2",
      pass: "pricing_coverage",
      kind: "pricing_line_without_article",
      object_key: "n:9",
      informative: true,
      finding_key: "k2",
      created_at: "2026-12-08T08:00:00Z",
    },
    {
      reading_id: "r3",
      pass: "pricing_coverage",
      kind: "pricing_line_without_article",
      object_key: "n:9",
      informative: true,
      finding_key: "k2",
      created_at: "2026-12-09T08:00:00Z",
    },
    {
      reading_id: "r3",
      pass: "pricing_coverage",
      kind: "pricing_line_without_article",
      object_key: "n:10",
      informative: true,
      finding_key: "k3",
      created_at: "2026-12-09T08:00:00Z",
    },
    {
      reading_id: "r2",
      pass: "pricing_coverage",
      kind: "article_without_pricing_line",
      object_key: "a4",
      informative: false,
      finding_key: "k4",
      created_at: "2026-12-08T08:00:00Z",
    },
    {
      reading_id: "r1",
      pass: "documents_as_priced",
      kind: "article_changed",
      object_key: "a5",
      informative: false,
      finding_key: "k5",
      created_at: "2026-12-08T08:00:00Z",
    },
    {
      reading_id: "r1",
      pass: "documents_as_priced",
      kind: "article_changed",
      object_key: "a5",
      informative: false,
      finding_key: "k5b",
      created_at: "2026-12-08T08:00:00Z",
    },
  ],
  triage: [
    // On object a5, k5 was dismissed, then k5b (its text changed) set as a watch point: the
    // register shows k5 back to triage.
    {
      kind: "article_changed",
      object_key: "a5",
      finding_key: "k5",
      status: "dismissed",
      reason: "other",
      decided_at: "2026-12-08T09:00:00Z",
      seq: 6,
    },
    {
      kind: "article_changed",
      object_key: "a5",
      finding_key: "k5b",
      status: "watch_point",
      reason: null,
      decided_at: "2026-12-08T10:00:00Z",
      seq: 7,
    },
    {
      kind: "article_changed",
      object_key: "a1",
      finding_key: "k1",
      status: "question",
      reason: null,
      decided_at: "2026-12-08T10:00:00Z",
      seq: 1,
    },
    {
      kind: "article_changed",
      object_key: "a1",
      finding_key: "k1",
      status: "dismissed",
      reason: "covered_elsewhere",
      decided_at: "2026-12-09T10:00:00Z",
      seq: 4,
    },
    {
      kind: "pricing_line_without_article",
      object_key: "n:9",
      finding_key: "k2",
      status: "to_triage",
      reason: null,
      decided_at: "2026-12-08T09:00:00Z",
      seq: 2,
    },
    {
      kind: "pricing_line_without_article",
      object_key: "n:9",
      finding_key: "k2",
      status: "watch_point",
      reason: null,
      decided_at: "2026-12-08T14:00:00Z",
      seq: 3,
    },
    // The same key on another object is another finding.
    {
      kind: "article_changed",
      object_key: "a4",
      finding_key: "k4",
      status: "dismissed",
      reason: "other",
      decided_at: "2026-12-08T09:00:00Z",
      seq: 5,
    },
  ],
  items: [
    { id: "i1", origin: "llm" },
    { id: "i2", origin: "llm" },
    { id: "i3", origin: "person" },
  ],
  versions: [
    { item_id: "i1", seq: 1, status: "proposed" },
    { item_id: "i1", seq: 4, status: "validated" },
    { item_id: "i2", seq: 2, status: "proposed" },
    { item_id: "i3", seq: 3, status: "proposed" },
    { item_id: "i3", seq: 5, status: "rejected" },
  ],
  runs: [{ id: "u1" }, { id: "u2" }],
  runEnds: [{ run_id: "u1", reason: "cap" }],
  itemCalls: 7,
  scans: [
    { outcome: "proposed", proposed: 2, refused: 1, input_tokens: 1000, output_tokens: 120 },
    { outcome: "none", proposed: 0, refused: 0, input_tokens: 800, output_tokens: 20 },
  ],
  quoteCalls: 2,
  comparisons: [{ outcome: "compared" }, { outcome: "compared" }],
  exchanges: [
    { model_called: true, status: "answered" },
    { model_called: false, status: "not_found" },
  ],
};

describe("countTender", () => {
  const counts = countTender(facts);

  it("counts pieces, pages, skipped entries and price cells by kind", () => {
    expect(counts.piecesByKind).toEqual({
      pricing_study: {
        pieces: 1,
        pages: 0,
        pagesWithoutText: 0,
        entries: 40,
        skipped: 1,
        priceStates: { filled: 2, empty: 1 },
      },
      tender_document: {
        pieces: 2,
        pages: 16,
        pagesWithoutText: 2,
        entries: 0,
        skipped: 0,
        priceStates: {},
      },
    });
  });

  it("takes the pairs and the stored counts of the latest reading of each pass", () => {
    expect(counts.readingsByPass).toEqual({ documents_as_priced: 1, pricing_coverage: 2 });
    expect(counts.pairsByState).toEqual({ identical: 1, different: 2 });
    expect(counts.latestCounts.pricing_coverage).toEqual({
      pricing_rows: 40,
      pricing_rows_without_number: 6,
      pricing_rows_other_numbering: 4,
      pricing_rows_matched: 27,
      groups: 2,
    });
    expect(counts.pricingRows).toEqual({
      rows: 40,
      withoutNumber: 6,
      otherNumbering: 4,
      matched: 27,
      withoutArticle: 2,
    });
  });

  it("counts one finding per key, with the status the register gives it and its first sorting", () => {
    // k1 dismissed; k5 back to triage since its object's latest status is k5b's watch point.
    expect(counts.triage["documents_as_priced/article_changed"]).toEqual({
      findings: 3,
      informative: 0,
      inLatestReading: 3,
      triaged: 2,
      dismissed: 1,
      watchPoint: 1,
      question: 0,
      reasons: { covered_elsewhere: 1 },
    });
    expect(counts.triage["pricing_coverage/pricing_line_without_article"]).toMatchObject({
      findings: 2,
      informative: 2,
      inLatestReading: 2,
      triaged: 1,
      watchPoint: 1,
      dismissed: 0,
    });
    // k4 of pricing_coverage was never sorted (the dismissal is on another object).
    expect(counts.triage["pricing_coverage/article_without_pricing_line"]).toMatchObject({
      findings: 1,
      inLatestReading: 0,
      triaged: 0,
    });
    // k1: 2 h to its first status; k2: 6 h, the reset to `to_triage` does not count; k5: 1 h;
    // k5b: 2 h.
    expect(counts.medianHoursToTriage).toBe(2);
  });

  it("counts items by origin and latest status, runs, calls and tokens", () => {
    expect(counts.items).toEqual({ llm: { validated: 1, proposed: 1 }, person: { rejected: 1 } });
    expect(counts.runs).toEqual({ runs: 2, open: 1, ended: { cap: 1 } });
    expect(counts.scans).toEqual({
      calls: 7,
      scans: { proposed: 1, none: 1 },
      proposed: 2,
      refused: 1,
      inputTokens: 1800,
      outputTokens: 140,
    });
    expect(counts.quotes).toEqual({ calls: 2, comparisons: { compared: 2 } });
    expect(counts.assistant).toEqual({
      exchanges: 2,
      modelCalled: 1,
      byStatus: { answered: 1, not_found: 1 },
    });
  });
});

describe("formatTender", () => {
  it("prints counts and shares only", () => {
    const lines = formatTender(countTender(facts));
    expect(lines).toContain(
      "pricing_rows: 40, without_number 6, other_numbering 4 (share 0.10), without_article 2, matched_by_number 27 (share of matched and without_article 0.93)",
    );
    expect(lines).toContain("pairs (latest documents_as_priced reading): different 2, identical 1");
    expect(lines).toContain(
      "findings documents_as_priced/article_changed: 3, in_latest_reading 3, triaged 2, dismissed 1 (share 0.50; covered_elsewhere 1), watch_point 1, question 0",
    );
    expect(lines).toContain("median_hours_to_triage: 2.0");
    expect(lines).toContain(
      "offer_item_calls: 7, scans none 1, proposed 1, items_proposed 2, items_refused 1, input_tokens 1800, output_tokens 140",
    );
    expect(lines.join("\n")).not.toMatch(/bad name|note|half/);
  });

  it("says when the coverage reading predates the count of matched rows", () => {
    const old = countTender({
      ...facts,
      readings: [{ id: "r3", seq: 3, pass: "pricing_coverage", counts: { pricing_rows: 5 } }],
    });
    expect(old.pricingRows?.matched).toBeNull();
    expect(formatTender(old)).toContain(
      "pricing_rows: 5, without_number 0, other_numbering 0 (share 0.00), without_article 2, matched_by_number - (reading older than R93: read the coverage again)",
    );
    // A reading with no group compared nothing: nothing is missing from it.
    const none = countTender({
      ...facts,
      readings: [{ id: "r9", seq: 9, pass: "pricing_coverage", counts: { groups: 0 } }],
    });
    expect(none.pricingRows).toMatchObject({ rows: 0, matched: 0, withoutArticle: 0 });
  });

  it("says when nothing was imported or read yet", () => {
    const empty = formatTender(
      countTender({
        ...facts,
        pieces: [],
        fragments: [],
        readings: [],
        pairs: [],
        findings: [],
        triage: [],
        items: [],
        versions: [],
        runs: [],
        runEnds: [],
        itemCalls: 0,
        scans: [],
        quoteCalls: 0,
        comparisons: [],
        exchanges: [],
      }),
    );
    expect(empty).toEqual([
      "tender_file: no piece yet",
      "readings: none",
      "pairs (latest documents_as_priced reading): none",
      "pricing_rows: no pricing coverage reading yet",
      "median_hours_to_triage: -",
      "offer_items: none",
      "offer_item_runs: 0, open 0",
      "offer_item_calls: 0, scans none, items_proposed 0, items_refused 0, input_tokens 0, output_tokens 0",
      "quote_calls: 0 (tokens not recorded), comparisons none",
      "assistant_exchanges: 0, model_called 0 (tokens not recorded)",
    ]);
  });
});
