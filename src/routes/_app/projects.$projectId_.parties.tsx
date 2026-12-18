import { createFileRoute, useHydrated, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useId, useState } from "react";
import { z } from "zod";
import {
  AccessForm,
  ActivationList,
  ErrorAlert,
  InvitationLink,
  type Invited,
  type Loaded,
  type Member,
  type Party,
  PendingInvitations,
  type ReadItem,
} from "@/components/parties/PartyParts";
import { QuestionCounts } from "@/components/questions/QuestionCounts";
import { SimpleTeam } from "@/components/simple/SimpleTeam";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useT } from "@/i18n";
import {
  createPartyFn,
  getParties,
  inviteMemberFn,
  type PartyRefusal,
  readListFn,
  reissueLinkFn,
  renamePartyFn,
  revokeMemberFn,
  setScopeFn,
  shareDocumentFn,
} from "@/lib/parties/parties";
import { getProject } from "@/lib/projects";
import { getQuestionCounts } from "@/lib/questions/questions";
import { getProjectPeople } from "@/lib/simple/people";

export const Route = createFileRoute("/_app/projects/$projectId_/parties")({
  // `full` opens this complete screen from the simple interface (docs/UI-SIMPLE.md).
  validateSearch: z.object({ full: z.boolean().optional() }),
  loaderDeps: ({ search }) => ({ full: search.full }),
  loader: async ({ params, context, deps }) => {
    const data = { projectId: params.projectId };
    const simple = context.preferences.uiMode === "simple" && !deps.full;
    const [project, parties, questions, people] = await Promise.all([
      getProject({ data }),
      getParties({ data }),
      simple ? null : getQuestionCounts({ data }),
      simple ? getProjectPeople({ data }) : null,
    ]);
    return { project, parties, questions, people };
  },
  component: Page,
});

/** The simple interface's team screen, or the complete parties screen. */
function Page() {
  const { project, parties, people } = Route.useLoaderData();
  if (people) return <SimpleTeam projectId={project.id} loaded={parties} people={people} />;
  return <PartiesPage />;
}

function PartiesPage() {
  const t = useT();
  const router = useRouter();
  const { project, parties, questions } = Route.useLoaderData();
  const create = useServerFn(createPartyFn);
  const [error, setError] = useState<PartyRefusal | null>(null);
  return (
    <section className="flex max-w-5xl flex-col gap-6 px-5 pt-2 pb-10">
      <div>
        <h1 className="text-[1.75rem] leading-tight font-bold tracking-tight">
          {t("parties.title")}
        </h1>
        <p className="mt-1 max-w-3xl text-sm text-muted-foreground">{t("parties.intro")}</p>
      </div>
      {parties.parties.map((party) => (
        <PartyCard
          key={party.id}
          projectId={project.id}
          party={party}
          loaded={parties}
          questions={questions}
        />
      ))}
      {parties.canManage && (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={async (event) => {
            event.preventDefault();
            const form = event.currentTarget;
            const name = String(new FormData(form).get("name"));
            const done = await create({ data: { projectId: project.id, name } });
            setError(done.ok ? null : done.error);
            if (done.ok) {
              form.reset();
              await router.invalidate();
            }
          }}
        >
          <div className="flex flex-col gap-1">
            <Label htmlFor="party-name">{t("parties.newParty")}</Label>
            <Input id="party-name" name="name" required maxLength={200} className="w-72" />
          </div>
          <Button type="submit" size="sm">
            {t("parties.create")}
          </Button>
        </form>
      )}
      <ErrorAlert error={error} />
    </section>
  );
}

function PartyCard({
  projectId,
  party,
  loaded,
  questions,
}: {
  projectId: string;
  party: Party;
  loaded: Loaded;
  questions: Awaited<ReturnType<typeof getQuestionCounts>> | null;
}) {
  const t = useT();
  const invite = useServerFn(inviteMemberFn);
  const [invited, setInvited] = useState<Invited | null>(null);
  const titleId = useId();
  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-3 rounded-xl border p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 id={titleId} className="text-lg font-semibold">
          {party.kind === "internal" ? t("parties.kinds.internal") : party.name}
        </h2>
        <Badge variant="secondary">{t(`parties.kinds.${party.kind}`)}</Badge>
        {party.kind !== "internal" && loaded.canManage && <RenameParty party={party} />}
      </div>
      <p className="text-sm text-muted-foreground">
        {t(party.kind === "internal" ? "parties.inHouse" : "parties.externalReads")}
      </p>
      {/* R14: until the steering view of R41 shows them. */}
      {party.kind !== "internal" && questions && (
        <QuestionCounts projectId={projectId} partyId={party.id} counts={questions[party.id]} />
      )}
      {party.members.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("parties.noMembers")}</p>
      ) : (
        <ul className="flex flex-col divide-y text-sm">
          {party.members.map((member) => (
            <MemberRow
              key={member.userId}
              projectId={projectId}
              party={party}
              member={member}
              loaded={loaded}
            />
          ))}
        </ul>
      )}
      {party.invitations.length > 0 && <PendingInvitations party={party} loaded={loaded} />}
      {party.kind !== "internal" && <SharedPieces party={party} loaded={loaded} />}
      {loaded.canManage && (
        <AccessForm
          party={party}
          loaded={loaded}
          withEmail
          submitLabel="parties.add"
          onSubmit={async (email, workPackageIds, confirmedIds, invitation) => {
            const done = await invite({
              data: { partyId: party.id, email, workPackageIds, confirmedIds, ...invitation },
            });
            if (done.ok) setInvited({ email, link: done.link, mail: done.mail });
            return done;
          }}
        />
      )}
      {invited &&
        (invited.link ? (
          <InvitationLink link={invited.link} failed={invited.mail === "failed"} />
        ) : (
          <p role="status" className="text-sm">
            {t("parties.link.sent", { email: invited.email })}
          </p>
        ))}
    </section>
  );
}

/** An external party's name, renamed by an administrator; its accounts and history stay. */
function RenameParty({ party }: { party: Party }) {
  const t = useT();
  const router = useRouter();
  const rename = useServerFn(renamePartyFn);
  const hydrated = useHydrated();
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<PartyRefusal | null>(null);
  if (!editing)
    return (
      <Button
        size="sm"
        variant="ghost"
        className="h-7 px-2"
        disabled={!hydrated}
        onClick={() => setEditing(true)}
      >
        {t("parties.rename")}
      </Button>
    );
  return (
    <form
      className="flex flex-wrap items-center gap-2"
      onSubmit={async (event) => {
        event.preventDefault();
        const name = String(new FormData(event.currentTarget).get("name") ?? "");
        const done = await rename({ data: { partyId: party.id, name } });
        setError(done.ok ? null : done.error);
        if (done.ok) {
          setEditing(false);
          await router.invalidate();
        }
      }}
    >
      <Input
        name="name"
        required
        maxLength={200}
        defaultValue={party.name ?? ""}
        aria-label={t("parties.partyName")}
        className="h-8 w-64"
      />
      <Button type="submit" size="sm">
        {t("parties.save")}
      </Button>
      <Button type="button" size="sm" variant="outline" onClick={() => setEditing(false)}>
        {t("parties.cancel")}
      </Button>
      <ErrorAlert error={error} />
    </form>
  );
}

/**
 * Pieces shared one by one with an external party, beyond what its work packages open (R11): an
 * administrator or change manager shares or withdraws each; the CCAP, the DPGF and the client's
 * returns are never shared.
 */
function SharedPieces({ party, loaded }: { party: Party; loaded: Loaded }) {
  const t = useT();
  const router = useRouter();
  const share = useServerFn(shareDocumentFn);
  const hydrated = useHydrated();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<PartyRefusal | null>(null);
  const shared = loaded.shareable.filter((d) => party.sharedIds.includes(d.id));
  const others = loaded.shareable.filter((d) => !party.sharedIds.includes(d.id));
  async function act(documentId: string, action: "share" | "withdraw", fileName: string) {
    const question =
      action === "share" ? "parties.shares.confirm" : "parties.shares.confirmWithdraw";
    if (!window.confirm(t(question, { piece: fileName, party: party.name ?? "" }))) return;
    setPending(true);
    try {
      const done = await share({ data: { documentId, partyId: party.id, action } });
      setError(done.ok ? null : done.error);
      if (done.ok) await router.invalidate();
    } finally {
      setPending(false);
    }
  }
  return (
    <div className="flex flex-col gap-2 text-sm" data-testid="shared-pieces">
      <h3 className="font-medium">{t("parties.shares.title")}</h3>
      <p className="text-muted-foreground">{t("parties.shares.intro")}</p>
      {shared.length === 0 ? (
        <p className="text-muted-foreground">{t("parties.shares.none")}</p>
      ) : (
        <ul className="flex flex-col gap-1">
          {shared.map((d) => (
            <li key={d.id} className="flex flex-wrap items-center gap-2" data-testid="shared-piece">
              <span>{d.fileName}</span>
              {loaded.canShare && (
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-7 px-2"
                  disabled={pending}
                  onClick={() => void act(d.id, "withdraw", d.fileName)}
                >
                  {t("parties.shares.withdraw")}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {loaded.canShare && others.length > 0 && (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            const id = String(new FormData(event.currentTarget).get("piece") ?? "");
            const piece = others.find((d) => d.id === id);
            if (piece) void act(piece.id, "share", piece.fileName);
          }}
        >
          <div className="flex flex-col gap-1">
            <Label htmlFor={`share-${party.id}`}>{t("parties.shares.piece")}</Label>
            <select
              id={`share-${party.id}`}
              name="piece"
              className="h-9 max-w-md rounded-md border bg-background px-2 text-sm"
            >
              {others.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.fileName}
                </option>
              ))}
            </select>
          </div>
          <Button type="submit" size="sm" variant="outline" disabled={pending || !hydrated}>
            {t("parties.shares.share")}
          </Button>
        </form>
      )}
      <ErrorAlert error={error} />
    </div>
  );
}

function MemberRow({
  projectId,
  party,
  member,
  loaded,
}: {
  projectId: string;
  party: Party;
  member: Member;
  loaded: Loaded;
}) {
  const t = useT();
  const router = useRouter();
  const setScope = useServerFn(setScopeFn);
  const revoke = useServerFn(revokeMemberFn);
  const readList = useServerFn(readListFn);
  const reissue = useServerFn(reissueLinkFn);
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<PartyRefusal | null>(null);
  // What a revoked external account would read again, waiting for a confirmation.
  const [restoring, setRestoring] = useState<ReadItem[] | null>(null);
  const [link, setLink] = useState<string | null | undefined>(undefined);
  const revokeOrRestore = async (confirmedIds: string[] | null) => {
    const done = await revoke({
      data: { projectId, userId: member.userId, restore: member.revoked, confirmedIds },
    });
    setError(done.ok ? null : done.error);
    setRestoring(null);
    if (done.ok) await router.invalidate();
  };
  const codes = loaded.workPackages
    .filter((wp) => member.workPackageIds.includes(wp.id))
    .map((wp) => wp.code);
  return (
    <li className="flex flex-col gap-2 py-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">{member.email}</span>
        {member.scopeAll && member.narrowedTo ? (
          member.narrowedTo.map((domain) => (
            <Badge key={domain} variant="secondary">
              {t(`accounts.domains.names.${domain}`)}
            </Badge>
          ))
        ) : member.scopeAll ? (
          <Badge variant="secondary">{t("parties.allPackages")}</Badge>
        ) : codes.length === 0 ? (
          <Badge variant="outline">{t("parties.noPackage")}</Badge>
        ) : (
          codes.map((code) => (
            <Badge key={code} variant="secondary">
              {code}
            </Badge>
          ))
        )}
        {member.revoked && <Badge variant="destructive">{t("parties.revoked")}</Badge>}
        <span className="flex-1" />
        {loaded.canManage && !member.revoked && (
          <Button size="sm" variant="outline" onClick={() => setEditing(!editing)}>
            {t("parties.changePackages")}
          </Button>
        )}
        {loaded.canManage && !member.revoked && (
          <Button
            size="sm"
            variant="outline"
            onClick={async () => {
              const done = await reissue({ data: { projectId, userId: member.userId } });
              setError(done.ok ? null : done.error);
              setLink(done.ok ? done.link : undefined);
            }}
          >
            {t("parties.newLink")}
          </Button>
        )}
        {loaded.canManage && (
          <Button
            size="sm"
            variant="outline"
            onClick={async () => {
              if (!member.revoked || party.kind === "internal") return void revokeOrRestore(null);
              const list = await readList({ data: { partyId: party.id, workPackageIds: [] } });
              setError(list.ok ? null : list.error);
              setRestoring(list.ok ? list.items : null);
            }}
          >
            {member.revoked ? t("parties.restore") : t("parties.revoke")}
          </Button>
        )}
      </div>
      <ErrorAlert error={error} />
      {link && <InvitationLink link={link} />}
      {restoring && (
        <ActivationList
          party={party}
          items={restoring}
          pending={false}
          onConfirm={() => void revokeOrRestore(restoring.map((item) => item.id))}
          onCancel={() => setRestoring(null)}
        />
      )}
      {editing && (
        <AccessForm
          party={party}
          loaded={loaded}
          initial={member}
          submitLabel="parties.save"
          onSubmit={async (_email, workPackageIds, confirmedIds) => {
            const done = await setScope({
              data: { projectId, userId: member.userId, workPackageIds, confirmedIds },
            });
            if (done.ok) setEditing(false);
            return done;
          }}
        />
      )}
    </li>
  );
}
