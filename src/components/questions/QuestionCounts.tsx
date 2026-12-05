import { Link } from "@tanstack/react-router";
import { useT } from "@/i18n";
import { QUESTION_FILTERS, type QuestionFilter } from "@/lib/questions/state";

/** R14: a party's open and overdue questions, each count a link to the list it counts. */
export function QuestionCounts({
  projectId,
  partyId,
  counts,
}: {
  projectId: string;
  /** Omitted on the party's own screen: it reads only its own questions. */
  partyId?: string;
  counts: Record<QuestionFilter, number> | undefined;
}) {
  const t = useT();
  return (
    <p className="flex flex-wrap gap-x-2 text-sm" data-testid="question-counts">
      <span className="font-medium">{t("questions.title")}</span>
      {QUESTION_FILTERS.map((state) => (
        <Link
          key={state}
          to="/projects/$projectId/questions"
          params={{ projectId }}
          search={{ party: partyId, state }}
          className={
            state === "overdue" && counts?.overdue ? "text-late underline" : "text-link underline"
          }
          data-testid={`count-${state}`}
        >
          {t.plural(`questions.${state}Count`, counts?.[state] ?? 0)}
        </Link>
      ))}
    </p>
  );
}
