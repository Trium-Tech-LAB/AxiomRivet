import { createFileRoute, Link } from "@tanstack/react-router";
import { Hint } from "@/components/Hint";
import { useT } from "@/i18n";
import { getDashboard, METRICS, type Metric } from "@/lib/dashboard/dashboard";
import { getProject } from "@/lib/projects";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_app/projects/$projectId_/dashboard")({
  validateSearch: (search: Record<string, unknown>): { metric?: Metric; key?: string } =>
    METRICS.includes(search.metric as Metric) && typeof search.key === "string"
      ? { metric: search.metric as Metric, key: search.key }
      : {},
  loader: async ({ params }) => {
    const data = { projectId: params.projectId };
    const [project, dashboard] = await Promise.all([getProject({ data }), getDashboard({ data })]);
    return { project, dashboard };
  },
  component: DashboardPage,
});

function DashboardPage() {
  const t = useT();
  const { project, dashboard } = Route.useLoaderData();
  const { metric, key } = Route.useSearch();
  /** The label of a figure: a contract signal, a state with its assurance, a workflow stage. */
  const keyLabel = (m: Metric, k: string) => {
    if (m === "remarks_by_signal")
      return k === "not_assessed"
        ? t("dashboard.notAssessed")
        : t(`assessment.contractStatus.${k as "in_scope"}`);
    if (m === "checks_by_state") {
      const [state, assurance] = k.split("/");
      const shown = state ? t(`checks.states.${state as "satisfied"}`) : "";
      return assurance && assurance !== "none"
        ? `${shown} · ${t(`checks.assurance.${assurance as "calculation"}`)}`
        : shown;
    }
    if (m === "revisions_by_stage") return t(`workflow.stages.${k as "approved"}`);
    return t("dashboard.checks");
  };
  return (
    <section className="flex max-w-5xl flex-col gap-6 px-5 pt-2 pb-10">
      <div className="flex items-center gap-2">
        <h1 className="text-[1.75rem] leading-tight font-bold tracking-tight">
          {t("dashboard.title")}
        </h1>
        {dashboard.allowed && <Hint>{t("dashboard.intro")}</Hint>}
      </div>
      {!dashboard.allowed ? (
        <p className="text-sm">{t("dashboard.forbidden")}</p>
      ) : (
        <>
          <div className="grid gap-4 md:grid-cols-2">
            {METRICS.map((m) => (
              <section
                key={m}
                aria-label={t(`dashboard.metrics.${m}`)}
                className="rounded-md border p-4"
              >
                <h2 className="mb-2 font-semibold">{t(`dashboard.metrics.${m}`)}</h2>
                <ul className="flex flex-col gap-1 text-sm">
                  {dashboard.counts
                    .filter((c) => c.metric === m)
                    .map((c) => (
                      <li key={c.key}>
                        <Link
                          to="/projects/$projectId/dashboard"
                          params={{ projectId: project.id }}
                          search={{ metric: m, key: c.key }}
                          className={cn(
                            "flex justify-between gap-4 hover:underline",
                            metric === m && key === c.key && "font-semibold",
                          )}
                          data-testid={`figure-${m}-${c.key}`}
                        >
                          <span>{keyLabel(m, c.key)}</span>
                          <span>{c.count}</span>
                        </Link>
                      </li>
                    ))}
                </ul>
              </section>
            ))}
          </div>
          {metric && key && (
            <section aria-label={t("dashboard.list")} className="rounded-md border p-4 text-sm">
              <h2 className="mb-2 font-semibold">
                {t(`dashboard.metrics.${metric}`)}: {keyLabel(metric, key)}
              </h2>
              <ul data-testid="dashboard-list">
                {dashboard.items
                  .filter((i) => i.metric === metric && i.key === key)
                  .map((i) => (
                    <li key={i.id}>
                      {i.label}
                      {i.detail && <span className="ml-2 text-muted-foreground">{i.detail}</span>}
                    </li>
                  ))}
              </ul>
            </section>
          )}
        </>
      )}
    </section>
  );
}
