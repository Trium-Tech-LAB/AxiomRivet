import { createFileRoute, useHydrated, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useT } from "@/i18n";
import {
  getReferenceSettings,
  recordLicenceDeclaration,
  saveReferenceSettings,
} from "@/lib/reference/settings";

export const Route = createFileRoute("/_app/settings/references")({
  loader: () => getReferenceSettings(),
  component: ReferenceSettingsPage,
});

type Loaded = Extract<Awaited<ReturnType<typeof getReferenceSettings>>, { ok: true }>;
type Outcome = { ok: boolean; text: string } | null;

/** R17: the operator's licence declaration and the deployment's reference mode and switches. */
function ReferenceSettingsPage() {
  const t = useT();
  const loaded = Route.useLoaderData();
  return (
    <section className="flex max-w-3xl flex-col gap-8 px-5 py-10">
      <div className="flex flex-col gap-2">
        <h1 className="text-[1.75rem] leading-tight font-bold tracking-tight">
          {t("referenceSettings.title")}
        </h1>
        <p className="text-sm text-muted-foreground">{t("referenceSettings.intro")}</p>
      </div>
      {loaded.ok ? (
        <>
          <DeclarationForm loaded={loaded} />
          <SettingsForm loaded={loaded} />
        </>
      ) : (
        <p className="text-sm">{t("referenceSettings.forbidden")}</p>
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

function DeclarationForm({ loaded }: { loaded: Loaded }) {
  const t = useT();
  const router = useRouter();
  const hydrated = useHydrated();
  const record = useServerFn(recordLicenceDeclaration);
  const [pending, setPending] = useState(false);
  const [outcome, setOutcome] = useState<Outcome>(null);
  const declaration = loaded.declaration;

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const text = (name: string) => String(form.get(name) ?? "").trim();
    setPending(true);
    setOutcome(null);
    try {
      const result = await record({
        data: {
          holder: text("holder"),
          licenceReference: text("licenceReference"),
          scope: text("scope"),
          coversSharedStorage: form.get("coversSharedStorage") === "on",
          coversModelProvider: form.get("coversModelProvider") === "on",
          coversExternalParty: form.get("coversExternalParty") === "on",
          declaredByName: text("declaredByName"),
        },
      });
      setOutcome(
        result.ok
          ? { ok: true, text: t("referenceSettings.declaration.saved") }
          : { ok: false, text: t("referenceSettings.errors.forbidden") },
      );
      if (result.ok) {
        formElement.reset();
        await router.invalidate();
      }
    } finally {
      setPending(false);
    }
  }

  return (
    <form
      className="flex flex-col gap-4 rounded-md border p-4"
      aria-labelledby="declaration-title"
      onSubmit={onSubmit}
    >
      <h2 id="declaration-title" className="text-lg font-semibold">
        {t("referenceSettings.declaration.title")}
      </h2>
      <p className="text-sm text-muted-foreground">{t("referenceSettings.declaration.intro")}</p>
      <p className="text-sm" data-testid="declaration-latest">
        {declaration
          ? t("referenceSettings.declaration.latest", {
              holder: declaration.holder,
              reference: declaration.licence_reference,
              name: declaration.declared_by_name,
              date: declaration.created_at.slice(0, 10),
            })
          : t("referenceSettings.declaration.none")}
      </p>
      {(["holder", "licenceReference", "declaredByName"] as const).map((name) => (
        <div key={name} className="flex flex-col gap-1">
          <Label htmlFor={`declaration-${name}`}>
            {t(`referenceSettings.declaration.${name}`)}
          </Label>
          <Input id={`declaration-${name}`} name={name} required maxLength={200} />
        </div>
      ))}
      <div className="flex flex-col gap-1">
        <Label htmlFor="declaration-scope">{t("referenceSettings.declaration.scope")}</Label>
        <Textarea id="declaration-scope" name="scope" required maxLength={2000} />
      </div>
      {(["coversSharedStorage", "coversModelProvider", "coversExternalParty"] as const).map(
        (name) => (
          <label key={name} className="flex items-center gap-2 text-sm">
            <input type="checkbox" name={name} />
            {t(`referenceSettings.declaration.${name}`)}
          </label>
        ),
      )}
      <Status outcome={outcome} />
      <div>
        <Button type="submit" disabled={pending || !hydrated}>
          {t("referenceSettings.declaration.save")}
        </Button>
      </div>
    </form>
  );
}

function SettingsForm({ loaded }: { loaded: Loaded }) {
  const t = useT();
  const router = useRouter();
  const hydrated = useHydrated();
  const save = useServerFn(saveReferenceSettings);
  const [pending, setPending] = useState(false);
  const [outcome, setOutcome] = useState<Outcome>(null);
  const { settings, latest } = loaded;
  const onOff = (value: boolean) => t(value ? "referenceSettings.on" : "referenceSettings.off");

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setPending(true);
    setOutcome(null);
    try {
      const result = await save({
        data: {
          mode: form.get("mode") === "licensed_text" ? "licensed_text" : "reference_only",
          modelPassages: form.get("modelPassages") === "on",
          externalPartyReads: form.get("externalPartyReads") === "on",
          operatorName: String(form.get("operatorName") ?? "").trim(),
        },
      });
      setOutcome(
        result.ok
          ? { ok: true, text: t("referenceSettings.saved") }
          : { ok: false, text: t(`referenceSettings.errors.${result.error}`) },
      );
      if (result.ok) await router.invalidate();
    } finally {
      setPending(false);
    }
  }

  return (
    <form
      className="flex flex-col gap-4 rounded-md border p-4"
      aria-labelledby="settings-title"
      onSubmit={onSubmit}
    >
      <h2 id="settings-title" className="text-lg font-semibold">
        {t("referenceSettings.mode")}
      </h2>
      <div className="text-sm" data-testid="reference-in-force">
        <p className="font-medium">{t("referenceSettings.inForce")}</p>
        <p>{t(`referenceSettings.modes.${settings.mode}`)}</p>
        <p>
          {t("referenceSettings.modelPassages")}: {onOff(settings.modelPassages)}
        </p>
        <p>
          {t("referenceSettings.externalPartyReads")}: {onOff(settings.externalPartyReads)}
        </p>
        {latest && (
          <p className="text-muted-foreground">
            {t("referenceSettings.lastChange", {
              name: latest.operator_name,
              date: latest.created_at.slice(0, 10),
            })}
          </p>
        )}
      </div>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-medium">{t("referenceSettings.mode")}</legend>
        {(["reference_only", "licensed_text"] as const).map((mode) => (
          <label key={mode} className="flex items-center gap-2 text-sm">
            <input type="radio" name="mode" value={mode} defaultChecked={settings.mode === mode} />
            {t(`referenceSettings.modes.${mode}`)}
          </label>
        ))}
      </fieldset>
      {(["modelPassages", "externalPartyReads"] as const).map((name) => (
        <label key={name} className="flex items-center gap-2 text-sm">
          <input type="checkbox" name={name} defaultChecked={settings[name]} />
          {t(`referenceSettings.${name}`)}
        </label>
      ))}
      <div className="flex flex-col gap-1">
        <Label htmlFor="settings-operator">{t("referenceSettings.operatorName")}</Label>
        <Input id="settings-operator" name="operatorName" required maxLength={200} />
      </div>
      <Status outcome={outcome} />
      <div>
        <Button type="submit" disabled={pending || !hydrated}>
          {t("referenceSettings.save")}
        </Button>
      </div>
    </form>
  );
}
