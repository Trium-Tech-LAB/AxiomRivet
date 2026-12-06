import { createFileRoute, useHydrated, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { FeedbackButton } from "@/components/feedback/FeedbackButton";
import { PieceKind } from "@/components/project/piece";
import { SourceButton } from "@/components/source/SourceViewer";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useLocale, useT } from "@/i18n";
import {
  createPrecedenceGroup,
  listPrecedence,
  recordPrecedence,
} from "@/lib/precedence/precedence";
import { getProject } from "@/lib/projects";

export const Route = createFileRoute("/_app/projects/$projectId_/precedence")({
  loader: async ({ params }) => {
    const data = { projectId: params.projectId };
    const [project, precedence] = await Promise.all([
      getProject({ data }),
      listPrecedence({ data }),
    ]);
    return { project, precedence };
  },
  component: PrecedencePage,
});

type Data = Awaited<ReturnType<typeof listPrecedence>>;
type Group = Data["groups"][number];
type Described = Data["candidates"][number];
type Message = { ok: boolean; text: string } | null;

/** R18: precedence between regulations, standards and the contract as signed. */
function PrecedencePage() {
  const t = useT();
  const { project, precedence } = Route.useLoaderData();
  return (
    <section className="mx-auto flex max-w-6xl flex-col gap-8 px-6 pt-2 pb-10">
      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold tracking-tight">{t("precedence.title")}</h1>
        <p className="text-sm text-muted-foreground">{t("precedence.intro")}</p>
      </div>
      <CreateGroup projectId={project.id} candidates={precedence.candidates} />
      <section aria-labelledby="precedence-list" className="flex flex-col gap-4">
        <h2 id="precedence-list" className="text-lg font-semibold">
          {t("precedence.list")}
        </h2>
        {precedence.groups.length === 0 && (
          <p className="text-sm text-muted-foreground">{t("precedence.empty")}</p>
        )}
        <ul className="flex flex-col gap-4">
          {precedence.groups.map((group) => (
            <GroupCard key={group.id} group={group} />
          ))}
        </ul>
      </section>
    </section>
  );
}

/** Where a requirement comes from: a contract piece and article, or a clause and its edition. */
function Source({ requirement }: { requirement: Described }) {
  const t = useT();
  const s = requirement.source;
  if (s.phase === "contract" || s.phase === "change_order")
    return (
      <>
        {t("precedence.contractSource", {
          kind:
            s.kind === "change_order" && s.kindLabel
              ? t("changeOrders.numbered", { number: s.kindLabel })
              : s.kind
                ? t(`pieceKinds.${s.kind}`)
                : "",
          article: s.article ?? "–",
        })}
      </>
    );
  return (
    <>
      <PieceKind kind={s.kind} />
      {" · "}
      {t("precedence.referenceSource", {
        reference: s.reference ?? "",
        clause: s.clause ?? s.article ?? "–",
        edition: s.editionOn ?? t("precedence.noEdition"),
      })}
      {s.edition && (
        <span className="block text-xs text-muted-foreground" data-testid="precedence-edition">
          {t(
            s.edition === "notRecorded"
              ? "precedence.editionNotRecorded"
              : "precedence.editionRecorded",
          )}
        </span>
      )}
    </>
  );
}

function Value({ requirement }: { requirement: Described }) {
  const t = useT();
  const q = requirement.quantity;
  if (!q) return <>{t("precedence.noValue")}</>;
  return (
    <>
      {t("precedence.valueShown", {
        comparator: t(`requirements.comparators.${q.comparator}`),
        threshold: q.threshold,
        unit: q.unit,
      })}
      {q.tolerance && Number(q.tolerance.replace(",", ".")) !== 0 && (
        <span className="text-muted-foreground">
          {" · "}
          {t("precedence.toleranceShown", { tolerance: q.tolerance, unit: q.unit })}
        </span>
      )}
    </>
  );
}

function CreateGroup({ projectId, candidates }: { projectId: string; candidates: Described[] }) {
  const t = useT();
  const router = useRouter();
  const hydrated = useHydrated();
  const create = useServerFn(createPrecedenceGroup);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<Message>(null);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    setPending(true);
    setMessage(null);
    try {
      const result = await create({
        data: {
          projectId,
          subject: String(form.get("subject") ?? ""),
          requirementIds: form.getAll("requirement").map(String),
        },
      });
      if (result.ok) {
        formElement.reset();
        setMessage({ ok: true, text: t("precedence.created") });
        await router.invalidate();
      } else setMessage({ ok: false, text: t(`precedence.errors.${result.error}`) });
    } finally {
      setPending(false);
    }
  }

  return (
    <form
      className="flex flex-col gap-4 rounded-md border p-4"
      aria-labelledby="precedence-create"
      onSubmit={onSubmit}
    >
      <h2 id="precedence-create" className="text-lg font-semibold">
        {t("precedence.create")}
      </h2>
      <div className="flex flex-col gap-1">
        <Label htmlFor="precedence-subject">{t("precedence.subject")}</Label>
        <Input
          id="precedence-subject"
          name="subject"
          required
          maxLength={500}
          aria-describedby="precedence-subject-hint"
        />
        <p id="precedence-subject-hint" className="text-xs text-muted-foreground">
          {t("precedence.subjectHint")}
        </p>
      </div>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-medium">{t("precedence.members")}</legend>
        {candidates.length === 0 && (
          <p className="text-sm text-muted-foreground">{t("precedence.noCandidates")}</p>
        )}
        {candidates.map((c) => (
          <label
            key={c.requirementId}
            className="flex items-start gap-2 text-sm"
            data-testid="precedence-candidate"
          >
            <input type="checkbox" name="requirement" value={c.requirementId} className="mt-1" />
            <span>
              <span className="font-medium">
                <Source requirement={c} />
              </span>
              {" · "}
              <Value requirement={c} />
              <span className="block text-muted-foreground">{c.text}</span>
            </span>
          </label>
        ))}
      </fieldset>
      {message && (
        <p
          role="status"
          className={message.ok ? "text-sm" : "text-sm text-destructive"}
          data-testid="precedence-create-status"
        >
          {message.text}
        </p>
      )}
      <div>
        <Button type="submit" disabled={pending || !hydrated || candidates.length < 2}>
          {t("precedence.createSubmit")}
        </Button>
      </div>
    </form>
  );
}

function GroupCard({ group }: { group: Group }) {
  const t = useT();
  const date = new Intl.DateTimeFormat(useLocale(), { dateStyle: "short" });
  const decision = group.decision;
  const applying = group.members.find(
    (m) => decision && !decision.stale && m.requirementId === decision.appliesRequirementId,
  );
  const notApplicable = (m: Group["members"][number]) =>
    m.status !== "validated"
      ? "notValidated"
      : m.source.edition === "other"
        ? "otherEdition"
        : m.source.kind === "voluntary_standard"
          ? "notCited"
          : "outOfBaseline";
  return (
    <li className="flex flex-col gap-3 rounded-md border p-4" data-testid="precedence-group">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="font-semibold">{group.subject}</h3>
        <span className="text-xs text-muted-foreground">
          {date.format(new Date(group.createdAt))}
        </span>
      </div>
      <table className="w-full text-sm">
        <thead className="text-left text-xs text-muted-foreground">
          <tr>
            <th className="py-1 pr-3 font-medium">{t("precedence.source")}</th>
            <th className="py-1 pr-3 font-medium">{t("precedence.requirement")}</th>
            <th className="py-1 pr-3 font-medium">{t("precedence.value")}</th>
            <th className="py-1 font-medium">{t("precedence.applicability")}</th>
          </tr>
        </thead>
        <tbody>
          {group.members.map((m) => (
            <tr
              key={m.requirementId}
              className="border-t align-top"
              data-testid="precedence-member"
              data-applies={m === applying ? "true" : "false"}
            >
              <td className="py-2 pr-3">
                <Source requirement={m} />
              </td>
              <td className="py-2 pr-3">
                <p>{m.text}</p>
                {m.passage ? (
                  <div className="mt-1 flex items-start gap-2">
                    <blockquote className="border-l-2 pl-2 text-xs text-muted-foreground">
                      {m.passage}
                    </blockquote>
                    {m.fragmentId && (
                      <SourceButton source={{ fragmentId: m.fragmentId, passage: m.passage }} />
                    )}
                  </div>
                ) : (
                  m.source.phase === "reference" &&
                  m.source.kind !== "regulation" &&
                  !m.source.clause && (
                    <p className="mt-1 text-xs text-muted-foreground">{t("precedence.withheld")}</p>
                  )
                )}
              </td>
              <td className="py-2 pr-3 whitespace-nowrap">
                <Value requirement={m} />
              </td>
              <td className="py-2" data-testid="precedence-applicability">
                {m === applying && <Badge>{t("precedence.appliesBadge")}</Badge>}
                {!applying && m.applies && (
                  <Badge variant="outline">{t("precedence.proposal")}</Badge>
                )}{" "}
                {m.applicable
                  ? t("precedence.applicable")
                  : t(`precedence.notApplicable.${notApplicable(m)}`)}
                {m.citedBy && (
                  <span className="block text-xs text-muted-foreground">
                    {t("precedence.citedBy", {
                      kind: m.citedBy.kind ? t(`pieceKinds.${m.citedBy.kind}`) : "–",
                      article: m.citedBy.article ?? "–",
                    })}
                  </span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="flex flex-col gap-1 rounded-md bg-muted/40 p-3 text-sm">
        <p>
          <span className="font-medium">{t("precedence.proposal")}</span>{" "}
          <Badge variant="outline">{t("validation.featureIndicative")}</Badge>
        </p>
        <p data-testid="precedence-reason">{t(`precedence.reasons.${group.reason}`)}</p>
        {decision && (
          <p data-testid="precedence-decision">
            {decision.basis === "rule"
              ? t("precedence.decidedRule", {
                  who: decision.decidedBy ?? t("precedence.someone"),
                  date: date.format(new Date(decision.decidedAt)),
                })
              : t("precedence.decidedHuman", {
                  who: decision.decidedBy ?? t("precedence.someone"),
                  date: date.format(new Date(decision.decidedAt)),
                  reason: decision.reason ?? "",
                })}
          </p>
        )}
        {decision?.basis === "rule" && (
          <FeedbackButton kind="precedence_decision" subjectId={decision.id} />
        )}
        {decision?.basis === "human" &&
          group.ruled &&
          decision.appliesRequirementId !== group.ruled && (
            <p data-testid="precedence-overridden">{t("precedence.overridden")}</p>
          )}
        {decision?.stale && (
          <p className="text-destructive" data-testid="precedence-stale">
            {t("precedence.stale")}
          </p>
        )}
        {group.ruled && (!decision || decision.stale) && <Record group={group} rule />}
        {group.reason !== "none_applicable" &&
          (group.ruled ? (
            <details>
              <summary className="cursor-pointer text-sm font-medium">
                {t("precedence.decideOtherwise")}
              </summary>
              <Record group={group} rule={false} />
            </details>
          ) : (
            (!decision || decision.stale) && <Record group={group} rule={false} />
          ))}
      </div>
    </li>
  );
}

/** Records the rule's choice, or a person's choice among what applies, with their reason. */
function Record({ group, rule }: { group: Group; rule: boolean }) {
  const t = useT();
  const router = useRouter();
  const hydrated = useHydrated();
  const record = useServerFn(recordPrecedence);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<Message>(null);
  const applicable = group.members.filter((m) => m.applicable);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setPending(true);
    setMessage(null);
    try {
      const result = await record({
        data: rule
          ? { groupId: group.id, requirementId: null, reason: null }
          : {
              groupId: group.id,
              requirementId: String(form.get("applies") ?? ""),
              reason: String(form.get("why") ?? ""),
            },
      });
      if (result.ok) {
        setMessage({ ok: true, text: t("precedence.recorded") });
        await router.invalidate();
      } else setMessage({ ok: false, text: t(`precedence.errors.${result.error}`) });
    } finally {
      setPending(false);
    }
  }

  const id = (name: string) => `${group.id}-${name}`;
  return (
    <form className="mt-2 flex flex-col gap-2" onSubmit={onSubmit}>
      {!rule && (
        <>
          <div className="flex flex-col gap-1">
            <Label htmlFor={id("applies")}>{t("precedence.choose")}</Label>
            <select
              id={id("applies")}
              name="applies"
              className="h-9 rounded-md border bg-background px-2 text-sm"
            >
              {applicable.map((m) => (
                <option key={m.requirementId} value={m.requirementId}>
                  {m.source.reference ?? (m.source.kind ? t(`pieceKinds.${m.source.kind}`) : "")}
                  {" · "}
                  {m.text}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor={id("why")}>{t("precedence.why")}</Label>
            <Textarea id={id("why")} name="why" required maxLength={2000} />
          </div>
        </>
      )}
      {message && (
        <p
          role="status"
          className={message.ok ? "text-sm" : "text-sm text-destructive"}
          data-testid="precedence-record-status"
        >
          {message.text}
        </p>
      )}
      <div>
        <Button type="submit" size="sm" disabled={pending || !hydrated}>
          {t(rule ? "precedence.record" : "precedence.recordHuman")}
        </Button>
      </div>
    </form>
  );
}
