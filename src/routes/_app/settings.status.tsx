import { createFileRoute } from "@tanstack/react-router";
import { Badge } from "@/components/ui/badge";
import { useLocale, useT } from "@/i18n";
import { getDeploymentStatus } from "@/lib/status";

export const Route = createFileRoute("/_app/settings/status")({
  loader: () => getDeploymentStatus(),
  component: StatusPage,
});

/** R33: versions and health of each part of the deployment, for a deployment administrator. */
function StatusPage() {
  const t = useT();
  const locale = useLocale();
  const loaded = Route.useLoaderData();
  if (!loaded.ok)
    return (
      <section className="mx-auto flex max-w-3xl flex-col gap-6 px-6 py-10">
        <h1 className="text-2xl font-semibold tracking-tight">{t("status.title")}</h1>
        <p className="text-sm">{t("status.forbidden")}</p>
      </section>
    );
  const { status } = loaded;
  const time = new Intl.DateTimeFormat(locale, { dateStyle: "short", timeStyle: "medium" }).format(
    new Date(status.checkedAt),
  );
  return (
    <section className="mx-auto flex max-w-3xl flex-col gap-6 px-6 py-10">
      <h1 className="text-2xl font-semibold tracking-tight">{t("status.title")}</h1>
      <p className="text-sm text-muted-foreground">{t("status.intro")}</p>
      <p className="text-sm font-medium" role="status">
        {t(status.ok ? "status.allHealthy" : "status.someFailed")}
      </p>
      <table className="w-full text-left text-sm">
        <thead className="text-muted-foreground">
          <tr className="border-b">
            <th className="py-2 pr-4 font-medium">{t("status.part")}</th>
            <th className="py-2 pr-4 font-medium">{t("status.state")}</th>
            <th className="py-2 pr-4 font-medium">{t("status.version")}</th>
            <th className="py-2 font-medium">{t("status.detail")}</th>
          </tr>
        </thead>
        <tbody>
          {status.parts.map((part) => (
            <tr key={part.part} data-part={part.part} className="border-b align-top">
              <td className="py-2 pr-4">{t(`status.parts.${part.part}`)}</td>
              <td className="py-2 pr-4">
                <Badge variant={part.ok ? "secondary" : "destructive"}>
                  {t(part.ok ? "status.ok" : "status.failed")}
                </Badge>
              </td>
              <td className="py-2 pr-4 font-mono text-xs">
                {part.part === "mail" ? "" : (part.version ?? "")}
                {part.pinned && part.ok ? ` (${t("status.pinned")})` : ""}
              </td>
              <td className="py-2 font-mono text-xs break-all">
                {part.part === "mail" && (part.version === "on" || part.version === "off")
                  ? t(`status.mail.${part.version}`)
                  : (part.problem ?? "")}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="text-xs text-muted-foreground">{t("status.checkedAt", { time })}</p>
    </section>
  );
}
