import { createFileRoute, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { Hint } from "@/components/Hint";
import { TenderModelSetting } from "@/components/tender/TenderModelSetting";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useT } from "@/i18n";
import {
  getModelSettings,
  testModelConnection,
  updateModelSettings,
} from "@/lib/model-settings/settings";
import type { ModelSettingsView } from "@/lib/model-settings/settings.server";
import { MODEL_TASKS, type ModelTask, OVERRIDE_TASKS } from "@/lib/model-settings/tasks";
import { getTenderModelSetting } from "@/lib/tender/tender";

export const Route = createFileRoute("/_app/settings/model")({
  loader: async () => {
    const [model, tenderModel] = await Promise.all([getModelSettings(), getTenderModelSetting()]);
    return { model, tenderModel };
  },
  component: ModelSettingsPage,
});

type SaveError = "forbidden" | "invalid" | "noSettingsKey" | "reenterKey";
type TestResult = Awaited<ReturnType<typeof testModelConnection>>;

function ModelSettingsPage() {
  const t = useT();
  const { model: loaded, tenderModel } = Route.useLoaderData();
  return (
    <section className="mx-auto flex max-w-3xl flex-col gap-6 px-6 py-10">
      <h1 className="text-2xl font-semibold tracking-tight">{t("modelSettings.title")}</h1>
      {loaded.ok ? (
        <SettingsForm settings={loaded.settings} />
      ) : (
        <p className="text-sm">{t("modelSettings.forbidden")}</p>
      )}
      {tenderModel && <TenderModelSetting setting={tenderModel} />}
    </section>
  );
}

function SettingsForm({ settings }: { settings: ModelSettingsView }) {
  const t = useT();
  const router = useRouter();
  const save = useServerFn(updateModelSettings);
  const [pending, setPending] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<SaveError | null>(null);
  const savedProvider = settings.saved && settings.baseUrl !== null;

  async function submit(input: Parameters<typeof save>[0]["data"]) {
    setPending(true);
    setSaved(false);
    setError(null);
    try {
      const result = await save({ data: input });
      if (result.ok) {
        setSaved(true);
        await router.invalidate();
      } else setError(result.error);
    } finally {
      setPending(false);
    }
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) ?? "").trim();
    const key = text("apiKey");
    const cap = text("cap");
    void submit({
      provider: {
        baseUrl: text("baseUrl"),
        defaultModel: text("model-default"),
        taskModels: Object.fromEntries(
          OVERRIDE_TASKS.flatMap((task) =>
            text(`model-${task}`) ? [[task, text(`model-${task}`)]] : [],
          ),
        ),
      },
      monthlyCallCap: cap ? Number(cap) : null,
      key: key
        ? { action: "replace", value: key }
        : form.get("removeKey")
          ? { action: "remove" }
          : { action: "keep" },
    });
  }

  return (
    <>
      <div className="flex items-start gap-2 text-sm text-muted-foreground">
        <p className="flex-1">{t("modelSettings.intro")}</p>
        <Hint align="right">
          <p className="font-semibold">{t("modelSettings.differences")}</p>
          <p className="mt-2">{t("modelSettings.openRouter")}</p>
        </Hint>
      </div>
      <p className="text-sm" data-testid="model-source">
        {t(savedProvider ? "modelSettings.sourceSaved" : "modelSettings.sourceEnvironment")}
      </p>
      {!settings.canStoreKey && (
        <Alert>
          <AlertDescription>{t("modelSettings.noSettingsKey")}</AlertDescription>
        </Alert>
      )}

      <form className="flex flex-col gap-4" onSubmit={onSubmit}>
        <div className="flex flex-col gap-2">
          <Label htmlFor="baseUrl">{t("modelSettings.baseUrl")}</Label>
          <Input
            id="baseUrl"
            name="baseUrl"
            type="url"
            required
            maxLength={500}
            defaultValue={settings.baseUrl ?? ""}
            aria-describedby="baseUrl-hint"
          />
          <p id="baseUrl-hint" className="text-xs text-muted-foreground">
            {t("modelSettings.baseUrlHint")}
          </p>
        </div>

        <div className="flex flex-col gap-2">
          <Label htmlFor="apiKey">{t("modelSettings.apiKey")}</Label>
          <p className="text-sm" data-testid="key-state">
            {t(settings.keySet ? "modelSettings.keySet" : "modelSettings.keyNotSet")}
          </p>
          <Input
            id="apiKey"
            name="apiKey"
            type="password"
            autoComplete="off"
            maxLength={1000}
            disabled={!settings.canStoreKey}
            aria-describedby="apiKey-hint"
          />
          <p id="apiKey-hint" className="text-xs text-muted-foreground">
            {t("modelSettings.apiKeyHint")}
          </p>
          {settings.keySet && (
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="removeKey" />
              {t("modelSettings.removeKey")}
            </label>
          )}
        </div>

        <div className="flex flex-col gap-2">
          <Label htmlFor="model-default">{t("modelSettings.model")}</Label>
          <Input
            id="model-default"
            name="model-default"
            required
            maxLength={200}
            defaultValue={settings.defaultModel ?? ""}
          />
        </div>

        {/* One model serves every function; a different one per function stays folded away. */}
        <details
          className="rounded-lg border px-3 py-2"
          open={OVERRIDE_TASKS.some((task) => settings.taskModels[task])}
        >
          <summary className="cursor-pointer text-sm font-medium focus-visible:outline-2 focus-visible:outline-ring">
            {t("modelSettings.models")}
          </summary>
          <div className="flex flex-col gap-3 pt-3">
            <p className="text-xs text-muted-foreground">{t("modelSettings.modelsHint")}</p>
            {OVERRIDE_TASKS.map((task) => (
              <div key={task} className="flex flex-col gap-1">
                <Label htmlFor={`model-${task}`}>{t(`modelSettings.tasks.${task}`)}</Label>
                <Input
                  id={`model-${task}`}
                  name={`model-${task}`}
                  maxLength={200}
                  placeholder={settings.defaultModel ?? ""}
                  defaultValue={settings.taskModels[task] ?? ""}
                />
              </div>
            ))}
          </div>
        </details>

        <div className="flex flex-col gap-2">
          <Label htmlFor="cap">{t("modelSettings.cap")}</Label>
          <Input
            id="cap"
            name="cap"
            type="number"
            min={1}
            max={100_000_000}
            step={1}
            defaultValue={settings.monthlyCallCap ?? ""}
            aria-describedby="cap-hint"
          />
          <p id="cap-hint" className="text-xs text-muted-foreground">
            {t("modelSettings.capHint")}
          </p>
        </div>

        {error && (
          <Alert variant="destructive">
            <AlertDescription>{t(`modelSettings.errors.${error}`)}</AlertDescription>
          </Alert>
        )}
        {saved && (
          <p className="text-sm" role="status">
            {t("modelSettings.saved")}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={pending}>
            {t("modelSettings.save")}
          </Button>
          {savedProvider && (
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={() =>
                void submit({
                  provider: null,
                  monthlyCallCap: settings.monthlyCallCap,
                  key: { action: "remove" },
                })
              }
            >
              {t("modelSettings.useEnvironment")}
            </Button>
          )}
        </div>
      </form>

      <Calls settings={settings} />
      <ConnectionTest />
    </>
  );
}

function Calls({ settings }: { settings: ModelSettingsView }) {
  const t = useT();
  const total = MODEL_TASKS.reduce((sum, task) => sum + settings.calls[task], 0);
  return (
    <div className="flex flex-col gap-1">
      <p className="text-sm text-muted-foreground">
        {settings.monthlyCallCap === null
          ? t("modelSettings.noCap")
          : t("modelSettings.capLine", { cap: settings.monthlyCallCap })}
      </p>
      {/* The count per function, folded: the total is what the cap is compared with. */}
      <details>
        <summary className="cursor-pointer text-sm font-medium focus-visible:outline-2 focus-visible:outline-ring">
          {t("modelSettings.callsTotal", { count: total })}
        </summary>
        <ul className="pt-1 text-sm" data-testid="call-counts">
          {MODEL_TASKS.map((task) => (
            <li key={task}>
              {t("modelSettings.callLine", {
                task: t(`modelSettings.tasks.${task}`),
                count: settings.calls[task],
              })}
            </li>
          ))}
        </ul>
      </details>
    </div>
  );
}

function ConnectionTest() {
  const t = useT();
  const router = useRouter();
  const runTest = useServerFn(testModelConnection);
  const [task, setTask] = useState<ModelTask>("default");
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<TestResult | null>(null);
  return (
    <div className="flex flex-wrap items-end gap-3">
      <div className="flex flex-col gap-1">
        <Label htmlFor="test-task">{t("modelSettings.testTask")}</Label>
        <select
          id="test-task"
          className="rounded-md border bg-background px-2 py-1"
          value={task}
          onChange={(event) => setTask(event.target.value as ModelTask)}
        >
          {MODEL_TASKS.map((option) => (
            <option key={option} value={option}>
              {t(`modelSettings.tasks.${option}`)}
            </option>
          ))}
        </select>
      </div>
      <Button
        variant="outline"
        disabled={pending}
        onClick={async () => {
          setPending(true);
          setResult(null);
          try {
            setResult(await runTest({ data: { task } }));
            await router.invalidate();
          } finally {
            setPending(false);
          }
        }}
      >
        {pending ? t("modelSettings.testing") : t("modelSettings.test")}
      </Button>
      {result && (
        <p className="w-full text-sm" role="status" data-testid="test-result">
          {result.ok
            ? t("modelSettings.testOk", { model: result.model, latency: result.latencyMs })
            : t(`modelSettings.testErrors.${result.error}`)}
        </p>
      )}
    </div>
  );
}
