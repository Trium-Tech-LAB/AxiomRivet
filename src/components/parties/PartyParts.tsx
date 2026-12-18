import { useHydrated, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useId, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { catalogs, type Locale, locales, type MessageKey, useLocale, useT } from "@/i18n";
import {
  type getParties,
  type PartyRefusal,
  readListFn,
  withdrawInvitationFn,
} from "@/lib/parties/parties";
import { selectClass } from "@/lib/utils";
import { GRANTED_ROLES, type GrantedRole } from "@/lib/workflow/workflow";

// The parts of the parties screen (R11, R31) that the simple interface's team screen shares:
// the invitations waiting, the link to copy, the access form and its activation list.

export type Loaded = Awaited<ReturnType<typeof getParties>>;
export type Party = Loaded["parties"][number];
export type Member = Party["members"][number];
export type ReadItem = Extract<
  Awaited<ReturnType<typeof readListFn>>,
  { ok: true }
>["items"][number];
export type Outcome = { ok: true } | { ok: false; error: PartyRefusal };
export type Invited = { email: string; link: string | null; mail: "sent" | "off" | "failed" };

export function ErrorAlert({ error }: { error: PartyRefusal | null }) {
  const t = useT();
  return (
    error && (
      <Alert variant="destructive" role="status">
        <AlertDescription>{t(`parties.errors.${error}`)}</AlertDescription>
      </Alert>
    )
  );
}

/** Invitations not accepted yet (R31), for the administrators; each can be withdrawn. */
export function PendingInvitations({
  party,
  loaded,
  level = 3,
}: {
  party: Party;
  loaded: Loaded;
  /** The heading level of its title: one below the section that holds it. */
  level?: 3 | 4;
}) {
  const Heading = level === 4 ? "h4" : "h3";
  const t = useT();
  const locale = useLocale();
  const router = useRouter();
  const hydrated = useHydrated();
  const withdraw = useServerFn(withdrawInvitationFn);
  const [error, setError] = useState<PartyRefusal | null>(null);
  const titleId = useId();
  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-1 text-sm">
      <Heading id={titleId} className="font-medium">
        {t("parties.pending.title")}
      </Heading>
      <ul className="flex flex-col divide-y">
        {party.invitations.map((invitation) => (
          <li key={invitation.id} className="flex flex-wrap items-center gap-2 py-2">
            <span>{invitation.email}</span>
            {invitation.role && (
              <Badge variant="secondary">{t(`workflow.roles.${invitation.role}`)}</Badge>
            )}
            {invitation.work_package_ids === null ? (
              <Badge variant="secondary">{t("parties.allPackages")}</Badge>
            ) : (
              loaded.workPackages
                .filter((wp) => invitation.work_package_ids?.includes(wp.id))
                .map((wp) => (
                  <Badge key={wp.id} variant="secondary">
                    {wp.code}
                  </Badge>
                ))
            )}
            <span className="text-muted-foreground">
              {new Date(invitation.expires_at) <= new Date()
                ? t("parties.pending.expired")
                : t("parties.pending.expires", {
                    date: new Date(invitation.expires_at).toLocaleDateString(locale),
                  })}
            </span>
            <span className="flex-1" />
            <Button
              size="sm"
              variant="outline"
              disabled={!hydrated}
              onClick={async () => {
                const done = await withdraw({ data: { invitationId: invitation.id } });
                setError(done.ok ? null : done.error);
                if (done.ok) await router.invalidate();
              }}
            >
              {t("parties.pending.withdraw")}
            </Button>
          </li>
        ))}
      </ul>
      <ErrorAlert error={error} />
    </section>
  );
}

export function InvitationLink({ link, failed = false }: { link: string; failed?: boolean }) {
  const t = useT();
  const [copied, setCopied] = useState(false);
  const url = `${window.location.origin}${link}`;
  return (
    <div role="status" className="flex flex-col gap-1 rounded-lg bg-muted p-3 text-sm">
      <span className="font-medium">{t("parties.link.title")}</span>
      <span className="text-muted-foreground">
        {t(failed ? "parties.link.failed" : "parties.link.intro")}
      </span>
      <div className="flex items-center gap-2">
        <Input readOnly value={url} aria-label={t("parties.link.title")} className="font-mono" />
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={async () => {
            await navigator.clipboard.writeText(url);
            setCopied(true);
          }}
        >
          {copied ? t("parties.link.copied") : t("parties.link.copy")}
        </Button>
      </div>
    </div>
  );
}

/**
 * The e-mail and the work packages of an account. For an external party the administrator first
 * sees everything the account will read, then confirms that exact list (the activation list).
 */
export function AccessForm({
  party,
  loaded,
  initial,
  withEmail = false,
  submitLabel,
  onSubmit,
}: {
  party: Party;
  loaded: Loaded;
  initial?: Member;
  withEmail?: boolean;
  submitLabel: MessageKey;
  onSubmit: (
    email: string,
    workPackageIds: string[] | null,
    confirmedIds: string[] | null,
    invitation: { role: GrantedRole | null; locale: Locale },
  ) => Promise<Outcome>;
}) {
  const t = useT();
  const router = useRouter();
  const hydrated = useHydrated();
  const current = useLocale();
  const [role, setRole] = useState<GrantedRole | null>(null);
  const [mailLocale, setMailLocale] = useState<Locale>(current);
  const readList = useServerFn(readListFn);
  const id = useId();
  const external = party.kind !== "internal";
  const [email, setEmail] = useState("");
  const [all, setAll] = useState(!external && (initial?.scopeAll ?? true));
  const [chosen, setChosen] = useState<string[]>(initial?.workPackageIds ?? []);
  const [items, setItems] = useState<ReadItem[] | null>(null);
  const [error, setError] = useState<PartyRefusal | null>(null);
  const [pending, setPending] = useState(false);
  const finish = async (confirmedIds: string[] | null) => {
    setPending(true);
    const done = await onSubmit(email, all ? null : chosen, confirmedIds, {
      role,
      locale: mailLocale,
    });
    setPending(false);
    setError(done.ok ? null : done.error);
    setItems(null);
    if (done.ok) {
      setEmail("");
      await router.invalidate();
    }
  };
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={async (event) => {
        event.preventDefault();
        if (!external) return void finish(null);
        setPending(true);
        const list = await readList({ data: { partyId: party.id, workPackageIds: chosen } });
        setPending(false);
        setError(list.ok ? null : list.error);
        setItems(list.ok ? list.items : null);
      }}
    >
      <div className="flex flex-wrap items-end gap-4">
        {withEmail && (
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${id}-email`}>{t("parties.email")}</Label>
            <Input
              id={`${id}-email`}
              type="email"
              required
              className="w-64"
              value={email}
              onChange={(event) => {
                setEmail(event.target.value);
                setItems(null);
              }}
            />
          </div>
        )}
        {withEmail && !external && (
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${id}-role`}>{t("parties.role")}</Label>
            <select
              id={`${id}-role`}
              className={selectClass}
              value={role ?? ""}
              onChange={(event) => setRole((event.target.value || null) as GrantedRole | null)}
            >
              <option value="">{t("workflow.readerOption")}</option>
              {GRANTED_ROLES.map((r) => (
                <option key={r} value={r}>
                  {t(`workflow.roles.${r}`)}
                </option>
              ))}
            </select>
          </div>
        )}
        {withEmail && (
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${id}-locale`}>{t("parties.mailLanguage")}</Label>
            <select
              id={`${id}-locale`}
              className={selectClass}
              value={mailLocale}
              onChange={(event) => setMailLocale(event.target.value as Locale)}
            >
              {locales.map((l) => (
                <option key={l} value={l} lang={l}>
                  {catalogs[l].languageName}
                </option>
              ))}
            </select>
          </div>
        )}
        <fieldset className="flex flex-wrap items-center gap-3 text-sm">
          <legend className="mb-1 text-sm font-medium">{t("parties.packages")}</legend>
          {!external && (
            <label className="flex items-center gap-1.5">
              <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} />
              {t("parties.allPackages")}
            </label>
          )}
          {!all &&
            loaded.workPackages.map((wp) => (
              <label key={wp.id} className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={chosen.includes(wp.id)}
                  onChange={(event) => {
                    setItems(null);
                    setChosen(
                      event.target.checked ? [...chosen, wp.id] : chosen.filter((c) => c !== wp.id),
                    );
                  }}
                />
                {wp.code} {wp.name}
              </label>
            ))}
        </fieldset>
        <Button type="submit" size="sm" disabled={pending || !hydrated}>
          {external ? t("parties.review") : t(submitLabel)}
        </Button>
      </div>
      <ErrorAlert error={error} />
      {items && (
        <ActivationList
          party={party}
          items={items}
          pending={pending}
          onConfirm={() => void finish(items.map((item) => item.id))}
          onCancel={() => setItems(null)}
        />
      )}
    </form>
  );
}

const RETURN_TYPES = ["review_sheet", "annotated_pdf", "bcf"] as const;

function kindLabel(item: ReadItem): MessageKey {
  if (item.item === "comment") return "parties.remarks";
  if (item.item === "register_entry") return `register.kinds.${item.kind}` as MessageKey;
  if ((RETURN_TYPES as readonly string[]).includes(item.kind))
    return `parties.returnKinds.${item.kind}` as MessageKey;
  return `pieceKinds.${item.kind}` as MessageKey;
}

/** Everything the account will read, by kind, and the confirmation of that exact list. */
export function ActivationList({
  party,
  items,
  pending,
  onConfirm,
  onCancel,
}: {
  party: Party;
  items: ReadItem[];
  pending: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const t = useT();
  const titleId = useId();
  const groups = new Map<MessageKey, ReadItem[]>();
  for (const item of items)
    groups.set(kindLabel(item), [...(groups.get(kindLabel(item)) ?? []), item]);
  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-3 rounded-lg bg-muted p-3">
      <h3 id={titleId} className="font-semibold">
        {t("parties.activation.title")}
      </h3>
      <p className="text-sm">{t("parties.activation.intro", { party: party.name ?? "" })}</p>
      <p className="text-sm text-muted-foreground">{t("parties.activation.external")}</p>
      {items.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("parties.activation.empty")}</p>
      ) : (
        [...groups].map(([label, group]) => (
          <div key={label} className="text-sm">
            <h4 className="font-medium">
              {t(label)} ({group.length})
            </h4>
            <ul className="list-disc pl-5">
              {group.map((item) => (
                <li key={item.id}>{item.label}</li>
              ))}
            </ul>
          </div>
        ))
      )}
      <div className="flex gap-2">
        <Button type="button" size="sm" disabled={pending} onClick={onConfirm}>
          {t("parties.activation.confirm")}
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={onCancel}>
          {t("parties.activation.cancel")}
        </Button>
      </div>
    </section>
  );
}
