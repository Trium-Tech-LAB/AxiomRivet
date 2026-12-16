import { createFileRoute, Link, useHydrated } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { FeedbackButton } from "@/components/feedback/FeedbackButton";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useLocale, useT } from "@/i18n";
import type { ApartReturn, LateReturn } from "@/lib/late-returns/build";
import { exportLateReturnsFn, getLateReturns } from "@/lib/late-returns/late-returns";
import { getProject } from "@/lib/projects";

// R95: the indices whose return by the project manager is overdue, in days, with the review
// duration used and its source; apart, those that await their return with no duration to judge
// them by. Exported for the chase. The tool counts days and states no liability.
export const Route = createFileRoute("/_app/projects/$projectId_/late-returns")({
  loader: async ({ params }) => {
    const data = { projectId: params.projectId };
    const [project, read] = await Promise.all([getProject({ data }), getLateReturns({ data })]);
    return { project, read };
  },
  component: LateReturnsPage,
});

const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

function download(fileName: string, base64: string) {
  const url = URL.createObjectURL(
    new Blob([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))], { type: XLSX_TYPE }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  URL.revokeObjectURL(url);
}

function useDay() {
  const date = new Intl.DateTimeFormat(useLocale(), { dateStyle: "short", timeZone: "UTC" });
  return (iso: string | null) => (iso ? date.format(new Date(`${iso}T00:00:00Z`)) : "");
}

function LateReturnsPage() {
  const t = useT();
  const { project, read } = Route.useLoaderData();
  const hydrated = useHydrated();
  const exportFn = useServerFn(exportLateReturnsFn);
  const [exporting, setExporting] = useState(false);
  if (!read)
    return (
      <section className="max-w-4xl px-5 pt-2 pb-10">
        <h1 className="text-[1.75rem] leading-tight font-bold tracking-tight">
          {t("lateReturns.title")}
        </h1>
        <p className="mt-4 text-sm text-muted-foreground">{t("lateReturns.forbidden")}</p>
      </section>
    );
  return (
    <section className="flex max-w-4xl flex-col gap-6 px-5 pt-2 pb-10">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-[1.75rem] leading-tight font-bold tracking-tight">
          {t("lateReturns.title")}
        </h1>
        <Button
          variant="outline"
          disabled={!hydrated || exporting}
          onClick={async () => {
            setExporting(true);
            try {
              const file = await exportFn({ data: { projectId: project.id } });
              if (file.ok) download(file.fileName, file.base64);
            } finally {
              setExporting(false);
            }
          }}
        >
          {t("lateReturns.export.button")}
        </Button>
      </div>
      <p className="text-sm text-muted-foreground">{t("lateReturns.intro")}</p>
      <section aria-label={t("lateReturns.overdue")} className="flex flex-col gap-2">
        <h2 className="font-semibold">
          {t("lateReturns.overdue")} ({read.overdue.length})
        </h2>
        {read.overdue.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("lateReturns.none")}</p>
        ) : (
          <ul className="flex flex-col divide-y rounded-xl border text-sm">
            {read.overdue.map((r) => (
              <OverdueLine
                key={r.entryId}
                line={r}
                projectId={project.id}
                packageCode={r.workPackageId ? read.packages[r.workPackageId] : undefined}
              />
            ))}
          </ul>
        )}
      </section>
      <section aria-label={t("lateReturns.apart")} className="flex flex-col gap-2">
        <h2 className="font-semibold">
          {t("lateReturns.apart")} ({read.apart.length})
        </h2>
        <p className="text-sm text-muted-foreground">{t("lateReturns.apartIntro")}</p>
        {read.apart.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("lateReturns.noneApart")}</p>
        ) : (
          <ul className="flex flex-col divide-y rounded-xl border text-sm">
            {read.apart.map((r) => (
              <ApartLine
                key={r.entryId}
                line={r}
                projectId={project.id}
                packageCode={r.workPackageId ? read.packages[r.workPackageId] : undefined}
              />
            ))}
          </ul>
        )}
      </section>
    </section>
  );
}

function EntryLink({
  projectId,
  line,
}: {
  projectId: string;
  line: { entryId: string; code: string; title: string };
}) {
  return (
    <Link
      to="/projects/$projectId/register"
      params={{ projectId }}
      search={{ entry: line.entryId }}
      className="font-medium text-link hover:underline"
    >
      {`${line.code} ${line.title}`}
    </Link>
  );
}

function OverdueLine({
  line: r,
  projectId,
  packageCode,
}: {
  line: LateReturn;
  projectId: string;
  packageCode: string | undefined;
}) {
  const t = useT();
  const day = useDay();
  return (
    <li className="flex flex-col gap-1 px-3 py-2" data-testid="late-return">
      <div className="flex flex-wrap items-baseline gap-x-3">
        <EntryLink projectId={projectId} line={r} />
        {packageCode && <Badge variant="outline">{packageCode}</Badge>}
        <span className="font-semibold tabular-nums" data-testid="late-return-days">
          {t.plural("lateReturns.daysOver", r.daysOver)}
        </span>
      </div>
      <p className="text-muted-foreground">
        {t("lateReturns.line", {
          index: r.index ?? t("lateReturns.noIndex"),
          deposited: day(r.depositedOn),
          duration: t.plural("lateReturns.duration", r.reviewDays),
          source: t(`lateReturns.sources.${r.source}`),
          due: day(r.dueOn),
        })}
        {r.indicative && ` · ${t("lateReturns.indicative")}`}
      </p>
      {r.missing.length > 0 && (
        <p data-testid="late-return-missing">
          {t("reviewers.awaiting", { reviewers: r.missing.join(", ") })}
        </p>
      )}
      {r.indicative && (
        // The duration is a calibrated value nobody validated: feedback goes to that value (R40).
        <FeedbackButton
          computed={{
            kind: "duration_value",
            anchorId: projectId,
            locator: { duration: "client_review", kind: r.kind, work_package_id: r.workPackageId },
          }}
        />
      )}
    </li>
  );
}

function ApartLine({
  line: r,
  projectId,
  packageCode,
}: {
  line: ApartReturn;
  projectId: string;
  packageCode: string | undefined;
}) {
  const t = useT();
  const day = useDay();
  return (
    <li className="flex flex-wrap items-baseline gap-x-3 px-3 py-2" data-testid="late-return-apart">
      <EntryLink projectId={projectId} line={r} />
      {packageCode && <Badge variant="outline">{packageCode}</Badge>}
      <span className="text-muted-foreground">{r.index ?? t("lateReturns.noIndex")}</span>
      {r.depositedOn && <span className="text-muted-foreground">{day(r.depositedOn)}</span>}
      <span>{t(`lateReturns.reasons.${r.reason}`)}</span>
      {r.missing.length > 0 && (
        <span data-testid="late-return-missing">
          {t("reviewers.awaiting", { reviewers: r.missing.join(", ") })}
        </span>
      )}
    </li>
  );
}
