import { createFileRoute } from "@tanstack/react-router";
import { ItemLink } from "@/components/steering/ItemLink";
import { Badge } from "@/components/ui/badge";
import { useT } from "@/i18n";
import { DEADLINE_FIGURES, type DeadlineLine } from "@/lib/deadlines/build";
import { getDeadlines } from "@/lib/deadlines/deadlines";
import { ALERTS } from "@/lib/steering/build";

export const Route = createFileRoute("/_app/deadlines")({
  loader: () => getDeadlines(),
  component: DeadlinesPage,
});

type Section = { key: string; title: string; lines: DeadlineLine[] };

/**
 * R46: one person's deadlines across every project they read, in the steering view's order:
 * late and due figures, then alerts, then overdue questions. Each line names its project and
 * opens its item. No score.
 */
function DeadlinesPage() {
  const t = useT();
  const { lines } = Route.useLoaderData();
  const sections: Section[] = [
    ...DEADLINE_FIGURES.map((figure) => ({
      key: figure,
      title: t(`deadlines.figures.${figure}`),
      lines: lines.filter((l) => "figure" in l.source && l.source.figure === figure),
    })),
    ...ALERTS.map((alert) => ({
      key: `alert-${alert}`,
      title: `${t("deadlines.alert")} · ${t(`steering.alerts.kinds.${alert}`)}`,
      lines: lines.filter((l) => "alert" in l.source && l.source.alert === alert),
    })),
    {
      key: "questions",
      title: t("deadlines.questionsOverdue"),
      lines: lines.filter((l) => "question" in l.source),
    },
    // R91: only an account that reads the tender file is given such a line.
    {
      key: "quotes",
      title: t("deadlines.quotesValidity"),
      lines: lines.filter((l) => "quote" in l.source),
    },
  ].filter((s) => s.lines.length > 0);
  return (
    <section className="flex max-w-5xl flex-col gap-6 px-5 pt-2 pb-10">
      <div className="flex flex-col gap-1">
        <h1 className="text-[1.75rem] leading-tight font-bold tracking-tight">
          {t("deadlines.title")}
        </h1>
        <p className="text-sm text-muted-foreground">{t("deadlines.intro")}</p>
      </div>
      {sections.length === 0 ? (
        <p className="text-sm text-muted-foreground" data-testid="deadlines-none">
          {t("deadlines.none")}
        </p>
      ) : (
        sections.map((s) => (
          <section
            key={s.key}
            aria-label={s.title}
            className="flex flex-col gap-2"
            data-testid={`deadlines-${s.key}`}
          >
            <h2 className="font-semibold">
              {s.title} <span className="text-muted-foreground tabular-nums">{s.lines.length}</span>
            </h2>
            <ul className="flex flex-col divide-y rounded-xl border text-sm">
              {s.lines.map((l) => (
                <li
                  key={`${l.projectId}-${l.kind}-${l.id}`}
                  className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-3 py-2"
                  data-testid="deadline"
                >
                  <Badge variant="outline">{l.projectName}</Badge>
                  <ItemLink item={l} projectId={l.projectId}>
                    {l.label}
                  </ItemLink>
                  {"quote" in l.source && (
                    <span className="text-muted-foreground">{t("deadlines.quoteValidUntil")}</span>
                  )}
                  {l.on && <span className="text-muted-foreground tabular-nums">{l.on}</span>}
                  {l.detail && <span className="text-muted-foreground">{l.detail}</span>}
                </li>
              ))}
            </ul>
          </section>
        ))
      )}
    </section>
  );
}
