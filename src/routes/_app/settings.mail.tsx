import { createFileRoute, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useRef, useState } from "react";
import { Hint } from "@/components/Hint";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useLocale, useT } from "@/i18n";
import { MAIL_SECURITIES, type MailSecurity } from "@/lib/mail-settings/securities";
import {
  getMailSettings,
  testMailSettings,
  updateMailSettings,
} from "@/lib/mail-settings/settings";
import type {
  MailFailure,
  MailSettingsError,
  MailSettingsInput,
  MailSettingsView,
} from "@/lib/mail-settings/settings.server";

export const Route = createFileRoute("/_app/settings/mail")({
  loader: () => getMailSettings(),
  component: MailSettingsPage,
});

/** What a save or a test answered, as the screen shows it. */
type Outcome =
  | { kind: "saved" }
  | { kind: "tested"; to: string }
  | { kind: "error"; error: MailSettingsError }
  | ({ kind: "failure" } & MailFailure);

const DEFAULT_PORT: Record<MailSecurity, number> = { tls: 465, starttls: 587, none: 25 };

function MailSettingsPage() {
  const t = useT();
  const loaded = Route.useLoaderData();
  return (
    <section className="flex max-w-3xl flex-col gap-6 px-5 py-10">
      <h1 className="text-[1.75rem] leading-tight font-bold tracking-tight">
        {t("mailSettings.title")}
      </h1>
      {loaded.ok ? (
        <>
          <SettingsForm settings={loaded.settings} />
          <History settings={loaded.settings} />
        </>
      ) : (
        <p className="text-sm">{t("mailSettings.forbidden")}</p>
      )}
    </section>
  );
}

function SourceLine({ settings }: { settings: MailSettingsView }) {
  const t = useT();
  const host = settings.source === "screen" ? settings.host : (settings.environment?.host ?? "—");
  return (
    <p className="text-sm font-medium" data-testid="mail-source">
      {t(`mailSettings.source.${settings.source}`, { host: host ?? "" })}
    </p>
  );
}

function SettingsForm({ settings }: { settings: MailSettingsView }) {
  const t = useT();
  const router = useRouter();
  const save = useServerFn(updateMailSettings);
  const test = useServerFn(testMailSettings);
  const form = useRef<HTMLFormElement>(null);
  const [mode, setMode] = useState<"screen" | "environment">(
    settings.saved ? "screen" : "environment",
  );
  const [security, setSecurity] = useState<MailSecurity>(settings.security ?? "tls");
  const [port, setPort] = useState(String(settings.port ?? DEFAULT_PORT.tls));
  const [pending, setPending] = useState<"save" | "test" | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);

  /** The form as the server reads it; null when the browser's own checks refuse it. */
  function input(): MailSettingsInput | null {
    const element = form.current;
    if (!element?.reportValidity()) return null;
    const data = new FormData(element);
    const text = (name: string) => String(data.get(name) ?? "").trim();
    const password = String(data.get("password") ?? "");
    return {
      smtp:
        mode === "environment"
          ? null
          : {
              host: text("host"),
              port: Number(text("port")),
              security,
              username: text("username") || null,
              fromAddress: text("fromAddress"),
              fromName: text("fromName") || null,
            },
      password: password
        ? { action: "replace", value: password }
        : data.get("removePassword")
          ? { action: "remove" }
          : { action: "keep" },
    };
  }

  async function run(kind: "save" | "test") {
    const data = input();
    if (!data) return;
    setPending(kind);
    setOutcome(null);
    try {
      const result = await (kind === "save" ? save({ data }) : test({ data }));
      if (result.ok)
        setOutcome("to" in result ? { kind: "tested", to: String(result.to) } : { kind: "saved" });
      else if ("error" in result) setOutcome({ kind: "error", error: result.error });
      else
        setOutcome({ kind: "failure", failure: result.failure, responseCode: result.responseCode });
      if (kind === "save" && result.ok) {
        const password = form.current?.querySelector<HTMLInputElement>("#password");
        if (password) password.value = "";
        await router.invalidate();
      }
    } finally {
      setPending(null);
    }
  }

  return (
    <>
      <div className="flex items-start gap-2 text-sm text-muted-foreground">
        <p className="flex-1">{t("mailSettings.intro")}</p>
        <Hint align="right">
          <p>{t("mailSettings.providers")}</p>
          <p className="mt-2">{t("mailSettings.cloudflare")}</p>
        </Hint>
      </div>
      <SourceLine settings={settings} />
      {settings.problem === "passwordUnreadable" && (
        <Alert variant="destructive">
          <AlertDescription>{t("mailSettings.passwordUnreadable")}</AlertDescription>
        </Alert>
      )}
      {!settings.publicUrlSet && (
        <Alert>
          <AlertDescription>{t("mailSettings.noPublicUrl")}</AlertDescription>
        </Alert>
      )}
      {!settings.canStorePassword && (
        <Alert>
          <AlertDescription>{t("mailSettings.noSettingsKey")}</AlertDescription>
        </Alert>
      )}

      <form
        ref={form}
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          void run("save");
        }}
      >
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 text-sm font-medium">{t("mailSettings.mode")}</legend>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="radio"
              name="mode"
              value="screen"
              checked={mode === "screen"}
              onChange={() => setMode("screen")}
            />
            {t("mailSettings.modeScreen")}
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="radio"
              name="mode"
              value="environment"
              checked={mode === "environment"}
              onChange={() => setMode("environment")}
            />
            {t("mailSettings.modeEnvironment")}
          </label>
          {mode === "environment" && (
            <p className="text-xs text-muted-foreground" data-testid="mail-environment">
              {settings.environment
                ? t("mailSettings.environmentLine", {
                    host: settings.environment.host ?? "—",
                    from: settings.environment.from,
                  })
                : t("mailSettings.environmentNone")}
            </p>
          )}
        </fieldset>

        {/* Kept mounted while the file is chosen, so that switching back loses nothing typed;
            disabled, it is neither checked by the browser nor sent. */}
        <fieldset
          disabled={mode !== "screen"}
          hidden={mode !== "screen"}
          className={mode === "screen" ? "flex flex-col gap-4" : "hidden"}
        >
          <div className="grid gap-4 sm:grid-cols-[1fr_7rem]">
            <div className="flex flex-col gap-2">
              <Label htmlFor="host">{t("mailSettings.host")}</Label>
              <Input
                id="host"
                name="host"
                required
                maxLength={253}
                autoComplete="off"
                defaultValue={settings.host ?? ""}
                aria-describedby="host-hint"
              />
              <p id="host-hint" className="text-xs text-muted-foreground">
                {t("mailSettings.hostHint")}
              </p>
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="port">{t("mailSettings.port")}</Label>
              <Input
                id="port"
                name="port"
                type="number"
                required
                min={1}
                max={65_535}
                step={1}
                value={port}
                onChange={(event) => setPort(event.target.value)}
              />
            </div>
          </div>

          <div className="flex flex-col gap-2">
            <Label htmlFor="security">{t("mailSettings.security")}</Label>
            <select
              id="security"
              name="security"
              className="w-fit rounded-md border bg-background px-2 py-1 text-sm"
              value={security}
              onChange={(event) => {
                const next = event.target.value as MailSecurity;
                // The usual port follows the encryption, unless one was typed.
                if (Object.values(DEFAULT_PORT).includes(Number(port)))
                  setPort(String(DEFAULT_PORT[next]));
                setSecurity(next);
              }}
            >
              {MAIL_SECURITIES.map((option) => (
                <option key={option} value={option}>
                  {t(`mailSettings.securities.${option}`)}
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-col gap-2">
            <Label htmlFor="username">{t("mailSettings.username")}</Label>
            <Input
              id="username"
              name="username"
              maxLength={320}
              autoComplete="off"
              defaultValue={settings.username ?? ""}
            />
          </div>

          <div className="flex flex-col gap-2">
            <Label htmlFor="password">{t("mailSettings.password")}</Label>
            <p className="text-sm" data-testid="password-state">
              {t(settings.passwordSet ? "mailSettings.passwordSet" : "mailSettings.passwordNotSet")}
            </p>
            <Input
              id="password"
              name="password"
              type="password"
              autoComplete="new-password"
              maxLength={1000}
              disabled={!settings.canStorePassword}
              aria-describedby="password-hint"
            />
            <p id="password-hint" className="text-xs text-muted-foreground">
              {t("mailSettings.passwordHint")}
            </p>
            {settings.passwordSet && (
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" name="removePassword" />
                {t("mailSettings.removePassword")}
              </label>
            )}
          </div>

          <div className="flex flex-col gap-2">
            <Label htmlFor="fromAddress">{t("mailSettings.fromAddress")}</Label>
            <Input
              id="fromAddress"
              name="fromAddress"
              type="email"
              required
              maxLength={320}
              defaultValue={settings.fromAddress ?? ""}
              aria-describedby="fromAddress-hint"
            />
            <p id="fromAddress-hint" className="text-xs text-muted-foreground">
              {t("mailSettings.fromAddressHint")}
            </p>
          </div>

          <div className="flex flex-col gap-2">
            <Label htmlFor="fromName">{t("mailSettings.fromName")}</Label>
            <Input
              id="fromName"
              name="fromName"
              maxLength={100}
              pattern={'[^<>"]*'}
              defaultValue={settings.fromName ?? ""}
            />
          </div>
        </fieldset>

        <OutcomeLine outcome={outcome} />
        <p className="text-xs text-muted-foreground">{t("mailSettings.saveHint")}</p>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={pending !== null}>
            {pending === "save" ? t("mailSettings.saving") : t("mailSettings.save")}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={pending !== null}
            onClick={() => void run("test")}
            aria-describedby="test-hint"
          >
            {pending === "test" ? t("mailSettings.testing") : t("mailSettings.test")}
          </Button>
        </div>
        <p id="test-hint" className="text-xs text-muted-foreground">
          {t("mailSettings.testHint")}
        </p>
      </form>
      <p className="text-xs text-muted-foreground">{t("mailSettings.recovery")}</p>
    </>
  );
}

function OutcomeLine({ outcome }: { outcome: Outcome | null }) {
  const t = useT();
  if (!outcome) return null;
  if (outcome.kind === "saved" || outcome.kind === "tested")
    return (
      <p className="text-sm" role="status" data-testid="mail-outcome">
        {outcome.kind === "saved"
          ? t("mailSettings.saved")
          : t("mailSettings.testOk", { to: outcome.to })}
      </p>
    );
  return (
    <Alert variant="destructive" data-testid="mail-outcome">
      <AlertDescription>
        {outcome.kind === "error"
          ? t(`mailSettings.errors.${outcome.error}`)
          : t(`mailSettings.failures.${outcome.failure}`)}
        {outcome.kind === "failure" && outcome.responseCode !== null && (
          <> {t("mailSettings.replyCode", { code: outcome.responseCode })}</>
        )}
      </AlertDescription>
    </Alert>
  );
}

function History({ settings }: { settings: MailSettingsView }) {
  const t = useT();
  const date = new Intl.DateTimeFormat(useLocale(), { dateStyle: "short", timeStyle: "short" });
  return (
    <section aria-labelledby="mail-history-title" className="flex flex-col gap-3 border-t pt-6">
      <h2 id="mail-history-title" className="text-lg font-semibold">
        {t("mailSettings.history.title")}
      </h2>
      <p className="text-sm text-muted-foreground">{t("mailSettings.history.intro")}</p>
      {settings.history.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("mailSettings.history.none")}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm" data-testid="mail-history">
            <thead className="text-left text-muted-foreground">
              <tr>
                <th className="py-1 pr-4 font-medium">{t("mailSettings.history.when")}</th>
                <th className="py-1 pr-4 font-medium">{t("mailSettings.history.who")}</th>
                <th className="py-1 pr-4 font-medium">{t("mailSettings.history.server")}</th>
                <th className="py-1 pr-4 font-medium">{t("mailSettings.history.sender")}</th>
                <th className="py-1 font-medium">{t("mailSettings.history.password")}</th>
              </tr>
            </thead>
            <tbody>
              {settings.history.map((h) => (
                <tr key={h.seq} className="border-t">
                  <td className="py-1 pr-4 whitespace-nowrap">
                    {date.format(new Date(h.savedAt))}
                  </td>
                  <td className="py-1 pr-4">{h.savedBy ?? t("mailSettings.history.operator")}</td>
                  <td className="py-1 pr-4">
                    {h.host ? `${h.host}:${h.port}` : t("mailSettings.history.environment")}
                  </td>
                  <td className="py-1 pr-4">{h.fromAddress ?? "—"}</td>
                  <td className="py-1">
                    {h.passwordChanged ? t("mailSettings.history.passwordChanged") : "—"}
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
