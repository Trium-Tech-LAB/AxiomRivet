import { createFileRoute, Link } from "@tanstack/react-router";
import { Logo, Wordmark } from "@/components/brand/Logo";
import { LanguageSwitcher } from "@/components/LanguageSwitcher";
import { buttonVariants } from "@/components/ui/button";
import { useT } from "@/i18n";

export const Route = createFileRoute("/")({ component: Home });

function Home() {
  const t = useT();
  return (
    <section className="mx-auto max-w-2xl px-6 py-10">
      <div className="mb-14 flex items-center justify-between gap-4">
        <span className="flex items-center gap-2 text-lg">
          <Logo />
          <Wordmark />
        </span>
        <LanguageSwitcher />
      </div>
      <p className="text-sm text-muted-foreground">{t("app.tagline")}</p>
      <h1 className="mt-2 text-3xl font-semibold tracking-tight">{t("home.title")}</h1>
      <p className="mt-4 leading-relaxed">{t("home.intro")}</p>
      <p className="mt-4 text-sm text-muted-foreground">{t("home.notCertify")}</p>
      <Link to="/projects" className={buttonVariants({ size: "lg", className: "mt-8 h-11 px-4" })}>
        {t("home.start")}
      </Link>
    </section>
  );
}
