// R14: the status of a question and the counts per party, shared by the server (which reads) and
// the screens (which filter). A count and its list use the same predicate, so they cannot differ.

export type QuestionSide = "contractor" | "party";
export type QuestionStatus = "open" | "answered" | "closed";
export const QUESTION_FILTERS = ["open", "overdue"] as const;
export type QuestionFilter = (typeof QUESTION_FILTERS)[number];

/** The status recorded by people: closed, else answered, else open. */
export const statusOf = (events: { status: QuestionStatus }[]): QuestionStatus =>
  events.some((e) => e.status === "closed")
    ? "closed"
    : events.some((e) => e.status === "answered")
      ? "answered"
      : "open";

/** Open and due before `today` (yyyy-mm-dd in Paris): an answered question is never overdue. */
export const isOverdue = (status: QuestionStatus, dueOn: string, today: string) =>
  status === "open" && dueOn < today;

type Counted = { partyId: string; status: QuestionStatus; overdue: boolean };

export const inFilter = (q: Counted, filter: QuestionFilter | undefined) =>
  filter === undefined || (filter === "open" ? q.status === "open" : q.overdue);

/** The questions of a party in a filter (every party when `partyId` is undefined). */
export const filterQuestions = <Q extends Counted>(
  questions: Q[],
  partyId: string | undefined,
  filter: QuestionFilter | undefined,
) =>
  questions.filter((q) => (partyId === undefined || q.partyId === partyId) && inFilter(q, filter));

/** Open and overdue questions per party, from the same list the screens show. */
export function countQuestions(questions: Counted[]) {
  const counts: Record<string, Record<QuestionFilter, number>> = {};
  for (const q of questions) {
    const party = counts[q.partyId] ?? { open: 0, overdue: 0 };
    counts[q.partyId] = party;
    for (const f of QUESTION_FILTERS) if (inFilter(q, f)) party[f] += 1;
  }
  return counts;
}
