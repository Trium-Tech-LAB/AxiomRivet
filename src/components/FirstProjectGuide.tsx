import { Link, useHydrated, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { Check, X } from "lucide-react";
import { useState } from "react";
import { ExportButton } from "@/components/ExportButton";
import { Hint } from "@/components/Hint";
import { Button } from "@/components/ui/button";
import { useT } from "@/i18n";
import { GUIDE_STEPS, type GuideStep, type getGuideProgress } from "@/lib/guide";
import { savePreferences } from "@/lib/preferences";

/** Where focus goes when the guide is hidden or shown again. */
export const SHOW_GUIDE_ID = "show-guide";
export const GUIDE_TITLE_ID = "guide-title";

type Progress = Awaited<ReturnType<typeof getGuideProgress>>;

// Where each step is done: the imports page at its section, or the comments screen.
const TARGET: Record<
  Exclude<GuideStep, "export">,
  { to: "/projects/$projectId" | "/projects/$projectId/review"; hash?: string }
> = {
  pieces: { to: "/projects/$projectId", hash: "specification-title" },
  sheet: { to: "/projects/$projectId", hash: "comments-title" },
  proposals: { to: "/projects/$projectId/review" },
  decisions: { to: "/projects/$projectId/review" },
};

/**
 * R32: the first review cycle, step by step, above every screen of a project until the person
 * hides or finishes it (stored per person, shown again from the header or the settings). Each step
 * says what to do in site words and opens the screen where it is done.
 */
export function FirstProjectGuide({
  projectId,
  progress,
}: {
  projectId: string;
  progress: Progress;
}) {
  const t = useT();
  const router = useRouter();
  const hydrated = useHydrated();
  const save = useServerFn(savePreferences);
  const [pending, setPending] = useState(false);
  const done = (step: GuideStep) => step !== "export" && progress[step] > 0;
  const current = GUIDE_STEPS.find((step) => !done(step)) ?? "export";
  const number = GUIDE_STEPS.indexOf(current) + 1;

  const hide = async () => {
    setPending(true);
    try {
      await save({ data: { guideHidden: true } });
      await router.invalidate();
      // The guide is gone: focus goes to the button that brings it back, not to the page's start.
      requestAnimationFrame(() => document.getElementById(SHOW_GUIDE_ID)?.focus());
    } finally {
      setPending(false);
    }
  };

  return (
    <section
      aria-labelledby={GUIDE_TITLE_ID}
      data-testid="first-project-guide"
      className="mx-5 mb-3 flex flex-col gap-2 rounded-xl border bg-background px-4 py-2.5"
    >
      {/* One compact row: the guide stays out of the way of the screen it sits above. */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <h2 id={GUIDE_TITLE_ID} tabIndex={-1} className="text-sm font-semibold outline-none">
          {t("guide.title")}
        </h2>
        <span className="text-sm text-muted-foreground">
          {t("guide.stepOf", { step: number, total: GUIDE_STEPS.length })}
        </span>
        <div className="flex flex-wrap items-center gap-2" data-step={current}>
          <h3 className="text-sm font-medium">{t(`guide.steps.${current}.title`)}</h3>
          <Hint>{t(`guide.steps.${current}.text`)}</Hint>
          {current === "export" ? (
            <>
              <ExportButton projectId={projectId} />
              <Button size="sm" disabled={!hydrated || pending} onClick={() => void hide()}>
                {t("guide.finish")}
              </Button>
            </>
          ) : (
            <Button asChild size="sm">
              <Link to={TARGET[current].to} params={{ projectId }} hash={TARGET[current].hash}>
                {t(`guide.steps.${current}.action`)}
              </Link>
            </Button>
          )}
        </div>
        <span className="flex-1" />
        <Button
          variant="ghost"
          size="sm"
          disabled={!hydrated || pending}
          onClick={() => void hide()}
        >
          <X aria-hidden />
          {t("guide.hide")}
        </Button>
      </div>
      <details className="text-sm">
        <summary className="w-fit cursor-pointer rounded text-link focus-visible:outline-2 focus-visible:outline-ring">
          {t("guide.allSteps")}
        </summary>
        <ol className="mt-2 flex flex-col gap-1">
          {GUIDE_STEPS.map((step, index) => (
            <li
              key={step}
              aria-current={step === current ? "step" : undefined}
              className="flex items-center gap-2 aria-[current=step]:font-semibold"
            >
              <span className="grid size-5 shrink-0 place-items-center rounded-full border text-xs">
                {done(step) ? <Check aria-hidden className="size-3.5" /> : index + 1}
              </span>
              {step === "export" ? (
                t(`guide.steps.${step}.title`)
              ) : (
                <Link
                  to={TARGET[step].to}
                  params={{ projectId }}
                  hash={TARGET[step].hash}
                  className="text-link underline-offset-4 hover:underline"
                >
                  {t(`guide.steps.${step}.title`)}
                </Link>
              )}
              {done(step) && <span className="text-muted-foreground">({t("guide.done")})</span>}
            </li>
          ))}
        </ol>
      </details>
    </section>
  );
}
