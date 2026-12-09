import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { Logo, Wordmark } from "@/components/brand/Logo";
import { LanguageSwitcher } from "@/components/LanguageSwitcher";
import { Coverage } from "@/components/landing/Coverage";
import { Example } from "@/components/landing/Example";
import { HowItWorks, Why } from "@/components/landing/HowItWorks";
import { Limits } from "@/components/landing/Limits";
import { Overview } from "@/components/landing/Overview";
import { SIMPLE_SECTIONS, SimpleHome } from "@/components/landing/Simple";
import { buttonVariants } from "@/components/ui/button";
import { useT } from "@/i18n";
import { getPresentation, type Presentation } from "@/lib/presentation";
import { cn } from "@/lib/utils";

type View = "simple" | "expert";

export const Route = createFileRoute("/")({
  // The simple page is the default; `?view=expert` keeps the detailed one a link away.
  validateSearch: (search: Record<string, unknown>): { view?: "expert" } =>
    search.view === "expert" ? { view: "expert" } : {},
  loader: () => getPresentation(),
  component: Home,
});

// A link to "/" with no search would otherwise count as active on "/?view=expert" too.
const EXACT = { exact: true, includeSearch: true } as const;

const EXPERT_SECTIONS = ["how", "why", "example", "coverage", "limits"] as const;

/**
 * The public page, in two versions. The simple one follows the presentation video for people who
 * do not work with software; the expert one explains the model, the rule engine and the proof,
 * mostly drawn. Every text is in the catalogs; shapes, lines and icons are decoration.
 */
function Home() {
  const t = useT();
  const view: View = Route.useSearch().view === "expert" ? "expert" : "simple";
  const presentation = Route.useLoaderData();
  const start = (
    <Link
      to="/projects"
      className={buttonVariants({ size: "lg", className: "h-11 px-5 text-base" })}
    >
      {t("home.start")}
    </Link>
  );
  const sections =
    view === "expert"
      ? EXPERT_SECTIONS.map((id) => [id, t(`home.nav.${id}`)] as const)
      : SIMPLE_SECTIONS.map((id) => [id, t(`home.simple.nav.${id}`)] as const);
  return (
    <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
      <header className="mb-10 flex flex-wrap items-center justify-between gap-4">
        <span className="flex items-center gap-2 text-lg">
          <Logo />
          <Wordmark />
        </span>
        <div className="flex flex-wrap items-center gap-3">
          <ViewSwitch view={view} />
          <LanguageSwitcher />
        </div>
      </header>

      <div className="grid gap-8 pb-14">
        <div
          className={cn(
            "grid items-center gap-8",
            view === "simple" && presentation && "lg:grid-cols-[5fr_6fr]",
          )}
        >
          <div className="max-w-3xl">
            <p className="text-sm font-medium text-link">{t("app.motto")}</p>
            <h1 className="mt-2 text-3xl font-semibold tracking-tight text-balance sm:text-4xl">
              {t("home.title")}
            </h1>
            <p className="mt-4 text-lg leading-relaxed">
              {t(view === "expert" ? "home.intro" : "home.simple.intro")}
            </p>
            <div className="mt-6 flex flex-wrap items-center gap-3">
              {start}
              <OtherView view={view} />
            </div>
          </div>
          {view === "simple" && presentation && <Video presentation={presentation} />}
        </div>
        {view === "expert" && <Overview />}
        <nav aria-label={t("home.nav.label")}>
          <ul className="flex flex-wrap gap-2 text-sm">
            {sections.map(([id, label]) => (
              <li key={id}>
                <a
                  href={`#${id}`}
                  className="inline-block rounded-full border bg-card px-3 py-1.5 text-link underline-offset-4 hover:underline focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
                >
                  {label}
                </a>
              </li>
            ))}
          </ul>
        </nav>
      </div>

      {view === "expert" ? (
        <>
          <HowItWorks />
          <Why />
          <Example />
          <Coverage />
          <Limits />
        </>
      ) : (
        <SimpleHome />
      )}

      <section
        aria-labelledby="cta-title"
        className="mb-6 flex flex-col items-start gap-4 rounded-2xl bg-[#111827] p-6 text-[#f1f5f9] sm:flex-row sm:items-center sm:justify-between sm:p-8"
      >
        <h2 id="cta-title" className="text-xl font-semibold sm:text-2xl">
          {t("home.ctaTitle")}
        </h2>
        {start}
      </section>
      <p className="mb-6 text-center">
        <OtherView view={view} />
      </p>
    </main>
  );
}

/** The two versions as a pair of links; the current one is marked as such. */
function ViewSwitch({ view }: { view: View }) {
  const t = useT();
  const item = (v: View) =>
    cn(
      "inline-block rounded-full px-3 py-1 text-sm focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none",
      v === view
        ? "bg-[#111827] text-[#f1f5f9] dark:bg-[#f1f5f9] dark:text-[#111827]"
        : "text-link hover:underline",
    );
  return (
    <nav aria-label={t("home.view.label")}>
      <ul className="flex items-center gap-1 rounded-full border bg-card p-1">
        <li>
          <Link
            to="/"
            search={{}}
            activeOptions={EXACT}
            aria-current={view === "simple" ? "page" : undefined}
            className={item("simple")}
          >
            {t("home.view.simple")}
          </Link>
        </li>
        <li>
          <Link
            to="/"
            search={{ view: "expert" }}
            activeOptions={EXACT}
            aria-current={view === "expert" ? "page" : undefined}
            className={item("expert")}
          >
            {t("home.view.expert")}
          </Link>
        </li>
      </ul>
    </nav>
  );
}

/** The button to the other version, with a line on what it holds. */
function OtherView({ view }: { view: View }) {
  const t = useT();
  const expert = view === "simple";
  return (
    <Link
      to="/"
      search={expert ? { view: "expert" } : {}}
      activeOptions={EXACT}
      title={t(expert ? "home.view.expertHint" : "home.view.simpleHint")}
      className={buttonVariants({
        variant: "outline",
        size: "lg",
        className: "h-11 border-foreground/25 bg-card px-5 text-base",
      })}
    >
      {!expert && <ArrowLeft aria-hidden />}
      {t(expert ? "home.view.expert" : "home.view.simple")}
      {expert && <ArrowRight aria-hidden />}
    </Link>
  );
}

/**
 * The presentation video, read from this server (src/lib/presentation.ts). Nothing is loaded
 * before the person presses play.
 */
function Video({ presentation }: { presentation: Presentation }) {
  const t = useT();
  return (
    <figure className="grid gap-2">
      {/* biome-ignore lint/a11y/useMediaCaption: the subtitles are in the picture, and the page's text covers the video. */}
      <video
        controls
        playsInline
        preload="none"
        poster={presentation.poster ?? undefined}
        aria-label={t("home.simple.video.label")}
        className="aspect-video w-full rounded-xl border bg-[#111827] shadow-sm"
      >
        <source src={presentation.video} type="video/mp4" />
        {t("home.simple.video.unsupported")}
      </video>
      <figcaption className="text-sm text-muted-foreground">
        <span className="font-medium text-foreground">{t("home.simple.video.title")}</span>
        {" · "}
        {t("home.simple.video.note")}
      </figcaption>
    </figure>
  );
}
