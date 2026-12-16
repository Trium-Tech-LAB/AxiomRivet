import { createFileRoute, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useLocale, useT } from "@/i18n";
import { getDeploymentStatus } from "@/lib/status";
import {
  getUpdateState,
  type RequestUpdateError,
  requestUpdate,
  type UpdateState,
} from "@/lib/updates";

export const Route = createFileRoute("/_app/settings/status")({
  loader: async () => {
    const [status, update] = await Promise.all([getDeploymentStatus(), getUpdateState()]);
    return { status, update };
  },
  component: StatusPage,
});

/** R33: versions and health of each part of the deployment, for a deployment administrator. */
function StatusPage() {
  const t = useT();
  const locale = useLocale();
  const { status: loaded, update } = Route.useLoaderData();
  if (!loaded.ok)
    return (
      <section className="flex max-w-3xl flex-col gap-6 px-5 py-10">
        <h1 className="text-[1.75rem] leading-tight font-bold tracking-tight">
          {t("status.title")}
        </h1>
        <p className="text-sm">{t("status.forbidden")}</p>
      </section>
    );
  const { status } = loaded;
  const time = new Intl.DateTimeFormat(locale, { dateStyle: "short", timeStyle: "medium" }).format(
    new Date(status.checkedAt),
  );
  return (
    <section className="flex max-w-3xl flex-col gap-6 px-5 py-10">
      <h1 className="text-[1.75rem] leading-tight font-bold tracking-tight">{t("status.title")}</h1>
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
      {update.ok && <Updates update={update} />}
    </section>
  );
}

/**
 * The update button (docs/DEPLOY.md, "Updates from the status page"): shown to a deployment
 * administrator when the channel announces a newer release. A press records a request; the
 * server's own agent checks the release's signature, backs up and installs it.
 */
function Updates({ update }: { update: Extract<UpdateState, { ok: true }> }) {
  const t = useT();
  const locale = useLocale();
  const router = useRouter();
  const request = useServerFn(requestUpdate);
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<RequestUpdateError | null>(null);
  const { check, request: last } = update;
  const at = (iso: string) =>
    new Intl.DateTimeFormat(locale, { dateStyle: "short", timeStyle: "short" }).format(
      new Date(iso),
    );
  const open = last?.open ?? false;

  async function confirm(version: string) {
    setPending(true);
    setError(null);
    try {
      const result = await request({ data: { version } });
      if (!result.ok) setError(result.error);
      setConfirming(false);
      await router.invalidate();
    } finally {
      setPending(false);
    }
  }

  return (
    <section aria-labelledby="updates-title" className="flex flex-col gap-3 border-t pt-6">
      <h2 id="updates-title" className="text-lg font-semibold">
        {t("status.updates.title")}
      </h2>
      {check.channel === "off" && <p className="text-sm">{t("status.updates.off")}</p>}
      {check.channel === "unreachable" && (
        <p className="text-sm">{t("status.updates.unreachable")}</p>
      )}
      {check.channel === "on" && (
        <>
          <p className="text-sm">{t("status.updates.running", { version: check.current })}</p>
          {check.available ? (
            <p className="text-sm font-medium">
              {t("status.updates.available", { version: check.latest })}
              {check.notesUrl && (
                <>
                  {" "}
                  <a
                    className="underline underline-offset-4"
                    href={check.notesUrl}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {t("status.updates.notes")}
                  </a>
                </>
              )}
            </p>
          ) : (
            <p className="text-sm">{t("status.updates.upToDate", { version: check.latest })}</p>
          )}
        </>
      )}
      {last && (
        <p className="text-sm" role="status" data-upgrade-state={last.state ?? "requested"}>
          {last.state === null
            ? t(open ? "status.updates.requested" : "status.updates.stale", {
                version: last.tag,
                time: at(last.requestedAt),
              })
            : t(`status.updates.${last.state}`, {
                version: last.tag,
                time: at(last.recordedAt ?? last.requestedAt),
              })}
          {last.detail && last.state !== "started" && (
            <span className="block font-mono text-xs break-all text-muted-foreground">
              {last.detail}
            </span>
          )}
        </p>
      )}
      {check.channel === "on" && check.available && !open && (
        <div className="flex flex-col gap-3">
          {confirming ? (
            <div className="flex flex-col gap-3 rounded-lg border p-4">
              <p className="text-sm">{t("status.updates.confirm", { version: check.latest })}</p>
              <div className="flex gap-2">
                <Button disabled={pending} onClick={() => confirm(check.latest)}>
                  {t("status.updates.confirmButton")}
                </Button>
                <Button variant="outline" disabled={pending} onClick={() => setConfirming(false)}>
                  {t("status.updates.cancel")}
                </Button>
              </div>
            </div>
          ) : (
            <div>
              <Button onClick={() => setConfirming(true)}>
                {t("status.updates.button", { version: check.latest })}
              </Button>
            </div>
          )}
          <p className="text-xs text-muted-foreground">{t("status.updates.signed")}</p>
        </div>
      )}
      {error && (
        <p className="text-sm text-destructive" role="alert">
          {t(`status.updates.errors.${error}`)}
        </p>
      )}
    </section>
  );
}
