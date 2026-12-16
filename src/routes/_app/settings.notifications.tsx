import { createFileRoute, useHydrated, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { useT } from "@/i18n";
import { type MailEventKind, OFFICE_KINDS, OUR_KINDS } from "@/lib/mail-events/build";
import { saveDigestPreference, saveMailOptOut } from "@/lib/preferences";

export const Route = createFileRoute("/_app/settings/notifications")({
  component: NotificationsPage,
});

/**
 * R42: whether the person receives the daily digest; R97: which events send them an e-mail. The
 * page needs a signed-in session: the e-mails link here, never to a link that would change the
 * choice without one.
 */
function NotificationsPage() {
  const t = useT();
  const router = useRouter();
  const hydrated = useHydrated();
  const save = useServerFn(saveDigestPreference);
  const saveOptOut = useServerFn(saveMailOptOut);
  const preferences = Route.useRouteContext().preferences;
  const stored = preferences.digest;
  const [optOut, setOptOut] = useState<MailEventKind[] | null>(null);
  const shownOptOut = optOut ?? preferences.mailOptOut;
  const [chosen, setChosen] = useState<boolean | null>(null);
  const [failed, setFailed] = useState(false);

  const change = async (digest: boolean) => {
    setChosen(digest);
    setFailed(false);
    try {
      await save({ data: { digest } });
      await router.invalidate();
    } catch {
      setFailed(true);
    }
    setChosen(null);
  };

  const toggle = async (kind: MailEventKind, wanted: boolean) => {
    const next = wanted
      ? shownOptOut.filter((k) => k !== kind)
      : [...new Set([...shownOptOut, kind])];
    setOptOut(next);
    setFailed(false);
    try {
      await saveOptOut({ data: { optOut: next } });
      await router.invalidate();
    } catch {
      setFailed(true);
    }
    setOptOut(null);
  };

  const kinds = (heading: "officeKinds" | "ourKinds", list: readonly MailEventKind[]) => (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1 text-sm font-medium">{t(`notifications.${heading}`)}</legend>
      {list.map((kind) => (
        <label key={kind} className="flex items-center gap-3 text-[0.9375rem]">
          <input
            type="checkbox"
            className="size-4 accent-(--link)"
            checked={!shownOptOut.includes(kind)}
            disabled={!hydrated || optOut !== null}
            onChange={(event) => void toggle(kind, event.target.checked)}
          />
          {t(`mail.events.kinds.${kind}`)}
        </label>
      ))}
    </fieldset>
  );

  return (
    <section className="flex max-w-3xl flex-col gap-8 px-5 py-10">
      <div className="flex flex-col gap-2">
        <h1 className="text-[1.75rem] leading-tight font-bold tracking-tight">
          {t("notifications.title")}
        </h1>
        <p className="text-sm text-muted-foreground">{t("notifications.intro")}</p>
      </div>
      <label className="flex items-center gap-3 text-[0.9375rem]">
        <input
          type="checkbox"
          className="size-4 accent-(--link)"
          checked={chosen ?? stored}
          disabled={!hydrated}
          onChange={(event) => void change(event.target.checked)}
        />
        {t("notifications.digest")}
      </label>
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-2">
          <h2 className="text-lg font-semibold">{t("notifications.events")}</h2>
          <p className="text-sm text-muted-foreground">{t("notifications.eventsIntro")}</p>
        </div>
        {kinds("officeKinds", OFFICE_KINDS)}
        {kinds("ourKinds", OUR_KINDS)}
      </div>
      {failed && (
        <Alert variant="destructive" role="status">
          <AlertDescription>{t("notifications.failed")}</AlertDescription>
        </Alert>
      )}
    </section>
  );
}
