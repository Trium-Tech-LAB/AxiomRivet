import { Link, useHydrated, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useId, useState } from "react";
import {
  AccessForm,
  ErrorAlert,
  InvitationLink,
  type Invited,
  type Loaded,
  type Party,
  PendingInvitations,
} from "@/components/parties/PartyParts";
import { ScreenTour } from "@/components/tour/Tour";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { catalogs, type Locale, locales, type MessageKey, useLocale, useT } from "@/i18n";
import { createWorkPackageFn, TRADES, type Trade } from "@/lib/contract/contract";
import { createPartyFn, inviteMemberFn, type PartyRefusal } from "@/lib/parties/parties";
import type { getProjectPeople } from "@/lib/simple/people";
import { selectClass } from "@/lib/utils";
import { bundleOf, type GrantedRole } from "@/lib/workflow/workflow";

// The simple interface's team screen (docs/UI-SIMPLE.md): who works on the project, inviting a
// colleague with one role, adding a design office and inviting its people on its work packages.
// The parties screen's own server functions and parts; the database decides every act.

const card = "flex flex-col gap-4 rounded-2xl border bg-card p-5 sm:p-6";

/** The role a colleague is invited with: the three bundles, or none for a reader. */
const ROLE_CHOICES = [
  { role: "administrator", help: "lead" },
  { role: "producer", help: "contributor" },
  { role: "approver", help: "approver" },
  { role: null, help: "reader" },
] as const;

type People = Awaited<ReturnType<typeof getProjectPeople>>;

export function SimpleTeam({
  projectId,
  loaded,
  people,
}: {
  projectId: string;
  loaded: Loaded;
  people: People;
}) {
  const t = useT();
  const internal = loaded.parties.find((p) => p.kind === "internal");
  const offices = loaded.parties.filter((p) => p.kind !== "internal");
  return (
    <section
      className="flex flex-col gap-8 px-4 pt-8 pb-12 sm:px-6 md:pt-10"
      data-testid="simple-team"
    >
      <ScreenTour screen="team" />
      <div className="flex flex-col gap-1.5">
        <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">{t("simple.team.title")}</h1>
        <p className="text-[0.9375rem] text-muted-foreground">{t("simple.team.intro")}</p>
      </div>
      {internal && <Company party={internal} loaded={loaded} people={people} />}
      <Offices projectId={projectId} offices={offices} loaded={loaded} />
      <Link
        to="/projects/$projectId/parties"
        params={{ projectId }}
        search={{ full: true }}
        className="self-start text-[0.9375rem] font-semibold text-link underline underline-offset-4"
        data-tour="teamFull"
      >
        {t("simple.team.openFull")}
      </Link>
    </section>
  );
}

/** Our own accounts: each with its roles in plain words, then the invitation of a colleague. */
function Company({ party, loaded, people }: { party: Party; loaded: Loaded; people: People }) {
  const t = useT();
  const titleId = useId();
  const active = party.members.filter((m) => !m.revoked);
  const rolesOf = (userId: string) => [
    ...new Set(
      (people.people.find((p) => p.userId === userId)?.roles ?? []).flatMap((r) => {
        const bundle = bundleOf(r);
        return bundle ? [bundle] : [];
      }),
    ),
  ];
  return (
    <section aria-labelledby={titleId} className={card} data-tour="teamCompany">
      <h2 id={titleId} className="text-xl font-semibold">
        {t("simple.team.company")}
      </h2>
      <ul className="flex flex-col divide-y text-[0.9375rem]" data-testid="simple-team-members">
        {active.map((m) => {
          const roles = rolesOf(m.userId);
          return (
            <li key={m.userId} className="flex flex-wrap items-baseline gap-x-2 py-2">
              <span className="font-medium break-all">{m.email}</span>
              {m.userId === people.me && (
                <span className="text-muted-foreground">{t("simple.team.you")}</span>
              )}
              <span className="text-muted-foreground">
                {roles.length === 0
                  ? t("workflow.readerOption")
                  : roles.map((r) => t(`workflow.roles.${r}`)).join(t("simple.team.and"))}
              </span>
            </li>
          );
        })}
      </ul>
      {party.invitations.length > 0 && <PendingInvitations party={party} loaded={loaded} />}
      {loaded.canManage && <InviteColleague party={party} />}
    </section>
  );
}

/** A colleague invited on every work package, with one role chosen from its plain description. */
function InviteColleague({ party }: { party: Party }) {
  const t = useT();
  const id = useId();
  const router = useRouter();
  const hydrated = useHydrated();
  const current = useLocale();
  const invite = useServerFn(inviteMemberFn);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<GrantedRole | null>("producer");
  const [mailLocale, setMailLocale] = useState<Locale>(current);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<PartyRefusal | null>(null);
  const [invited, setInvited] = useState<Invited | null>(null);
  return (
    <form
      aria-labelledby={`${id}-title`}
      className="flex flex-col gap-4 border-t pt-4"
      data-tour="teamInvite"
      data-testid="simple-team-invite"
      onSubmit={async (event) => {
        event.preventDefault();
        setPending(true);
        setInvited(null);
        try {
          const done = await invite({
            data: {
              partyId: party.id,
              email,
              workPackageIds: null,
              confirmedIds: null,
              role,
              locale: mailLocale,
            },
          });
          setError(done.ok ? null : done.error);
          if (done.ok) {
            setInvited({ email, link: done.link, mail: done.mail });
            setEmail("");
            await router.invalidate();
          }
        } finally {
          setPending(false);
        }
      }}
    >
      <h3 id={`${id}-title`} className="text-lg font-semibold">
        {t("simple.team.invite")}
      </h3>
      <div className="flex flex-col gap-2">
        <Label htmlFor={`${id}-email`}>{t("parties.email")}</Label>
        <Input
          id={`${id}-email`}
          type="email"
          required
          maxLength={320}
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          className="max-w-md"
        />
      </div>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 font-medium">{t("simple.team.roleQuestion")}</legend>
        {ROLE_CHOICES.map((c) => (
          <label
            key={c.help}
            className="flex cursor-pointer items-start gap-3 rounded-xl border p-3 has-checked:border-primary has-checked:bg-primary/5"
          >
            <input
              type="radio"
              name={`${id}-role`}
              className="mt-1"
              checked={role === c.role}
              onChange={() => setRole(c.role)}
              // Named by the role alone; its description is read after it.
              aria-labelledby={`${id}-${c.help}`}
              aria-describedby={`${id}-${c.help}-help`}
            />
            <span className="flex flex-col gap-0.5">
              <span id={`${id}-${c.help}`} className="font-medium">
                {c.role ? t(`workflow.roles.${c.role}`) : t("workflow.readerOption")}
              </span>
              <span id={`${id}-${c.help}-help`} className="text-sm text-muted-foreground">
                {t(`workflow.roleHelp.${c.help}`)}
              </span>
            </span>
          </label>
        ))}
      </fieldset>
      <div className="flex flex-col gap-2">
        <Label htmlFor={`${id}-locale`}>{t("parties.mailLanguage")}</Label>
        <select
          id={`${id}-locale`}
          className={`${selectClass} max-w-xs`}
          value={mailLocale}
          onChange={(e) => setMailLocale(e.target.value as Locale)}
        >
          {locales.map((l) => (
            <option key={l} value={l} lang={l}>
              {catalogs[l].languageName}
            </option>
          ))}
        </select>
      </div>
      <p className="text-sm text-muted-foreground">{t("simple.team.everyPackage")}</p>
      <div>
        <Button type="submit" size="lg" className="min-h-12" disabled={pending || !hydrated}>
          {t("simple.team.send")}
        </Button>
      </div>
      <ErrorAlert error={error} />
      {invited &&
        (invited.link ? (
          <InvitationLink link={invited.link} failed={invited.mail === "failed"} />
        ) : (
          <p role="status" className="text-[0.9375rem]">
            {t("parties.link.sent", { email: invited.email })}
          </p>
        ))}
      <p className="text-sm text-muted-foreground">{t("workflow.ownerHasAll")}</p>
    </form>
  );
}

/** The design offices: each with its accounts and invitations, then a new one. */
function Offices({
  projectId,
  offices,
  loaded,
}: {
  projectId: string;
  offices: Party[];
  loaded: Loaded;
}) {
  const t = useT();
  const titleId = useId();
  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-4" data-tour="teamOffices">
      <div className="flex flex-col gap-1">
        <h2 id={titleId} className="text-xl font-semibold">
          {t("simple.team.offices")}
        </h2>
        <p className="text-[0.9375rem] text-muted-foreground">{t("parties.externalReads")}</p>
      </div>
      <Packages projectId={projectId} loaded={loaded} />
      {offices.length === 0 && (
        <p className="text-[0.9375rem] text-muted-foreground">{t("simple.team.noOffice")}</p>
      )}
      {offices.map((office) => (
        <Office key={office.id} office={office} loaded={loaded} />
      ))}
      {loaded.canManage && <NewOffice projectId={projectId} />}
    </section>
  );
}

function Office({ office, loaded }: { office: Party; loaded: Loaded }) {
  const t = useT();
  const titleId = useId();
  const [invited, setInvited] = useState<Invited | null>(null);
  const invite = useServerFn(inviteMemberFn);
  const active = office.members.filter((m) => !m.revoked);
  return (
    <section aria-labelledby={titleId} className={card} data-testid="simple-team-office">
      <h3 id={titleId} className="text-lg font-semibold break-words">
        {office.name}
      </h3>
      {active.length === 0 ? (
        <p className="text-[0.9375rem] text-muted-foreground">{t("parties.noMembers")}</p>
      ) : (
        <ul className="flex flex-col divide-y text-[0.9375rem]">
          {active.map((m) => (
            <li key={m.userId} className="flex flex-wrap items-baseline gap-x-2 py-2">
              <span className="font-medium break-all">{m.email}</span>
              <span className="text-muted-foreground">
                {loaded.workPackages
                  .filter((wp) => m.workPackageIds.includes(wp.id))
                  .map((wp) => wp.code)
                  .join(", ") || t("parties.noPackage")}
              </span>
            </li>
          ))}
        </ul>
      )}
      {office.invitations.length > 0 && (
        <PendingInvitations party={office} loaded={loaded} level={4} />
      )}
      {loaded.canManage && loaded.workPackages.length > 0 && (
        <div className="flex flex-col gap-2 border-t pt-4" data-tour="teamOfficeInvite">
          <h4 className="font-semibold">{t("simple.team.inviteOffice")}</h4>
          <p className="text-sm text-muted-foreground">{t("simple.team.officeReads")}</p>
          <AccessForm
            party={office}
            loaded={loaded}
            withEmail
            submitLabel="parties.add"
            onSubmit={async (email, workPackageIds, confirmedIds, invitation) => {
              const done = await invite({
                data: { partyId: office.id, email, workPackageIds, confirmedIds, ...invitation },
              });
              if (done.ok) setInvited({ email, link: done.link, mail: done.mail });
              return done;
            }}
          />
        </div>
      )}
      {invited &&
        (invited.link ? (
          <InvitationLink link={invited.link} failed={invited.mail === "failed"} />
        ) : (
          <p role="status" className="text-[0.9375rem]">
            {t("parties.link.sent", { email: invited.email })}
          </p>
        ))}
    </section>
  );
}

/** A design office reads by work package: the project's packages, and a new one. */
function Packages({ projectId, loaded }: { projectId: string; loaded: Loaded }) {
  const t = useT();
  const id = useId();
  const router = useRouter();
  const hydrated = useHydrated();
  const create = useServerFn(createWorkPackageFn);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  return (
    <div className={card} data-tour="teamPackages">
      <h3 className="text-lg font-semibold">{t("simple.team.packages")}</h3>
      {loaded.workPackages.length === 0 ? (
        <p className="text-[0.9375rem] text-muted-foreground">
          {t(loaded.canManage ? "simple.team.noPackage" : "simple.team.noPackageYet")}
        </p>
      ) : (
        <ul className="flex flex-wrap gap-2 text-[0.9375rem]" data-testid="simple-team-packages">
          {loaded.workPackages.map((wp) => (
            <li key={wp.id} className="rounded-full border px-3 py-1">
              <span className="font-medium">{wp.code}</span> {wp.name}
            </li>
          ))}
        </ul>
      )}
      {loaded.canManage && (
        <form
          aria-label={t("contract.addWorkPackage")}
          className="flex flex-wrap items-end gap-3"
          onSubmit={async (event) => {
            event.preventDefault();
            const form = event.currentTarget;
            const values = new FormData(form);
            setPending(true);
            try {
              const done = await create({
                data: {
                  projectId,
                  code: String(values.get("code")),
                  name: String(values.get("name")),
                  trade: String(values.get("trade")) as Trade,
                },
              });
              setFailed(done.ok ? null : done.error);
              if (done.ok) {
                form.reset();
                await router.invalidate();
              }
            } finally {
              setPending(false);
            }
          }}
        >
          <div className="flex flex-col gap-2">
            <Label htmlFor={`${id}-code`}>{t("contract.code")}</Label>
            <Input id={`${id}-code`} name="code" required maxLength={50} className="w-28" />
          </div>
          <div className="flex min-w-48 flex-1 flex-col gap-2">
            <Label htmlFor={`${id}-name`}>{t("contract.name")}</Label>
            <Input id={`${id}-name`} name="name" required maxLength={200} />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor={`${id}-trade`}>{t("contract.trade")}</Label>
            <select id={`${id}-trade`} name="trade" className={selectClass} defaultValue="hvac">
              {TRADES.map((trade) => (
                <option key={trade} value={trade}>
                  {t(`trades.${trade}`)}
                </option>
              ))}
            </select>
          </div>
          <Button type="submit" variant="outline" disabled={pending || !hydrated}>
            {t("contract.addWorkPackage")}
          </Button>
          {failed && (
            <p role="alert" className="basis-full text-sm text-destructive">
              {t(`workflow.errors.${failed}` as MessageKey)}
            </p>
          )}
        </form>
      )}
    </div>
  );
}

function NewOffice({ projectId }: { projectId: string }) {
  const t = useT();
  const id = useId();
  const router = useRouter();
  const hydrated = useHydrated();
  const create = useServerFn(createPartyFn);
  const [error, setError] = useState<PartyRefusal | null>(null);
  const [pending, setPending] = useState(false);
  return (
    <form
      className="flex flex-wrap items-end gap-3"
      data-tour="teamNewOffice"
      onSubmit={async (event) => {
        event.preventDefault();
        const form = event.currentTarget;
        const name = String(new FormData(form).get("name"));
        setPending(true);
        try {
          const done = await create({ data: { projectId, name } });
          setError(done.ok ? null : done.error);
          if (done.ok) {
            form.reset();
            await router.invalidate();
          }
        } finally {
          setPending(false);
        }
      }}
    >
      <div className="flex min-w-56 flex-1 flex-col gap-2">
        <Label htmlFor={`${id}-name`}>{t("simple.team.newOffice")}</Label>
        <Input id={`${id}-name`} name="name" required maxLength={200} />
      </div>
      <Button type="submit" variant="outline" disabled={pending || !hydrated}>
        {t("simple.team.addOffice")}
      </Button>
      <ErrorAlert error={error} />
    </form>
  );
}
