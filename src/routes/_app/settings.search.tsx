import { createFileRoute, useHydrated, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useT } from "@/i18n";
import {
  addGlossaryTerm,
  getSearchSettings,
  retireGlossaryTerm,
  setSearchArm,
  startQuestionRun,
} from "@/lib/search/settings";

export const Route = createFileRoute("/_app/settings/search")({
  loader: () => getSearchSettings(),
  component: SearchSettingsPage,
});

type Loaded = Extract<Awaited<ReturnType<typeof getSearchSettings>>, { ok: true }>;
type Outcome = { ok: boolean; text: string } | null;

/** R115: the search arms of the deployment, each off until R118 measures it, and the glossary. */
function SearchSettingsPage() {
  const t = useT();
  const loaded = Route.useLoaderData();
  return (
    <section className="flex max-w-3xl flex-col gap-8 px-5 py-10">
      <div className="flex flex-col gap-2">
        <h1 className="text-[1.75rem] leading-tight font-bold tracking-tight">
          {t("searchSettings.title")}
        </h1>
        <p className="text-sm text-muted-foreground">{t("searchSettings.intro")}</p>
      </div>
      {loaded.ok ? (
        <>
          <ArmsForm loaded={loaded} />
          <Questions loaded={loaded} />
          <Glossary loaded={loaded} />
        </>
      ) : (
        <p className="text-sm">{t("searchSettings.forbidden")}</p>
      )}
    </section>
  );
}

function Status({ outcome }: { outcome: Outcome }) {
  if (!outcome) return null;
  return (
    <Alert variant={outcome.ok ? "default" : "destructive"} role="status">
      <AlertDescription>{outcome.text}</AlertDescription>
    </Alert>
  );
}

function ArmsForm({ loaded }: { loaded: Loaded }) {
  const t = useT();
  const router = useRouter();
  const hydrated = useHydrated();
  const save = useServerFn(setSearchArm);
  const [pending, setPending] = useState(false);
  const [outcome, setOutcome] = useState<Outcome>(null);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const operatorName = String(form.get("operatorName") ?? "").trim();
    setPending(true);
    setOutcome(null);
    try {
      for (const { arm, enabled } of loaded.arms) {
        const wanted = form.get(arm) === "on";
        if (wanted === enabled) continue;
        const result = await save({ data: { arm, enabled: wanted, operatorName } });
        if (!result.ok) {
          setOutcome({ ok: false, text: t("searchSettings.errors.forbidden") });
          return;
        }
      }
      setOutcome({ ok: true, text: t("searchSettings.saved") });
      await router.invalidate();
    } finally {
      setPending(false);
    }
  }

  return (
    <form
      className="flex flex-col gap-4 rounded-md border p-4"
      aria-labelledby="arms-title"
      onSubmit={onSubmit}
    >
      <h2 id="arms-title" className="text-lg font-semibold">
        {t("searchSettings.arms.title")}
      </h2>
      <p className="text-sm text-muted-foreground">{t("searchSettings.arms.intro")}</p>
      <ul className="flex flex-col gap-3">
        {loaded.arms.map(({ arm, enabled, latest }) => (
          <li key={arm} className="flex flex-col gap-1">
            <label className="flex items-center gap-2 text-sm font-medium">
              <input type="checkbox" name={arm} defaultChecked={enabled} />
              {t(`searchSettings.arms.${arm}.label`)}
            </label>
            <p className="text-sm text-muted-foreground">{t(`searchSettings.arms.${arm}.help`)}</p>
            <p className="text-xs text-muted-foreground">
              {latest
                ? t("searchSettings.lastChange", {
                    name: latest.operator_name,
                    date: latest.created_at.slice(0, 10),
                  })
                : t("searchSettings.byDefault")}
            </p>
          </li>
        ))}
      </ul>
      <div className="flex flex-col gap-1">
        <Label htmlFor="search-operator">{t("searchSettings.operatorName")}</Label>
        <Input id="search-operator" name="operatorName" required maxLength={200} />
      </div>
      <Status outcome={outcome} />
      <div>
        <Button type="submit" disabled={pending || !hydrated}>
          {t("searchSettings.save")}
        </Button>
      </div>
    </form>
  );
}

/** R116: how far the questions per passage are written, and a run started by hand. */
function Questions({ loaded }: { loaded: Loaded }) {
  const t = useT();
  const router = useRouter();
  const hydrated = useHydrated();
  const start = useServerFn(startQuestionRun);
  const [pending, setPending] = useState(false);
  const [outcome, setOutcome] = useState<Outcome>(null);
  const counts = loaded.questions.counts;

  async function onRun() {
    setPending(true);
    setOutcome(null);
    try {
      const result = await start();
      if (result.ok) setOutcome({ ok: true, text: t("searchSettings.questions.started") });
      else
        setOutcome({
          ok: false,
          text:
            result.error === "off"
              ? t("searchSettings.questions.off")
              : t("searchSettings.errors.forbidden"),
        });
      await router.invalidate();
    } finally {
      setPending(false);
    }
  }

  return (
    <section
      className="flex flex-col gap-3 rounded-md border p-4"
      aria-labelledby="questions-title"
    >
      <h2 id="questions-title" className="text-lg font-semibold">
        {t("searchSettings.questions.title")}
      </h2>
      <p className="text-sm text-muted-foreground">{t("searchSettings.questions.intro")}</p>
      <p className="text-sm">
        {counts
          ? t("searchSettings.questions.counts", {
              done: counts.written,
              fragments: counts.fragments,
              toWrite: counts.to_write,
              documents: counts.documents,
              failed: counts.failed,
            })
          : t("searchSettings.questions.unread")}
      </p>
      {loaded.questions.running && (
        <p className="text-sm text-muted-foreground">{t("searchSettings.questions.running")}</p>
      )}
      <Status outcome={outcome} />
      <div>
        <Button type="button" onClick={onRun} disabled={pending || !hydrated}>
          {t("searchSettings.questions.run")}
        </Button>
      </div>
    </section>
  );
}

function Glossary({ loaded }: { loaded: Loaded }) {
  const t = useT();
  const router = useRouter();
  const hydrated = useHydrated();
  const add = useServerFn(addGlossaryTerm);
  const retire = useServerFn(retireGlossaryTerm);
  const [pending, setPending] = useState(false);
  const [outcome, setOutcome] = useState<Outcome>(null);
  const inForce = loaded.terms.filter((term) => !term.retired);
  const retired = loaded.terms.length - inForce.length;

  async function onAdd(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    setPending(true);
    setOutcome(null);
    try {
      const result = await add({
        data: {
          language: form.get("language") === "english" ? "english" : "french",
          term: String(form.get("term") ?? "").trim(),
          equivalent: String(form.get("equivalent") ?? "").trim(),
        },
      });
      setOutcome(
        result.ok
          ? { ok: true, text: t("searchSettings.glossary.added") }
          : { ok: false, text: t(`searchSettings.errors.${result.error}`) },
      );
      if (result.ok) {
        formElement.reset();
        await router.invalidate();
      }
    } finally {
      setPending(false);
    }
  }

  async function onRetire(termId: string) {
    setPending(true);
    setOutcome(null);
    try {
      const result = await retire({ data: { termId } });
      setOutcome(
        result.ok
          ? { ok: true, text: t("searchSettings.glossary.retired") }
          : { ok: false, text: t("searchSettings.errors.forbidden") },
      );
      if (result.ok) await router.invalidate();
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="flex flex-col gap-4 rounded-md border p-4">
      <h2 id="glossary-title" className="text-lg font-semibold">
        {t("searchSettings.glossary.title")}
      </h2>
      <p className="text-sm text-muted-foreground">{t("searchSettings.glossary.intro")}</p>
      <form className="flex flex-col gap-3" aria-labelledby="glossary-title" onSubmit={onAdd}>
        <div className="grid gap-3 sm:grid-cols-[8rem_1fr_1fr]">
          <div className="flex flex-col gap-1">
            <Label htmlFor="glossary-language">{t("searchSettings.glossary.language")}</Label>
            <select
              id="glossary-language"
              name="language"
              className="h-9 rounded-md border bg-background px-2 text-sm"
            >
              {(["french", "english"] as const).map((language) => (
                <option key={language} value={language}>
                  {t(`searchSettings.glossary.languages.${language}`)}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="glossary-term">{t("searchSettings.glossary.term")}</Label>
            <Input id="glossary-term" name="term" required maxLength={100} />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="glossary-equivalent">{t("searchSettings.glossary.equivalent")}</Label>
            <Input id="glossary-equivalent" name="equivalent" required maxLength={200} />
          </div>
        </div>
        <Status outcome={outcome} />
        <div>
          <Button type="submit" disabled={pending || !hydrated}>
            {t("searchSettings.glossary.add")}
          </Button>
        </div>
      </form>
      <p className="text-sm text-muted-foreground">
        {t.plural("searchSettings.glossary.count", inForce.length, { retired })}
      </p>
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left">
            <th className="py-1 pr-2 font-medium">{t("searchSettings.glossary.language")}</th>
            <th className="py-1 pr-2 font-medium">{t("searchSettings.glossary.term")}</th>
            <th className="py-1 pr-2 font-medium">{t("searchSettings.glossary.equivalent")}</th>
            <th className="py-1 font-medium">
              <span className="sr-only">{t("searchSettings.glossary.actions")}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {inForce.map((term) => (
            <tr key={term.id} className="border-t">
              <td className="py-1 pr-2">
                {t(`searchSettings.glossary.languages.${term.language}`)}
              </td>
              <td className="py-1 pr-2">{term.term}</td>
              <td className="py-1 pr-2">{term.equivalent}</td>
              <td className="py-1 text-right">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={pending || !hydrated}
                  onClick={() => onRetire(term.id)}
                  aria-label={t("searchSettings.glossary.retireTerm", { term: term.term })}
                >
                  {t("searchSettings.glossary.retire")}
                </Button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
