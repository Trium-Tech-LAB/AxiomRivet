import { useHydrated, useRouter } from "@tanstack/react-router";
import { catalogs, locales, useLocale, useT } from "@/i18n";
import { setLocale } from "@/lib/locale";

export function LanguageSwitcher() {
  const locale = useLocale();
  const t = useT();
  const router = useRouter();
  // Disabled until hydration so that an early change is not silently lost.
  const hydrated = useHydrated();
  return (
    <label className="flex items-center gap-2 text-sm">
      <span className="text-muted-foreground">{t("language.label")}</span>
      <select
        className="rounded-md border bg-background px-2 py-1"
        value={locale}
        disabled={!hydrated}
        onChange={async (event) => {
          await setLocale({ data: event.target.value });
          await router.invalidate();
        }}
      >
        {locales.map((l) => (
          <option key={l} value={l} lang={l}>
            {catalogs[l].languageName}
          </option>
        ))}
      </select>
    </label>
  );
}
