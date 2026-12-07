import { createFileRoute, useHydrated, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { useT } from "@/i18n";
import { saveDigestPreference } from "@/lib/preferences";

export const Route = createFileRoute("/_app/settings/notifications")({
  component: NotificationsPage,
});

/**
 * R42: whether the person receives the daily digest. The page needs a signed-in session: the
 * e-mail links here, never to a link that would change the choice without one.
 */
function NotificationsPage() {
  const t = useT();
  const router = useRouter();
  const hydrated = useHydrated();
  const save = useServerFn(saveDigestPreference);
  const stored = Route.useRouteContext().preferences.digest;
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

  return (
    <section className="mx-auto flex max-w-3xl flex-col gap-8 px-6 py-10">
      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold tracking-tight">{t("notifications.title")}</h1>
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
      {failed && (
        <Alert variant="destructive" role="status">
          <AlertDescription>{t("notifications.failed")}</AlertDescription>
        </Alert>
      )}
    </section>
  );
}
