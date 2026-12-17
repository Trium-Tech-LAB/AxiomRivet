import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { AddDocumentForm, RefusedAdditions } from "@/components/office/Additions";
import { OfficeEntry, OfficeOrder } from "@/components/office/OfficeParts";
import { QuestionCounts } from "@/components/questions/QuestionCounts";
import { SimpleOffice } from "@/components/simple/SimpleOffice";
import { useT } from "@/i18n";
import { getOfficeWork } from "@/lib/office/office";
import { getProject } from "@/lib/projects";
import { getQuestionCounts, getQuestions } from "@/lib/questions/questions";
import { parisToday } from "@/lib/register/rank";

// R12: what a design office sees of a project — its orders (R13), its entries, the one action due,
// the remarks to rework we sent it and our returns. Never our sort of the project manager's remarks.
export const Route = createFileRoute("/_app/projects/$projectId_/office")({
  // The simple interface: `add` opens the addition of a document; `full` this complete screen.
  validateSearch: z.object({ add: z.boolean().optional(), full: z.boolean().optional() }),
  loaderDeps: ({ search }) => ({ full: search.full }),
  loader: async ({ params, deps, context }) => {
    const data = { projectId: params.projectId };
    const simple = context.preferences.uiMode === "simple" && !deps.full;
    const [project, work, questions, asked] = await Promise.all([
      getProject({ data }),
      getOfficeWork({ data }),
      getQuestionCounts({ data }),
      // The simple home counts the contractor's open questions, which wait for the office.
      simple ? getQuestions({ data }) : null,
    ]);
    const awaiting =
      asked?.side === "party"
        ? asked.questions.filter((q) => q.askedBy === "contractor" && q.status === "open").length
        : 0;
    return { project, work, questions, awaiting, today: parisToday() };
  },
  component: OfficeScreen,
});

function OfficeScreen() {
  const t = useT();
  const { project, work, questions, awaiting, today } = Route.useLoaderData();
  const search = Route.useSearch();
  const { uiMode } = Route.useRouteContext().preferences;
  if (uiMode === "simple" && !search.full)
    return (
      <SimpleOffice
        projectId={project.id}
        work={work}
        questions={questions ? Object.values(questions)[0] : undefined}
        awaiting={awaiting}
        today={today}
        adding={search.add === true}
      />
    );
  return (
    <section className="flex max-w-4xl flex-col gap-6 px-5 pt-2 pb-10">
      <h1 className="text-[1.75rem] leading-tight font-bold tracking-tight">{t("office.title")}</h1>
      {/* R14: it reads only its own party's questions. */}
      {questions && <QuestionCounts projectId={project.id} counts={Object.values(questions)[0]} />}
      {work.orders.length > 0 && (
        <section aria-label={t("office.orders")} className="flex flex-col gap-4">
          <h2 className="text-lg font-semibold">{t("office.orders")}</h2>
          {[...work.orders].reverse().map((order) => (
            <OfficeOrder key={order.id} order={order} />
          ))}
        </section>
      )}
      {/* R143: a document of its own, with its first index, read by the server on arrival. */}
      <AddDocumentForm projectId={project.id} packages={work.packages} />
      <RefusedAdditions refused={work.refused} />
      {work.entries.length === 0 && (
        <p className="text-sm text-muted-foreground">{t("office.empty")}</p>
      )}
      {work.entries.map((w) => (
        <OfficeEntry key={w.entryId} projectId={project.id} work={w} />
      ))}
    </section>
  );
}
