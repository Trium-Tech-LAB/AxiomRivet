import { createFileRoute, Link } from "@tanstack/react-router";
import { Logo, Wordmark } from "@/components/brand/Logo";
import { LanguageSwitcher } from "@/components/LanguageSwitcher";
import { Coverage } from "@/components/landing/Coverage";
import { Example } from "@/components/landing/Example";
import { HowItWorks, Why } from "@/components/landing/HowItWorks";
import { Limits } from "@/components/landing/Limits";
import { Overview } from "@/components/landing/Overview";
import { buttonVariants } from "@/components/ui/button";
import { useT } from "@/i18n";

export const Route = createFileRoute("/")({ component: Home });

const SECTIONS = ["how", "why", "example", "coverage", "limits"] as const;

/**
 * The public page: what the tool is and how it works, mostly drawn. Every diagram is a list or
 * a figure whose text is in the catalogs; shapes, lines and icons are decoration.
 */
function Home() {
  const t = useT();
  const start = (
    <Link
      to="/projects"
      className={buttonVariants({ size: "lg", className: "h-11 px-5 text-base" })}
    >
      {t("home.start")}
    </Link>
  );
  return (
    <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
      <header className="mb-10 flex items-center justify-between gap-4">
        <span className="flex items-center gap-2 text-lg">
          <Logo />
          <Wordmark />
        </span>
        <LanguageSwitcher />
      </header>

      <div className="grid gap-8 pb-14">
        <div className="max-w-3xl">
          <p className="text-sm font-medium text-link">{t("app.motto")}</p>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight text-balance sm:text-4xl">
            {t("home.title")}
          </h1>
          <p className="mt-4 text-lg leading-relaxed">{t("home.intro")}</p>
          <div className="mt-6">{start}</div>
        </div>
        <Overview />
        <nav aria-label={t("home.nav.label")}>
          <ul className="flex flex-wrap gap-2 text-sm">
            {SECTIONS.map((id) => (
              <li key={id}>
                <a
                  href={`#${id}`}
                  className="inline-block rounded-full border bg-card px-3 py-1.5 text-link underline-offset-4 hover:underline focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
                >
                  {t(`home.nav.${id}`)}
                </a>
              </li>
            ))}
          </ul>
        </nav>
      </div>

      <HowItWorks />
      <Why />
      <Example />
      <Coverage />
      <Limits />

      <section
        aria-labelledby="cta-title"
        className="mb-6 flex flex-col items-start gap-4 rounded-2xl bg-[#111827] p-6 text-[#f1f5f9] sm:flex-row sm:items-center sm:justify-between sm:p-8"
      >
        <h2 id="cta-title" className="text-xl font-semibold sm:text-2xl">
          {t("home.ctaTitle")}
        </h2>
        {start}
      </section>
    </main>
  );
}
