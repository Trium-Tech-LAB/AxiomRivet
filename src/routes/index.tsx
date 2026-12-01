import { createFileRoute, Link } from "@tanstack/react-router";
import { buttonVariants } from "@/components/ui/button";
import { useT } from "@/i18n";

export const Route = createFileRoute("/")({ component: Home });

function Home() {
  const t = useT();
  return (
    <section className="mx-auto max-w-2xl px-6 py-16">
      <p className="text-sm text-muted-foreground">{t("app.tagline")}</p>
      <h1 className="mt-2 text-3xl font-semibold tracking-tight">{t("home.title")}</h1>
      <p className="mt-4 leading-relaxed">{t("home.intro")}</p>
      <p className="mt-4 text-sm text-muted-foreground">{t("home.notCertify")}</p>
      <Link to="/projects" className={buttonVariants({ className: "mt-8" })}>
        {t("home.start")}
      </Link>
    </section>
  );
}
