import { createFileRoute, useHydrated, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { Logo, Wordmark } from "@/components/brand/Logo";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { useT } from "@/i18n";
import { ACCENT_TOKENS, ACCENTS, THEMES } from "@/lib/appearance";
import { savePreferences } from "@/lib/preferences";
import { saveTourState } from "@/lib/tour/state";
import { mayOffer } from "@/lib/tour/tours";
import { UI_MODES } from "@/lib/ui-mode";

export const Route = createFileRoute("/_app/settings/appearance")({ component: AppearancePage });

const choice =
  "flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border px-3 py-1.5 text-[0.9375rem] has-checked:border-link has-checked:bg-selected has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ring has-disabled:cursor-default has-disabled:opacity-60";

/** R32: each person's interface (docs/UI-SIMPLE.md), theme, accent colour and first-project guide, for their own screens only. */
function AppearancePage() {
  const t = useT();
  const router = useRouter();
  const hydrated = useHydrated();
  const save = useServerFn(savePreferences);
  const saveTours = useServerFn(saveTourState);
  const stored = Route.useRouteContext().preferences;
  // The choice shows at once; the screens follow once it is saved. Controls stay enabled while
  // saving, so that keyboard focus is never lost in the middle of a radio group.
  const [chosen, setChosen] = useState<Partial<typeof stored>>({});
  const [failed, setFailed] = useState(false);
  const preferences = { ...stored, ...chosen };

  const change = async (data: Parameters<typeof save>[0]["data"]) => {
    setChosen((previous) => ({ ...previous, ...data }));
    setFailed(false);
    try {
      await save({ data });
      await router.invalidate();
    } catch {
      setFailed(true);
    }
    setChosen({});
  };
  const disabled = !hydrated;

  return (
    <section className="flex max-w-3xl flex-col gap-8 px-5 py-10">
      <div className="flex flex-col gap-2">
        <h1 className="text-[1.75rem] leading-tight font-bold tracking-tight">
          {t("appearance.title")}
        </h1>
        <p className="text-sm text-muted-foreground">{t("appearance.intro")}</p>
      </div>

      <fieldset className="flex flex-col gap-3">
        <legend className="mb-2 font-medium">{t("appearance.ui")}</legend>
        <p className="text-sm text-muted-foreground">{t("appearance.uiHelp")}</p>
        <div className="flex flex-wrap gap-2">
          {UI_MODES.map((uiMode) => (
            <label key={uiMode} className={choice}>
              <input
                type="radio"
                name="ui-mode"
                value={uiMode}
                className="size-4 accent-(--link)"
                checked={preferences.uiMode === uiMode}
                disabled={disabled}
                onChange={() => void change({ uiMode })}
              />
              {t(`appearance.uis.${uiMode}`)}
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset className="flex flex-col gap-3">
        <legend className="mb-2 font-medium">{t("appearance.theme")}</legend>
        <div className="flex flex-wrap gap-2">
          {THEMES.map((theme) => (
            <label key={theme} className={choice}>
              <input
                type="radio"
                name="theme"
                value={theme}
                className="size-4 accent-(--link)"
                checked={preferences.theme === theme}
                disabled={disabled}
                onChange={() => void change({ theme })}
              />
              {t(`appearance.themes.${theme}`)}
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset className="flex flex-col gap-3">
        <legend className="mb-2 font-medium">{t("appearance.accent")}</legend>
        <p className="text-sm text-muted-foreground">{t("appearance.accentHelp")}</p>
        <div className="flex flex-wrap gap-2">
          {ACCENTS.map((accent) => (
            <label key={accent} className={choice}>
              <input
                type="radio"
                name="accent"
                value={accent}
                className="sr-only"
                checked={preferences.accent === accent}
                disabled={disabled}
                onChange={() => void change({ accent })}
              />
              <span
                aria-hidden
                className="size-5.5 shrink-0 rounded-full border border-foreground/20"
                style={{ background: ACCENT_TOKENS[accent][preferences.theme].fill }}
              />
              {t(`appearance.accents.${accent}`)}
            </label>
          ))}
        </div>
      </fieldset>

      <div className="flex items-center gap-4 rounded-xl border bg-background p-5">
        <Logo className="h-12" />
        <div className="flex flex-col gap-1">
          <span className="text-2xl">
            <Wordmark />
          </span>
          <span className="text-sm text-muted-foreground">{t("app.motto")}</span>
        </div>
      </div>

      <label className="flex items-center gap-3 text-[0.9375rem]">
        <input
          type="checkbox"
          className="size-4 accent-(--link)"
          checked={!preferences.guideHidden}
          disabled={disabled}
          onChange={(event) => void change({ guideHidden: !event.target.checked })}
        />
        {t("guide.showSetting")}
      </label>

      <label className="flex items-center gap-3 text-[0.9375rem]">
        <input
          type="checkbox"
          className="size-4 accent-(--link)"
          checked={mayOffer(preferences.tours)}
          disabled={disabled}
          data-testid="tour-setting"
          onChange={async (event) => {
            const off = !event.target.checked;
            setChosen((previous) => ({
              ...previous,
              // Turning the offers back on starts the count of skips again, as the server does.
              tours: { ...stored.tours, off, skipped: off ? stored.tours.skipped : 0 },
            }));
            setFailed(false);
            try {
              await saveTours({ data: { off } });
              await router.invalidate();
            } catch {
              setFailed(true);
            }
            setChosen({});
          }}
        />
        {t("tour.setting")}
      </label>

      {failed && (
        <Alert variant="destructive" role="status">
          <AlertDescription>{t("appearance.failed")}</AlertDescription>
        </Alert>
      )}
    </section>
  );
}
