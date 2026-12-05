import { describe, expect, it } from "vitest";
import type { Question } from "@/lib/questions/questions.server";
import {
  countQuestions,
  filterQuestions,
  isOverdue,
  QUESTION_FILTERS,
  type QuestionStatus,
  statusOf,
} from "@/lib/questions/state";
import { parisToday } from "@/lib/register/rank";

// R14: the status of a question is the latest recorded by a person; overdue is open and due before
// today in Paris; the counts of each party equal the lists the screen filters.

describe("a question's status", () => {
  it("is open until answered, and closed once closed, answered or not", () => {
    expect(statusOf([])).toBe("open");
    expect(statusOf([{ status: "answered" }])).toBe("answered");
    expect(statusOf([{ status: "answered" }, { status: "closed" }])).toBe("closed");
    expect(statusOf([{ status: "closed" }])).toBe("closed");
  });

  it("is overdue only while open, from the day after its due date in Paris", () => {
    expect(isOverdue("open", "2026-12-04", "2026-12-05")).toBe(true);
    expect(isOverdue("open", "2026-12-05", "2026-12-05")).toBe(false);
    expect(isOverdue("answered", "2026-12-01", "2026-12-05")).toBe(false);
    expect(isOverdue("closed", "2026-12-01", "2026-12-05")).toBe(false);
    // 23:30 UTC on 31 December is already 1 January in Paris: a question due on the 31st is late.
    const today = parisToday(new Date("2026-12-31T23:30:00Z"));
    expect(today).toBe("2027-01-01");
    expect(isOverdue("open", "2026-12-31", today)).toBe(true);
  });
});

describe("the counts per party", () => {
  const q = (partyId: string, status: QuestionStatus, dueOn: string) =>
    ({ partyId, status, overdue: isOverdue(status, dueOn, "2026-12-05") }) as Question;
  const questions = [
    q("x", "open", "2026-12-01"),
    q("x", "open", "2026-12-05"),
    q("x", "answered", "2026-12-01"),
    q("x", "closed", "2026-12-01"),
    q("y", "open", "2026-12-04"),
  ];

  it("equal the lists the screen shows for each party and filter", () => {
    const counts = countQuestions(questions);
    expect(counts).toEqual({ x: { open: 2, overdue: 1 }, y: { open: 1, overdue: 1 } });
    for (const party of ["x", "y"])
      for (const filter of QUESTION_FILTERS)
        expect(counts[party]?.[filter]).toBe(filterQuestions(questions, party, filter).length);
    expect(filterQuestions(questions, undefined, undefined)).toHaveLength(5);
    expect(filterQuestions(questions, "x", undefined)).toHaveLength(4);
  });
});
