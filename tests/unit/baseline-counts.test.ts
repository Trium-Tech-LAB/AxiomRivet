import { describe, expect, it } from "vitest";
import { countBaseline, formatBaseline } from "../../evals/lib/baseline-counts";

// R85: the M-baseline counts, from facts as the database returns them. Counts only.

describe("countBaseline", () => {
  const facts = {
    runs: [
      { id: "r2", seq: 2, previous_id: "r1", started_at: "2026-12-09T08:00:00Z" },
      { id: "r1", seq: 1, previous_id: null, started_at: "2026-12-08T08:00:00Z" },
    ],
    documents: [{ review_id: "r1" }, { review_id: "r1" }, { review_id: "r2" }],
    steps: [
      {
        review_id: "r1",
        state: "progress",
        pass: "requirements",
        calls: 20,
        input_tokens: 9000,
        output_tokens: 1200,
      },
      {
        review_id: "r1",
        state: "finished",
        pass: null,
        calls: 0,
        input_tokens: 0,
        output_tokens: 0,
      },
      {
        review_id: "r2",
        state: "cancelled",
        pass: null,
        calls: 0,
        input_tokens: 0,
        output_tokens: 0,
      },
    ],
    readings: [
      { review_id: "r1", pages: 12, pages_without_text: [3, 4], unreadable: null },
      { review_id: "r1", pages: null, pages_without_text: [], unreadable: "file_missing" },
    ],
    findings: [
      { review_id: "r1", kind: "tag_gap", finding_key: "k1", created_at: "2026-12-08T09:00:00Z" },
      { review_id: "r1", kind: "tag_gap", finding_key: "k2", created_at: "2026-12-08T09:00:00Z" },
      { review_id: "r2", kind: "tag_gap", finding_key: "k1", created_at: "2026-12-09T09:00:00Z" },
      {
        review_id: "r1",
        kind: "article_without_row",
        finding_key: "k3",
        created_at: "2026-12-08T09:00:00Z",
      },
    ],
    triage: [
      { finding_key: "k1", status: "question", decided_at: "2026-12-08T11:00:00Z", seq: 1 },
      { finding_key: "k1", status: "dismissed", decided_at: "2026-12-09T10:00:00Z", seq: 3 },
      { finding_key: "k3", status: "decided", decided_at: "2026-12-08T13:00:00Z", seq: 2 },
    ],
  };

  it("counts each run, and each finding key once across runs", () => {
    const counts = countBaseline(facts);
    expect(counts.runs).toEqual([
      {
        rerun: false,
        state: "finished",
        documents: 2,
        read: 1,
        unreadable: 1,
        pages: 12,
        pagesWithoutText: 2,
        calls: 20,
        inputTokens: 9000,
        outputTokens: 1200,
        findingsByKind: { tag_gap: 2, article_without_row: 1 },
      },
      {
        rerun: true,
        state: "cancelled",
        documents: 1,
        read: 0,
        unreadable: 0,
        pages: 0,
        pagesWithoutText: 0,
        calls: 0,
        inputTokens: 0,
        outputTokens: 0,
        findingsByKind: { tag_gap: 1 },
      },
    ]);
    // k1 is dismissed now (its latest triage), k2 untriaged, k3 decided.
    expect(counts.triage).toEqual({
      tag_gap: { findings: 2, triaged: 1, dismissed: 1, question: 0, decided: 0 },
      article_without_row: { findings: 1, triaged: 1, dismissed: 0, question: 0, decided: 1 },
    });
    // First triage of k1 after 2 h, of k3 after 4 h: median 3 h.
    expect(counts.medianHoursToTriage).toBe(3);
  });

  it("prints counts and kinds only", () => {
    const lines = formatBaseline(countBaseline(facts));
    expect(lines[0]).toBe(
      "run 1: finished, documents 2, read 1, unreadable 1, pages 12, pages_without_text 2, calls 20, input_tokens 9000, output_tokens 1200, article_without_row 1, tag_gap 2",
    );
    expect(lines).toContain(
      "triage tag_gap: findings 2, triaged 1, dismissed 1 (share 1.00), question 0, decided 0",
    );
    expect(lines.at(-1)).toBe("median_hours_to_triage: 3.0");
    expect(formatBaseline(countBaseline({ ...facts, runs: [], findings: [], triage: [] }))[0]).toBe(
      "baseline_review: no run yet",
    );
  });
});
