import { Link, useHydrated } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useId, useState } from "react";
import { download, type Loaded, QuestionCard, RaiseForm } from "@/components/pm-questions/PmParts";
import { ScreenTour } from "@/components/tour/Tour";
import { Button } from "@/components/ui/button";
import { useT } from "@/i18n";
import { exportPmQuestionsFn } from "@/lib/pm-questions/pm-questions";
import { PM_GROUPS as GROUPS, type PmGroup as Group, pmGroupOf } from "@/lib/pm-questions/state";

// The simple interface's questions to the project manager (docs/UI-SIMPLE.md): grouped in the
// order the work goes (to send, an answer that changes the contract, waiting, done), each with the
// complete screen's own card and acts. The tool sends nothing: the person exports and sends.

export function SimplePmQuestions({
  loaded,
  onRaised,
}: {
  loaded: Loaded;
  /** Clears the source the screen was opened with once its question is raised. */
  onRaised: () => void;
}) {
  const t = useT();
  const { project, questions, source, canRaise, internal } = loaded;
  const byGroup = (g: Group) =>
    questions
      .filter((q) => pmGroupOf(q) === g)
      // Late first, then the oldest.
      .sort((a, b) => Number(b.overdue) - Number(a.overdue) || a.number - b.number);
  return (
    <section
      className="flex flex-col gap-8 px-4 pt-8 pb-12 sm:px-6 md:pt-10"
      data-testid="simple-pm-questions"
    >
      <ScreenTour screen="pmQuestions" />
      <div className="flex flex-col gap-1.5">
        <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">{t("pmQuestions.title")}</h1>
        <p className="text-[0.9375rem] text-muted-foreground">{t("simple.pmQuestions.intro")}</p>
      </div>
      {!internal ? (
        <p className="text-[0.9375rem] text-muted-foreground">{t("pmQuestions.empty")}</p>
      ) : (
        <>
          {canRaise && source && (
            <div data-tour="pmRaise">
              <RaiseForm loaded={loaded} source={source} onDone={onRaised} />
            </div>
          )}
          {canRaise && !source && (
            <p className="text-[0.9375rem] text-muted-foreground" data-tour="pmHowToRaise">
              {t("simple.pmQuestions.howToRaise")}
            </p>
          )}
          {questions.length === 0 && (
            <p className="text-[0.9375rem] text-muted-foreground">{t("pmQuestions.empty")}</p>
          )}
          {GROUPS.map((g) => {
            const list = byGroup(g);
            if (list.length === 0) return null;
            return (
              <QuestionGroup key={g} group={g} count={list.length}>
                {g === "toSend" && <ExportButton projectId={project.id} />}
                {list.map((q) => (
                  <QuestionCard
                    key={q.id}
                    question={q}
                    loaded={loaded}
                    level={3}
                    cited={source?.kind === "passage" ? source : null}
                  />
                ))}
              </QuestionGroup>
            );
          })}
        </>
      )}
      <Link
        to="/projects/$projectId/pm-questions"
        params={{ projectId: project.id }}
        search={{ full: true }}
        className="self-start text-[0.9375rem] font-semibold text-link underline underline-offset-4"
        data-tour="pmFull"
      >
        {t("simple.pmQuestions.openFull")}
      </Link>
    </section>
  );
}

function QuestionGroup({
  group,
  count,
  children,
}: {
  group: Group;
  count: number;
  children: React.ReactNode;
}) {
  const t = useT();
  const titleId = useId();
  const title = t.plural(`simple.pmQuestions.groups.${group}.title`, count);
  const detail = t(`simple.pmQuestions.groups.${group}.detail`);
  // What is done stays folded: it needs nothing more, unless the person reopens a question.
  if (group === "done")
    return (
      <details className="flex flex-col gap-4" data-tour="pmDone" data-testid="simple-pm-done">
        <summary className="cursor-pointer text-xl font-semibold">{title}</summary>
        <p className="mt-1 text-sm text-muted-foreground">{detail}</p>
        <div className="mt-4 flex flex-col gap-4">{children}</div>
      </details>
    );
  return (
    <section
      aria-labelledby={titleId}
      className="flex flex-col gap-4"
      data-tour={`pm${group[0]?.toUpperCase()}${group.slice(1)}`}
      data-testid={`simple-pm-${group}`}
    >
      <div className="flex flex-col gap-0.5">
        <h2 id={titleId} className="text-xl font-semibold">
          {title}
        </h2>
        <p className="text-sm text-muted-foreground">{detail}</p>
      </div>
      {children}
    </section>
  );
}

/** The questions exported for sending: the tool itself sends nothing. */
function ExportButton({ projectId }: { projectId: string }) {
  const t = useT();
  const hydrated = useHydrated();
  const exportFn = useServerFn(exportPmQuestionsFn);
  const [exporting, setExporting] = useState(false);
  return (
    <div>
      <Button
        variant="outline"
        size="lg"
        className="min-h-12"
        disabled={!hydrated || exporting}
        onClick={async () => {
          setExporting(true);
          try {
            const file = await exportFn({ data: { projectId } });
            download(file.fileName, file.base64);
          } finally {
            setExporting(false);
          }
        }}
      >
        {t("pmQuestions.export.button")}
      </Button>
    </div>
  );
}
