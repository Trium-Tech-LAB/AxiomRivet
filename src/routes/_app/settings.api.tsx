import { createFileRoute, useHydrated, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useDateFormat, useT } from "@/i18n";
import {
  type ApiCallRow,
  type ApiTokenRow,
  createApiToken,
  getApiSettings,
  revokeApiToken,
  setApiEnabled,
  setApiLimits,
  setApiMembersAllowed,
  setTenderUploadApiEnabled,
  setUploadApiEnabled,
  setUploadLimits,
} from "@/lib/api/tokens";

export const Route = createFileRoute("/_app/settings/api")({
  loader: () => getApiSettings(),
  component: ApiSettingsPage,
});

type Loaded = Awaited<ReturnType<typeof getApiSettings>>;
type Outcome = { ok: boolean; text: string } | null;
type ErrorCode =
  | "off"
  | "signInAgain"
  | "project"
  | "tooMany"
  | "alreadyRevoked"
  | "limits"
  | "uploadsOff"
  | "tenderUploadsOff"
  | "adminsOnly"
  | "forbidden"
  | "invalidCode";

/** R119: a person's API tokens, and for a deployment administrator the switch and every token. */
function ApiSettingsPage() {
  const t = useT();
  const loaded = Route.useLoaderData();
  return (
    <section className="flex max-w-4xl flex-col gap-8 px-5 py-10">
      <div className="flex flex-col gap-2">
        <h1 className="text-[1.75rem] leading-tight font-bold tracking-tight">
          {t("apiSettings.title")}
        </h1>
        <p className="text-sm text-muted-foreground">{t("apiSettings.intro")}</p>
      </div>
      {loaded.admin && <SwitchForm loaded={loaded} which="api" />}
      {loaded.admin && <SwitchForm loaded={loaded} which="members" />}
      {loaded.admin && <SwitchForm loaded={loaded} which="uploads" />}
      {loaded.admin && loaded.uploads && <SwitchForm loaded={loaded} which="tenderUploads" />}
      {loaded.admin && <LimitsForm loaded={loaded} />}
      {loaded.admin && loaded.uploads && <UploadLimitsForm loaded={loaded} />}
      {!loaded.enabled ? (
        <Alert role="status">
          <AlertDescription>{t("apiSettings.off")}</AlertDescription>
        </Alert>
      ) : loaded.admin || loaded.membersAllowed ? (
        <NewToken loaded={loaded} />
      ) : (
        <Alert role="status">
          <AlertDescription>{t("apiSettings.adminsOnly")}</AlertDescription>
        </Alert>
      )}
      <TokenTable
        titleKey="apiSettings.mine.title"
        noneKey="apiSettings.mine.none"
        tokens={loaded.tokens}
        withOwner={false}
      />
      {loaded.admin && loaded.all && (
        <TokenTable
          titleKey="apiSettings.all.title"
          noneKey="apiSettings.all.none"
          tokens={loaded.all}
          withOwner
        />
      )}
      {loaded.callsFailed && (
        <Alert variant="destructive" role="status">
          <AlertDescription>{t("apiSettings.calls.unavailable")}</AlertDescription>
        </Alert>
      )}
      <CallTable
        titleKey="apiSettings.calls.mine.title"
        noneKey="apiSettings.calls.mine.none"
        calls={loaded.calls}
        projects={loaded.projects}
        withOwner={false}
      />
      {loaded.admin && loaded.allCalls && (
        <CallTable
          titleKey="apiSettings.calls.all.title"
          noneKey="apiSettings.calls.all.none"
          calls={loaded.allCalls}
          projects={loaded.projects}
          withOwner
        />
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

/**
 * The API's switch (R119), the switch of uploads through it (R127), or of tender uploads (R137).
 */
function SwitchForm({
  loaded,
  which,
}: {
  loaded: Loaded;
  which: "api" | "members" | "uploads" | "tenderUploads";
}) {
  const t = useT();
  const router = useRouter();
  const hydrated = useHydrated();
  const saveApi = useServerFn(setApiEnabled);
  const saveUploads = useServerFn(setUploadApiEnabled);
  const saveMembers = useServerFn(setApiMembersAllowed);
  const saveTender = useServerFn(setTenderUploadApiEnabled);
  const on = {
    api: loaded.enabled,
    members: loaded.membersAllowed,
    uploads: loaded.uploads,
    tenderUploads: loaded.tenderUploads,
  }[which];
  const id = { api: "api", members: "members", uploads: "upload", tenderUploads: "tender-upload" }[
    which
  ];
  const keys = {
    api: "apiSettings.switch",
    members: "apiSettings.membersSwitch",
    uploads: "apiSettings.uploadSwitch",
    tenderUploads: "apiSettings.tenderUploadSwitch",
  } as const;
  const save = ({ data }: { data: { enabled: boolean; operatorName: string } }) =>
    which === "api"
      ? saveApi({ data })
      : which === "members"
        ? saveMembers({ data: { allowed: data.enabled, operatorName: data.operatorName } })
        : which === "tenderUploads"
          ? saveTender({ data })
          : saveUploads({ data });
  const [pending, setPending] = useState(false);
  const [outcome, setOutcome] = useState<Outcome>(null);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setPending(true);
    setOutcome(null);
    try {
      const result = await save({
        data: {
          enabled: form.get("enabled") === "on",
          operatorName: String(form.get("operatorName") ?? "").trim(),
        },
      });
      setOutcome(
        result.ok
          ? { ok: true, text: t("apiSettings.switch.saved") }
          : { ok: false, text: t(`apiSettings.errors.${result.error}`) },
      );
      if (result.ok) await router.invalidate();
    } finally {
      setPending(false);
    }
  }

  return (
    <form
      className="flex flex-col gap-4 rounded-md border p-4"
      aria-labelledby={`${id}-switch-title`}
      onSubmit={onSubmit}
    >
      <h2 id={`${id}-switch-title`} className="text-lg font-semibold">
        {t(`${keys[which]}.title`)}
      </h2>
      <p className="text-sm text-muted-foreground">{t(`${keys[which]}.intro`)}</p>
      <label className="flex items-center gap-2 text-sm font-medium">
        <input type="checkbox" name="enabled" defaultChecked={on} />
        {t(`${keys[which]}.enabled`)}
      </label>
      {which === "api" && loaded.enabled && !loaded.signer && (
        <Alert variant="destructive" role="status">
          <AlertDescription>{t("apiSettings.switch.noSigner")}</AlertDescription>
        </Alert>
      )}
      <div className="flex flex-col gap-1">
        <Label htmlFor={`${id}-operator`}>{t("apiSettings.switch.operatorName")}</Label>
        <Input id={`${id}-operator`} name="operatorName" required maxLength={200} />
      </div>
      <Status outcome={outcome} />
      <div>
        <Button type="submit" disabled={pending || !hydrated}>
          {t("apiSettings.switch.save")}
        </Button>
      </div>
    </form>
  );
}

function NewToken({ loaded }: { loaded: Loaded }) {
  const t = useT();
  const router = useRouter();
  const hydrated = useHydrated();
  const create = useServerFn(createApiToken);
  const [pending, setPending] = useState(false);
  const [outcome, setOutcome] = useState<Outcome>(null);
  const [onlyThese, setOnlyThese] = useState(false);
  // R127: a token that uploads names its projects and lasts 30 days at most.
  const [upload, setUpload] = useState(false);
  // R137: so does a token that sends tender pieces.
  const [tenderUpload, setTenderUpload] = useState(false);
  const bounded = upload || tenderUpload;
  // The token's text lives in this state alone: never in the URL, never in storage.
  const [token, setToken] = useState<string | null>(null);
  const [copyOutcome, setCopyOutcome] = useState<Outcome>(null);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const picked = form.getAll("project").map(String);
    if (bounded && (!onlyThese || Number(form.get("days")) > 30)) {
      setOutcome({ ok: false, text: t("apiSettings.errors.uploadDays") });
      return;
    }
    if (onlyThese && (picked.length < 1 || picked.length > 50)) {
      setOutcome({ ok: false, text: t("apiSettings.errors.pickProjects") });
      return;
    }
    const code = String(form.get("code") ?? "").trim();
    setPending(true);
    setOutcome(null);
    setToken(null);
    setCopyOutcome(null);
    try {
      const result = await create({
        data: {
          name: String(form.get("name") ?? "").trim(),
          analyse: form.get("analyse") === "on",
          upload,
          tenderUpload,
          projectIds: onlyThese ? picked : null,
          days: Number(form.get("days")),
          ...(loaded.hasFactor ? { code } : {}),
        },
      });
      if (result.ok) {
        setToken(result.token);
        formElement.reset();
        setOnlyThese(false);
        setUpload(false);
        setTenderUpload(false);
        await router.invalidate();
      } else {
        setOutcome({ ok: false, text: t(`apiSettings.errors.${result.error as ErrorCode}`) });
      }
    } finally {
      setPending(false);
    }
  }

  async function onCopy() {
    if (token === null) return;
    try {
      await navigator.clipboard.writeText(token);
      setCopyOutcome({ ok: true, text: t("apiSettings.created.copied") });
    } catch {
      setCopyOutcome({ ok: false, text: t("apiSettings.created.copyFailed") });
    }
  }

  return (
    <div className="flex flex-col gap-4 rounded-md border p-4">
      <h2 id="api-new-title" className="text-lg font-semibold">
        {t("apiSettings.create.title")}
      </h2>
      <form className="flex flex-col gap-4" aria-labelledby="api-new-title" onSubmit={onSubmit}>
        <div className="flex flex-col gap-1">
          <Label htmlFor="api-token-name">{t("apiSettings.create.name")}</Label>
          <Input id="api-token-name" name="name" required maxLength={80} />
        </div>
        <div className="flex flex-col gap-1">
          <label className="flex items-center gap-2 text-sm font-medium">
            <input type="checkbox" name="analyse" />
            {t("apiSettings.create.analyse")}
          </label>
          <p className="text-sm text-muted-foreground">{t("apiSettings.create.analyseHelp")}</p>
        </div>
        {loaded.uploads && (
          <div className="flex flex-col gap-1">
            <label className="flex items-center gap-2 text-sm font-medium">
              <input
                type="checkbox"
                name="upload"
                checked={upload}
                onChange={(event) => {
                  setUpload(event.currentTarget.checked);
                  if (event.currentTarget.checked) setOnlyThese(true);
                }}
              />
              {t("apiSettings.create.upload")}
            </label>
            <p className="text-sm text-muted-foreground">{t("apiSettings.create.uploadHelp")}</p>
          </div>
        )}
        {loaded.uploads && loaded.tenderUploads && (
          <div className="flex flex-col gap-1">
            <label className="flex items-center gap-2 text-sm font-medium">
              <input
                type="checkbox"
                name="tenderUpload"
                checked={tenderUpload}
                onChange={(event) => {
                  setTenderUpload(event.currentTarget.checked);
                  if (event.currentTarget.checked) setOnlyThese(true);
                }}
              />
              {t("apiSettings.create.tenderUpload")}
            </label>
            <p className="text-sm text-muted-foreground">
              {t("apiSettings.create.tenderUploadHelp")}
            </p>
          </div>
        )}
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-sm font-medium">{t("apiSettings.create.projects")}</legend>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="radio"
              name="scope"
              checked={!onlyThese}
              disabled={bounded}
              onChange={() => setOnlyThese(false)}
            />
            {t("apiSettings.create.allProjects")}
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="radio"
              name="scope"
              checked={onlyThese}
              onChange={() => setOnlyThese(true)}
            />
            {t("apiSettings.create.onlyThese")}
          </label>
          {onlyThese && (
            <ul className="ml-6 flex max-h-60 flex-col gap-1 overflow-y-auto">
              {loaded.projects.map((project) => (
                <li key={project.id}>
                  <label className="flex items-center gap-2 text-sm">
                    <input type="checkbox" name="project" value={project.id} />
                    {project.name}
                  </label>
                </li>
              ))}
            </ul>
          )}
        </fieldset>
        <div className="flex flex-col gap-1">
          <Label htmlFor="api-token-days">{t("apiSettings.create.days")}</Label>
          <Input
            id="api-token-days"
            name="days"
            type="number"
            min={1}
            max={bounded ? 30 : 90}
            step={1}
            defaultValue={30}
            required
            className="w-32"
          />
        </div>
        {loaded.hasFactor && (
          <div className="flex flex-col gap-1">
            <Label htmlFor="api-token-code">{t("apiSettings.create.code")}</Label>
            <Input
              id="api-token-code"
              name="code"
              required
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="\d{6}"
              maxLength={6}
              className="w-32"
            />
          </div>
        )}
        <Status outcome={outcome} />
        <div>
          <Button type="submit" disabled={pending || !hydrated}>
            {t("apiSettings.create.submit")}
          </Button>
        </div>
      </form>
      {token !== null && (
        <div className="flex flex-col gap-2 rounded-md border p-3" role="status">
          <h3 className="text-sm font-semibold">{t("apiSettings.created.title")}</h3>
          <p className="text-sm text-muted-foreground">{t("apiSettings.created.once")}</p>
          <div className="flex gap-2">
            <Input
              readOnly
              value={token}
              aria-label={t("apiSettings.created.label")}
              className="font-mono"
              onFocus={(event) => event.currentTarget.select()}
            />
            <Button type="button" variant="outline" onClick={onCopy} disabled={!hydrated}>
              {t("apiSettings.created.copy")}
            </Button>
          </div>
          <Status outcome={copyOutcome} />
        </div>
      )}
    </div>
  );
}

function TokenTable({
  titleKey,
  noneKey,
  tokens,
  withOwner,
}: {
  titleKey: "apiSettings.mine.title" | "apiSettings.all.title";
  noneKey: "apiSettings.mine.none" | "apiSettings.all.none";
  tokens: ApiTokenRow[];
  withOwner: boolean;
}) {
  const t = useT();
  const router = useRouter();
  const hydrated = useHydrated();
  const revoke = useServerFn(revokeApiToken);
  const date = useDateFormat();
  const [pending, setPending] = useState(false);
  const [outcome, setOutcome] = useState<Outcome>(null);
  const now = Date.now();

  const statusOf = (token: ApiTokenRow) => {
    if (token.revokedAt) return token.revokedByAdmin ? "revokedByAdmin" : "revoked";
    if (new Date(token.expiresAt).getTime() <= now) return "expired";
    return token.live ? "active" : "ended";
  };

  async function onRevoke(token: ApiTokenRow) {
    if (!window.confirm(t("apiSettings.revokeConfirm", { name: token.name }))) return;
    setPending(true);
    setOutcome(null);
    try {
      const result = await revoke({ data: { tokenId: token.id } });
      setOutcome(
        result.ok
          ? { ok: true, text: t("apiSettings.revoked") }
          : { ok: false, text: t(`apiSettings.errors.${result.error as ErrorCode}`) },
      );
      await router.invalidate();
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="flex flex-col gap-3 rounded-md border p-4" aria-labelledby={titleKey}>
      <h2 id={titleKey} className="text-lg font-semibold">
        {t(titleKey)}
      </h2>
      <Status outcome={outcome} />
      {tokens.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t(noneKey)}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left">
                <th className="py-1 pr-2 font-medium">{t("apiSettings.columns.name")}</th>
                {withOwner && (
                  <th className="py-1 pr-2 font-medium">{t("apiSettings.columns.owner")}</th>
                )}
                <th className="py-1 pr-2 font-medium">{t("apiSettings.columns.prefix")}</th>
                <th className="py-1 pr-2 font-medium">{t("apiSettings.columns.scopes")}</th>
                <th className="py-1 pr-2 font-medium">{t("apiSettings.columns.projects")}</th>
                <th className="py-1 pr-2 font-medium">{t("apiSettings.columns.created")}</th>
                <th className="py-1 pr-2 font-medium">{t("apiSettings.columns.expires")}</th>
                <th className="py-1 pr-2 font-medium">{t("apiSettings.columns.status")}</th>
                <th className="py-1 font-medium">
                  <span className="sr-only">{t("apiSettings.columns.actions")}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {tokens.map((token) => {
                const status = statusOf(token);
                return (
                  <tr key={token.id} className="border-t">
                    <td className="py-1 pr-2">{token.name}</td>
                    {withOwner && <td className="py-1 pr-2">{token.owner}</td>}
                    <td className="py-1 pr-2 font-mono">
                      {t("apiSettings.prefixShown", { prefix: token.prefix })}
                    </td>
                    <td className="py-1 pr-2">
                      {token.scopes.map((scope) => t(`apiSettings.scopes.${scope}`)).join(", ")}
                    </td>
                    <td className="py-1 pr-2">
                      {token.projectCount === null
                        ? t("apiSettings.everyProject")
                        : t.plural("apiSettings.projectCount", token.projectCount)}
                    </td>
                    <td className="py-1 pr-2">{date.format(new Date(token.createdAt))}</td>
                    <td className="py-1 pr-2">{date.format(new Date(token.expiresAt))}</td>
                    <td className="py-1 pr-2">{t(`apiSettings.statuses.${status}`)}</td>
                    <td className="py-1 text-right">
                      {status === "active" && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={pending || !hydrated}
                          onClick={() => onRevoke(token)}
                          aria-label={t("apiSettings.revokeLabel", { name: token.name })}
                        >
                          {t("apiSettings.revoke")}
                        </Button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/** R123: the API's two limits, set by a deployment administrator. */
function LimitsForm({ loaded }: { loaded: Loaded }) {
  const t = useT();
  const router = useRouter();
  const hydrated = useHydrated();
  const save = useServerFn(setApiLimits);
  const [pending, setPending] = useState(false);
  const [outcome, setOutcome] = useState<Outcome>(null);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setPending(true);
    setOutcome(null);
    try {
      const result = await save({
        data: {
          callsPerMinute: Number(form.get("callsPerMinute")),
          analysesPerDay: Number(form.get("analysesPerDay")),
          operatorName: String(form.get("operatorName") ?? "").trim(),
        },
      });
      setOutcome(
        result.ok
          ? { ok: true, text: t("apiSettings.limits.saved") }
          : { ok: false, text: t(`apiSettings.errors.${result.error as ErrorCode}`) },
      );
      if (result.ok) await router.invalidate();
    } finally {
      setPending(false);
    }
  }

  return (
    <form
      className="flex flex-col gap-4 rounded-md border p-4"
      aria-labelledby="api-limits-title"
      onSubmit={onSubmit}
    >
      <h2 id="api-limits-title" className="text-lg font-semibold">
        {t("apiSettings.limits.title")}
      </h2>
      <p className="text-sm text-muted-foreground">{t("apiSettings.limits.intro")}</p>
      <div className="flex flex-col gap-1">
        <Label htmlFor="api-per-minute">{t("apiSettings.limits.perMinute")}</Label>
        <Input
          id="api-per-minute"
          name="callsPerMinute"
          type="number"
          min={1}
          max={10_000}
          step={1}
          defaultValue={loaded.limits.callsPerMinute}
          required
          className="w-32"
        />
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor="api-per-day">{t("apiSettings.limits.perDay")}</Label>
        <Input
          id="api-per-day"
          name="analysesPerDay"
          type="number"
          min={0}
          max={100_000}
          step={1}
          defaultValue={loaded.limits.analysesPerDay}
          required
          className="w-32"
        />
        <p className="text-sm text-muted-foreground">{t("apiSettings.limits.perDayHelp")}</p>
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor="api-limits-operator">{t("apiSettings.switch.operatorName")}</Label>
        <Input id="api-limits-operator" name="operatorName" required maxLength={200} />
      </div>
      <Status outcome={outcome} />
      <div>
        <Button type="submit" disabled={pending || !hydrated}>
          {t("apiSettings.limits.save")}
        </Button>
      </div>
    </form>
  );
}

const GIB = 1024 ** 3;

/** R129: the upload limits, set by a deployment administrator; volumes in GiB on the screen. */
function UploadLimitsForm({ loaded }: { loaded: Loaded }) {
  const t = useT();
  const router = useRouter();
  const hydrated = useHydrated();
  const save = useServerFn(setUploadLimits);
  const [pending, setPending] = useState(false);
  const [outcome, setOutcome] = useState<Outcome>(null);
  const limits = loaded.uploadLimits;

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const gib = (name: string) => Math.round(Number(form.get(name)) * GIB);
    setPending(true);
    setOutcome(null);
    try {
      const result = await save({
        data: {
          filesPerBatch: Number(form.get("filesPerBatch")),
          bytesPerBatch: gib("gibPerBatch"),
          filesPerDay: Number(form.get("filesPerDay")),
          bytesPerDay: gib("gibPerDay"),
          partsInFlight: Number(form.get("partsInFlight")),
          operatorName: String(form.get("operatorName") ?? "").trim(),
        },
      });
      setOutcome(
        result.ok
          ? { ok: true, text: t("apiSettings.uploadLimits.saved") }
          : { ok: false, text: t(`apiSettings.errors.${result.error as ErrorCode}`) },
      );
      if (result.ok) await router.invalidate();
    } finally {
      setPending(false);
    }
  }

  const field = (
    id: string,
    name: string,
    label: string,
    value: number,
    min: number,
    max: number,
    step: number | "any",
  ) => (
    <div className="flex flex-col gap-1">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        name={name}
        type="number"
        min={min}
        max={max}
        step={step}
        defaultValue={value}
        required
        className="w-32"
      />
    </div>
  );

  return (
    <form
      className="flex flex-col gap-4 rounded-md border p-4"
      aria-labelledby="upload-limits-title"
      onSubmit={onSubmit}
    >
      <h2 id="upload-limits-title" className="text-lg font-semibold">
        {t("apiSettings.uploadLimits.title")}
      </h2>
      <p className="text-sm text-muted-foreground">{t("apiSettings.uploadLimits.intro")}</p>
      {field(
        "upload-files-batch",
        "filesPerBatch",
        t("apiSettings.uploadLimits.filesPerBatch"),
        limits.filesPerBatch,
        1,
        100_000,
        1,
      )}
      {field(
        "upload-gib-batch",
        "gibPerBatch",
        t("apiSettings.uploadLimits.gibPerBatch"),
        Number((limits.bytesPerBatch / GIB).toFixed(3)),
        0.001,
        1024,
        "any",
      )}
      {field(
        "upload-files-day",
        "filesPerDay",
        t("apiSettings.uploadLimits.filesPerDay"),
        limits.filesPerDay,
        0,
        1_000_000,
        1,
      )}
      {field(
        "upload-gib-day",
        "gibPerDay",
        t("apiSettings.uploadLimits.gibPerDay"),
        Number((limits.bytesPerDay / GIB).toFixed(3)),
        0,
        10_240,
        "any",
      )}
      {field(
        "upload-parts",
        "partsInFlight",
        t("apiSettings.uploadLimits.partsInFlight"),
        limits.partsInFlight,
        1,
        64,
        1,
      )}
      <p className="text-sm text-muted-foreground">{t("apiSettings.uploadLimits.help")}</p>
      <div className="flex flex-col gap-1">
        <Label htmlFor="upload-limits-operator">{t("apiSettings.switch.operatorName")}</Label>
        <Input id="upload-limits-operator" name="operatorName" required maxLength={200} />
      </div>
      <Status outcome={outcome} />
      <div>
        <Button type="submit" disabled={pending || !hydrated}>
          {t("apiSettings.uploadLimits.save")}
        </Button>
      </div>
    </form>
  );
}

/**
 * R123: the latest calls of the log: counts and times, never what was asked or answered. A
 * project is named only when the reader reads it; otherwise its id's first characters stand.
 */
function CallTable({
  titleKey,
  noneKey,
  calls,
  projects,
  withOwner,
}: {
  titleKey: "apiSettings.calls.mine.title" | "apiSettings.calls.all.title";
  noneKey: "apiSettings.calls.mine.none" | "apiSettings.calls.all.none";
  calls: ApiCallRow[];
  projects: { id: string; name: string }[];
  withOwner: boolean;
}) {
  const t = useT();
  const date = useDateFormat({ dateStyle: "short", timeStyle: "medium" });
  const names = new Map(projects.map((p) => [p.id, p.name]));
  const outcomeOf = (call: ApiCallRow) => {
    if (call.refused) return t(`apiSettings.calls.refused.${call.refused}`);
    if (call.status === null) return t("apiSettings.calls.noEnd");
    return String(call.status);
  };

  return (
    <section className="flex flex-col gap-3 rounded-md border p-4" aria-labelledby={titleKey}>
      <h2 id={titleKey} className="text-lg font-semibold">
        {t(titleKey)}
      </h2>
      <p className="text-sm text-muted-foreground">{t("apiSettings.calls.intro")}</p>
      {calls.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t(noneKey)}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left">
                <th className="py-1 pr-2 font-medium">{t("apiSettings.calls.columns.when")}</th>
                {withOwner && (
                  <th className="py-1 pr-2 font-medium">{t("apiSettings.columns.owner")}</th>
                )}
                <th className="py-1 pr-2 font-medium">{t("apiSettings.calls.columns.token")}</th>
                <th className="py-1 pr-2 font-medium">
                  {t("apiSettings.calls.columns.operation")}
                </th>
                <th className="py-1 pr-2 font-medium">{t("apiSettings.calls.columns.project")}</th>
                <th className="py-1 pr-2 font-medium">{t("apiSettings.calls.columns.outcome")}</th>
                <th className="py-1 pr-2 text-right font-medium">
                  {t("apiSettings.calls.columns.items")}
                </th>
                <th className="py-1 pr-2 text-right font-medium">
                  {t("apiSettings.calls.columns.modelCalls")}
                </th>
                <th className="py-1 text-right font-medium">
                  {t("apiSettings.calls.columns.duration")}
                </th>
              </tr>
            </thead>
            <tbody>
              {calls.map((call) => (
                <tr key={call.seq} className="border-t">
                  <td className="py-1 pr-2 whitespace-nowrap">
                    {date.format(new Date(call.startedAt))}
                  </td>
                  {withOwner && <td className="py-1 pr-2">{call.owner}</td>}
                  <td className="py-1 pr-2">
                    {call.tokenName}{" "}
                    <span className="font-mono text-muted-foreground">
                      {t("apiSettings.prefixShown", { prefix: call.tokenPrefix })}
                    </span>
                  </td>
                  <td className="py-1 pr-2 font-mono">{call.operation}</td>
                  <td className="py-1 pr-2">
                    {call.projectId === null
                      ? ""
                      : (names.get(call.projectId) ?? (
                          <span className="font-mono">
                            {t("apiSettings.calls.projectId", {
                              id: call.projectId.slice(0, 8),
                            })}
                          </span>
                        ))}
                  </td>
                  <td className="py-1 pr-2">{outcomeOf(call)}</td>
                  <td className="py-1 pr-2 text-right">{call.items ?? ""}</td>
                  <td className="py-1 pr-2 text-right">{call.modelCalls ?? ""}</td>
                  <td className="py-1 text-right">
                    {call.durationMs === null
                      ? ""
                      : t("apiSettings.calls.durationMs", { ms: call.durationMs })}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
