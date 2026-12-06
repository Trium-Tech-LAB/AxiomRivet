import { createFileRoute, useHydrated, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { type MessageKey, useLocale, useT } from "@/i18n";
import type { Database } from "@/lib/database.types";
import {
  decideValidationFn,
  getValidations,
  type ValidationRefusal,
} from "@/lib/validation/decisions";

export const Route = createFileRoute("/_app/settings/validations")({
  loader: () => getValidations(),
  component: ValidationsPage,
});

type Loaded = Extract<Awaited<ReturnType<typeof getValidations>>, { ok: true }>;
type Subject = Loaded["subjects"][number];
type CheckRule = Database["public"]["Enums"]["check_rule"];
const STATUSES = ["validated", "not_validated", "withdrawn"] as const;

/** A subject's name: a rule's label from the checks catalog, a feature's from this screen's. */
function subjectLabel(t: ReturnType<typeof useT>, s: Subject) {
  return s.kind === "rule"
    ? t(`checks.rules.${s.key as CheckRule}`)
    : t(`validations.features.${s.key}` as MessageKey);
}

/**
 * Who validated what (ROADMAP, continuous improvement): every rule and model-based feature the
 * deployment runs, its status and the person who declared it. Only a validator records a
 * decision; the tool records who declared it and cannot check that person's competence.
 */
function ValidationsPage() {
  const t = useT();
  const loaded = Route.useLoaderData();
  if (!loaded.ok)
    return (
      <section className="mx-auto max-w-4xl px-6 py-10">
        <h1 className="text-2xl font-semibold tracking-tight">{t("validations.title")}</h1>
        <p className="mt-4 text-sm">{t("validations.forbidden")}</p>
      </section>
    );
  return (
    <section className="mx-auto flex max-w-4xl flex-col gap-6 px-6 py-10">
      <h1 className="text-2xl font-semibold tracking-tight">{t("validations.title")}</h1>
      <p className="text-sm text-muted-foreground">{t("validations.intro")}</p>
      <p className="text-sm" data-testid="validator-role">
        {loaded.validator
          ? t(loaded.validator.fireSafety ? "validations.youFireSafety" : "validations.you")
          : t("validations.notValidator")}
      </p>
      <ul className="flex flex-col divide-y rounded-xl border">
        {loaded.subjects.map((s) => (
          <SubjectRow
            key={`${s.kind}/${s.key}/${s.version}`}
            subject={s}
            canDecide={loaded.validator !== null && (!s.fireSafety || loaded.validator.fireSafety)}
          />
        ))}
      </ul>
    </section>
  );
}

function SubjectRow({ subject: s, canDecide }: { subject: Subject; canDecide: boolean }) {
  const t = useT();
  const locale = useLocale();
  const router = useRouter();
  const hydrated = useHydrated();
  const decide = useServerFn(decideValidationFn);
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<ValidationRefusal | null>(null);
  const date = new Intl.DateTimeFormat(locale, { dateStyle: "medium" });
  return (
    <li
      className="flex flex-col gap-2 px-4 py-3 text-sm"
      data-testid={`subject-${s.key}-${s.version}`}
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">{subjectLabel(t, s)}</span>
        <span className="text-muted-foreground">
          {t(`validations.kinds.${s.kind}`)} · {t("validations.version", { version: s.version })}
        </span>
        {s.fireSafety && <Badge variant="outline">{t("validations.fireSafety")}</Badge>}
        <Badge
          variant={s.status === "validated" ? "default" : "secondary"}
          data-testid="validation-status"
        >
          {t(`validations.statuses.${s.status}`)}
        </Badge>
        {canDecide && !open && (
          <Button
            size="sm"
            variant="outline"
            className="ml-auto"
            disabled={!hydrated}
            onClick={() => setOpen(true)}
          >
            {t("validations.decide")}
          </Button>
        )}
      </div>
      {s.deciderName && s.decidedAt && (
        <p className="text-muted-foreground">
          {t("validations.decidedBy", {
            name: s.deciderName,
            date: date.format(new Date(s.decidedAt)),
          })}
          {s.scope && ` · ${t("validations.scopeShown", { scope: s.scope })}`}
          {s.basis && ` · ${t("validations.basisShown", { basis: s.basis })}`}
        </p>
      )}
      {open && (
        <form
          className="flex flex-col gap-2"
          aria-label={t("validations.decide")}
          onSubmit={async (event) => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            setPending(true);
            setError(null);
            try {
              const outcome = await decide({
                data: {
                  kind: s.kind,
                  key: s.key,
                  version: s.version,
                  status: String(form.get("status")) as (typeof STATUSES)[number],
                  scope: String(form.get("scope") ?? ""),
                  basis: String(form.get("basis") ?? ""),
                },
              });
              if (!outcome.ok) setError(outcome.error);
              else {
                setOpen(false);
                await router.invalidate();
              }
            } finally {
              setPending(false);
            }
          }}
        >
          <fieldset className="flex flex-wrap gap-4">
            <legend className="mb-1 font-medium">{t("validations.status")}</legend>
            {STATUSES.map((status) => (
              <label key={status} className="flex items-center gap-1.5">
                <input
                  type="radio"
                  name="status"
                  value={status}
                  defaultChecked={status === "validated"}
                />
                {t(`validations.statuses.${status}`)}
              </label>
            ))}
          </fieldset>
          <Label htmlFor={`scope-${s.key}-${s.version}`}>{t("validations.scope")}</Label>
          <Textarea id={`scope-${s.key}-${s.version}`} name="scope" maxLength={4000} rows={2} />
          <Label htmlFor={`basis-${s.key}-${s.version}`}>{t("validations.basis")}</Label>
          <Textarea id={`basis-${s.key}-${s.version}`} name="basis" maxLength={4000} rows={2} />
          <p className="text-xs text-muted-foreground">{t("validations.record")}</p>
          <div className="flex gap-2">
            <Button type="submit" size="sm" disabled={pending}>
              {t("validations.save")}
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={() => setOpen(false)}>
              {t("validations.cancel")}
            </Button>
          </div>
          {error && (
            <p role="alert" className="text-destructive">
              {t(`validations.errors.${error}`)}
            </p>
          )}
        </form>
      )}
    </li>
  );
}
