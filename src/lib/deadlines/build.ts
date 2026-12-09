// R46 (step 65 of docs/PLAN-v3.md): one person's deadlines across every project they read. Pure.
// The lines are exactly those of that person's steering lists (R41) for the figures that carry a
// date to meet, its alerts, and its overdue questions (R14), each naming its project. No figure is
// aggregated into a score.

import type { Alert, Figure, Item, ItemKind } from "../steering/build";

/** The steering figures that are deadlines: what is late or due soon. */
export const DEADLINE_FIGURES = [
  "documents_late",
  "remarks_overdue",
  "remarks_due_soon",
  "interfaces_overdue",
  "pm_questions_overdue",
  "supplies_to_order_soon",
] as const satisfies readonly Figure[];
export type DeadlineFigure = (typeof DEADLINE_FIGURES)[number];

/** What a line comes from: one of those figures, an alert of its kind, or an overdue question. */
export type DeadlineSource =
  | { figure: DeadlineFigure }
  | { alert: Alert["alert"] }
  | { question: "overdue" };

export type DeadlineLine = {
  projectId: string;
  projectName: string;
  source: DeadlineSource;
  kind: ItemKind | "question";
  id: string;
  label: string;
  on: string | null;
  detail: string | null;
};

export type QuestionIn = { id: string; number: number; partyName: string; dueOn: string };

/** The lines of one project, in the order of the figures, then the alerts, then the questions. */
export function projectDeadlines(
  project: { id: string; name: string },
  lists: Record<DeadlineFigure, Item[]> | null,
  alerts: Alert[],
  overdueQuestions: QuestionIn[],
): DeadlineLine[] {
  const base = { projectId: project.id, projectName: project.name };
  const of = (i: Item) => ({ kind: i.kind, id: i.id, label: i.label, on: i.on, detail: i.detail });
  return [
    ...(lists
      ? DEADLINE_FIGURES.flatMap((figure) =>
          lists[figure].map((i): DeadlineLine => ({ ...base, source: { figure }, ...of(i) })),
        )
      : []),
    ...alerts.map((a): DeadlineLine => ({ ...base, source: { alert: a.alert }, ...of(a) })),
    ...overdueQuestions.map(
      (q): DeadlineLine => ({
        ...base,
        source: { question: "overdue" },
        kind: "question",
        id: q.id,
        label: `#${q.number} ${q.partyName}`,
        on: q.dueOn,
        detail: null,
      }),
    ),
  ];
}
