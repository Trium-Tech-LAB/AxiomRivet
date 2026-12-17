import { createFileRoute, Link, useHydrated, useNavigate, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { FeedbackButton } from "@/components/feedback/FeedbackButton";
import { SimpleInterfaces } from "@/components/simple/SimpleInterfaces";
import { SourceButton } from "@/components/source/SourceViewer";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useT } from "@/i18n";
import {
  createInterfaceFn,
  decideInterfaceFn,
  findInterfaceRemarks,
  getInterfaces,
  type InterfaceError,
  interfacesSearch,
  linkInterfaceFn,
  runInterfaceProposal,
  setInterfaceDueFn,
  setInterfaceStatusFn,
} from "@/lib/interfaces/interfaces";
import type {
  InterfaceCitation,
  InterfaceItem,
  InterfaceRegister,
} from "@/lib/interfaces/interfaces.server";
import { cellOf, type Pair } from "@/lib/interfaces/matrix";
import { addPrerequisite, type SteeringError } from "@/lib/register/steering";

export const Route = createFileRoute("/_app/projects/$projectId_/interfaces")({
  validateSearch: interfacesSearch,
  loaderDeps: ({ search }) => ({ fragment: search.fragment }),
  loader: ({ params, deps }) =>
    getInterfaces({ data: { projectId: params.projectId, fragment: deps.fragment } }),
  component: InterfacesScreen,
});

/** The simple interface decides the proposals one at a time; `full` opens this screen. */
function InterfacesScreen() {
  const data = Route.useLoaderData();
  const search = Route.useSearch();
  const { projectId } = Route.useParams();
  const { uiMode } = Route.useRouteContext().preferences;
  if (uiMode === "simple" && !search.full && !search.fragment && data.readable && data.canWrite)
    return <SimpleInterfaces projectId={projectId} items={data.items} packages={data.packages} />;
  return <InterfacesPage />;
}

type Register = InterfaceRegister & {
  canWrite: boolean;
  fragment: { id: string; text: string; fileName: string } | null;
};
const STATES = ["to_agree", "agreed", "done", "disputed"] as const;

function InterfacesPage() {
  const t = useT();
  const data = Route.useLoaderData();
  const [pair, setPair] = useState<Pair | null>(null);
  return (
    <section className="flex max-w-6xl flex-col gap-6 px-5 pt-2 pb-10">
      <div className="flex max-w-3xl flex-col gap-2">
        <h1 className="text-[1.75rem] leading-tight font-bold tracking-tight">
          {t("interfaces.title")}
        </h1>
        <p className="text-sm text-muted-foreground">{t("interfaces.intro")}</p>
        <p className="text-sm text-muted-foreground" data-testid="interfaces-reliability">
          {t("interfaces.reliability")}
        </p>
      </div>
      {!data.readable ? (
        <p className="text-sm text-muted-foreground">{t("interfaces.notReadable")}</p>
      ) : data.packages.length < 2 ? (
        <p className="text-sm text-muted-foreground" data-testid="interfaces-empty">
          {t("interfaces.empty")}
        </p>
      ) : (
        <>
          {data.canWrite && <ProposeButton />}
          {data.canWrite && data.fragment && (
            <NewItemForm data={data} fragment={data.fragment} pair={pair} />
          )}
          <Matrix data={data} pair={pair} onSelect={setPair} />
          {pair && <Cell data={data} pair={pair} />}
        </>
      )}
    </section>
  );
}

function ProposeButton() {
  const t = useT();
  const router = useRouter();
  const hydrated = useHydrated();
  const { projectId } = Route.useParams();
  const run = useServerFn(runInterfaceProposal);
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  return (
    <div className="flex flex-col gap-2">
      <div>
        <Button
          type="button"
          // A long label wraps on a phone rather than pushing the page sideways.
          className="h-auto min-h-8 py-1.5 text-left whitespace-normal"
          disabled={!hydrated || pending}
          onClick={async () => {
            setPending(true);
            setResult(null);
            const r = await run({ data: { projectId } });
            setPending(false);
            setResult(
              r.ok
                ? t("interfaces.run.done", {
                    proposed: r.proposed,
                    examined: r.examined,
                    refused: r.refused.length,
                    remaining: r.remaining,
                  })
                : t(`interfaces.run.${r.error}`),
            );
            await router.invalidate();
          }}
        >
          {t("interfaces.run.button")}
        </Button>
      </div>
      <p className="text-sm text-muted-foreground">{t("interfaces.run.explain")}</p>
      {result && (
        <p role="status" className="text-sm" data-testid="interfaces-run">
          {result}
        </p>
      )}
    </div>
  );
}

function Matrix({
  data,
  pair,
  onSelect,
}: {
  data: Register;
  pair: Pair | null;
  onSelect: (pair: Pair) => void;
}) {
  const t = useT();
  const label = (id: string) => data.packages.find((p) => p.id === id)?.code ?? "";
  return (
    <div className="flex flex-col gap-2">
      <h2 className="text-lg font-semibold">
        {t(data.coordinator ? "interfaces.matrix.headingAll" : "interfaces.matrix.heading")}
      </h2>
      <p className="text-sm text-muted-foreground">{t("interfaces.matrix.explain")}</p>
      <div className="overflow-x-auto">
        <table className="text-sm" data-testid="interfaces-matrix">
          <thead>
            <tr>
              <th className="p-2 text-left font-medium">
                {t(data.coordinator ? "interfaces.matrix.packages" : "interfaces.matrix.ours")}
              </th>
              {data.packages.map((p) => (
                <th key={p.id} scope="col" className="p-2 font-medium" title={p.name}>
                  {p.code}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.rows.map((row) => (
              <tr key={row} className="border-t">
                <th scope="row" className="p-2 text-left font-medium">
                  {label(row)}
                </th>
                {data.packages.map((col) => {
                  if (col.id === row)
                    return (
                      <td
                        key={col.id}
                        className="p-2 text-center text-muted-foreground"
                        aria-hidden="true"
                      >
                        -
                      </td>
                    );
                  const { validated, proposed, flagged } = cellOf(data.items, [row, col.id]);
                  const selected = pair?.[0] === row && pair[1] === col.id;
                  return (
                    <td key={col.id} className="p-1 text-center">
                      <Button
                        type="button"
                        size="sm"
                        variant={selected ? "default" : "ghost"}
                        data-testid={`interfaces-cell-${label(row)}-${col.code}`}
                        aria-label={t("interfaces.matrix.cell", {
                          a: label(row),
                          b: col.code,
                          validated,
                          proposed,
                        })}
                        onClick={() => onSelect([row, col.id])}
                      >
                        {validated}
                        {proposed > 0 && ` + ${proposed}`}
                        {flagged > 0 && " ?"}
                      </Button>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted-foreground">{t("interfaces.matrix.legend")}</p>
    </div>
  );
}

function Cell({ data, pair }: { data: Register; pair: Pair }) {
  const t = useT();
  const code = (id: string) => data.packages.find((p) => p.id === id)?.code ?? "";
  const { listed: items, rejected } = cellOf(data.items, pair);
  const links = data.entryLinks.filter(
    (l) =>
      (l.fromPackage === pair[0] && l.toPackage === pair[1]) ||
      (l.fromPackage === pair[1] && l.toPackage === pair[0]),
  );
  return (
    <div className="flex flex-col gap-3" data-testid="interfaces-cell">
      <h2 className="text-lg font-semibold">
        {t("interfaces.cell.heading", { a: code(pair[0]), b: code(pair[1]) })}
      </h2>
      {items.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("interfaces.cell.none")}</p>
      ) : (
        items.map((item) => <ItemCard key={item.id} item={item} data={data} siblings={items} />)
      )}
      {rejected > 0 && (
        <p className="text-xs text-muted-foreground">
          {t("interfaces.cell.rejected", { count: rejected })}
        </p>
      )}
      {data.canWrite && !data.fragment && <ByHandHint />}
      <div className="flex flex-col gap-1">
        <h3 className="font-medium">{t("interfaces.cell.entryLinks")}</h3>
        {links.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("interfaces.cell.noEntryLinks")}</p>
        ) : (
          <ul className="text-sm" data-testid="interfaces-entry-links">
            {links.map((l) => (
              <li key={`${l.fromCode}-${l.toCode}-${l.kind}`}>
                {l.fromCode} → {l.toCode} ({t(`links.kinds.${l.kind}`)})
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function CitationLine({
  citation,
  code,
}: {
  citation: Pick<InterfaceCitation, "fragmentId" | "passage" | "assigns"> & {
    documentName?: string | null;
    inForce?: boolean;
  };
  code: (id: string) => string;
}) {
  const t = useT();
  return (
    <li className="flex items-start gap-2">
      <SourceButton source={{ fragmentId: citation.fragmentId, passage: citation.passage }} />
      <span>
        <q>{citation.passage}</q>
        {citation.documentName && (
          <span className="text-muted-foreground"> · {citation.documentName}</span>
        )}
        <span className="text-muted-foreground">
          {" · "}
          {citation.assigns
            ? t("interfaces.item.assigns", { code: code(citation.assigns) })
            : t("interfaces.item.mentions")}
        </span>
        {citation.inForce === false && (
          <Badge variant="outline" className="ml-2" data-testid="interface-citation-stale">
            {t("interfaces.item.notInForce")}
          </Badge>
        )}
      </span>
    </li>
  );
}

function ItemCard({
  item,
  data,
  siblings,
}: {
  item: InterfaceItem;
  data: Register;
  siblings: InterfaceItem[];
}) {
  const t = useT();
  const code = (id: string) => data.packages.find((p) => p.id === id)?.code ?? "";
  return (
    <article
      id={`item-${item.id}`}
      className="flex flex-col gap-2 rounded-md border p-3 text-sm"
      data-testid="interface-item"
    >
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={item.review === "validated" ? "default" : "secondary"}>
          {t(`interfaces.review.${item.review}`)}
        </Badge>
        {item.review === "validated" && (
          <Badge variant="outline" data-testid="interface-status">
            {t(`interfaces.states.${item.status?.status ?? "to_agree"}`)}
          </Badge>
        )}
        <span className="font-medium" data-testid="interface-subject">
          {item.subject}
        </span>
      </div>
      {item.indicative && (
        <p className="text-xs text-muted-foreground" data-testid="interface-indicative">
          {t("validation.featureIndicative")}
        </p>
      )}
      <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1">
        <dt className="text-muted-foreground">{code(item.sideA)}</dt>
        <dd>{item.providesA ?? t("interfaces.item.notStated")}</dd>
        <dt className="text-muted-foreground">{code(item.sideB)}</dt>
        <dd>{item.providesB ?? t("interfaces.item.notStated")}</dd>
        {item.location && (
          <>
            <dt className="text-muted-foreground">{t("interfaces.item.location")}</dt>
            <dd>{item.location}</dd>
          </>
        )}
        {item.due && (
          <>
            <dt className="text-muted-foreground">{t("interfaces.item.due")}</dt>
            <dd>{item.due}</dd>
          </>
        )}
      </dl>
      <ul className="flex flex-col gap-1">
        {item.citations.map((c) => (
          <CitationLine key={c.id} citation={c} code={code} />
        ))}
      </ul>
      {item.flag && <FlagBlock item={item} code={code} />}
      {item.status && !item.status.onVersion && (
        <p className="text-xs text-muted-foreground">{t("interfaces.item.statusOnEarlier")}</p>
      )}
      {item.status?.reason && <p className="text-xs text-muted-foreground">{item.status.reason}</p>}
      {item.waitsOn.length > 0 && (
        <ul className="text-xs text-muted-foreground" data-testid="interface-waits-on">
          {item.waitsOn.map((w) => (
            <li key={w.id}>
              {t("interfaces.waitsOn.label")}: {w.label}
            </li>
          ))}
        </ul>
      )}
      {item.links.length > 0 && (
        <ul className="text-xs text-muted-foreground" data-testid="interface-links">
          {item.links.map((l) => (
            <li key={`${l.kind}-${l.id}`} className="flex items-center gap-1">
              <span>
                {t(`interfaces.links.kinds.${l.kind}`)}: {l.label}
              </span>
              {data.canWrite && item.review === "validated" && (
                <UnlinkButton item={item} link={l} />
              )}
            </li>
          ))}
        </ul>
      )}
      {item.origin === "llm" && (
        <FeedbackButton kind="interface_item_version" subjectId={item.versionId} />
      )}
      {data.canWrite && item.review === "proposed" && (
        <DecideForm item={item} data={data} siblings={siblings} />
      )}
      {data.canWrite && item.review === "validated" && <FollowForm item={item} data={data} />}
    </article>
  );
}

function FlagBlock({ item, code }: { item: InterfaceItem; code: (id: string) => string }) {
  const t = useT();
  const flag = item.flag;
  if (!flag) return null;
  return (
    <div
      className="flex flex-col gap-1 rounded-md bg-muted p-2"
      data-testid={`interface-flag-${flag.kind}`}
    >
      <p className="font-medium">
        {flag.kind === "stale"
          ? t("interfaces.flag.stale")
          : flag.kind === "gap"
            ? t("interfaces.flag.gap")
            : t("interfaces.flag.overlap", { codes: flag.assigned.map(code).sort().join(", ") })}
      </p>
      {flag.kind !== "stale" && flag.stale > 0 && (
        <p className="text-xs">{t("interfaces.flag.staleSome", { count: flag.stale })}</p>
      )}
      {flag.kind !== "stale" &&
        flag.uncitedSides.map((side) => (
          <p key={side} className="text-xs">
            {t("interfaces.flag.uncited", { code: code(side === "a" ? item.sideA : item.sideB) })}
          </p>
        ))}
      <ul className="flex flex-col gap-1">
        {flag.citations.map((c) => (
          <CitationLine key={c.id} citation={c} code={code} />
        ))}
      </ul>
      {flag.hidden > 0 && (
        <p className="text-xs">{t("interfaces.flag.hidden", { count: flag.hidden })}</p>
      )}
      <p className="text-xs text-muted-foreground">{t("interfaces.flag.question")}</p>
    </div>
  );
}

function ErrorLine({ error }: { error: InterfaceError | null }) {
  const t = useT();
  if (!error) return null;
  return (
    <p role="alert" className="text-sm text-destructive">
      {t(`interfaces.errors.${error}`)}
    </p>
  );
}

function DecideForm({
  item,
  data,
  siblings,
}: {
  item: InterfaceItem;
  data: Register;
  siblings: InterfaceItem[];
}) {
  const t = useT();
  const router = useRouter();
  const hydrated = useHydrated();
  const decide = useServerFn(decideInterfaceFn);
  const code = (id: string) => data.packages.find((p) => p.id === id)?.code ?? "";
  const [subject, setSubject] = useState(item.subject);
  const [providesA, setProvidesA] = useState(item.providesA ?? "");
  const [providesB, setProvidesB] = useState(item.providesB ?? "");
  const [location, setLocation] = useState(item.location ?? "");
  // The citations of the version, and those of the other items of the same pair a person may add
  // (two items read from each side's piece become one, with both citations).
  const offered = [
    ...item.citations,
    ...siblings.filter((s) => s.id !== item.id).flatMap((s) => s.citations),
  ].filter((c, i, list) => list.findIndex((x) => x.id === c.id) === i);
  const [kept, setKept] = useState<Record<string, boolean>>(
    Object.fromEntries(item.citations.map((c) => [c.id, true])),
  );
  const [assigns, setAssigns] = useState<Record<string, string>>(
    Object.fromEntries(offered.map((c) => [c.id, c.assigns ?? ""])),
  );
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<InterfaceError | null>(null);
  const submit = async (review: "validated" | "rejected") => {
    setPending(true);
    setError(null);
    const r = await decide({
      data: {
        versionId: item.versionId,
        review,
        subject,
        location,
        sideA: item.sideA,
        sideB: item.sideB,
        providesA,
        providesB,
        citations: offered
          .filter((c) => kept[c.id])
          .map((c) => ({
            fragmentId: c.fragmentId,
            passage: c.passage,
            assigns: assigns[c.id] || null,
          })),
      },
    });
    setPending(false);
    if (!r.ok) setError(r.error);
    else await router.invalidate();
  };
  const id = `decide-${item.id}`;
  return (
    <form className="flex flex-col gap-2 border-t pt-2" onSubmit={(e) => e.preventDefault()}>
      <Label htmlFor={`${id}-subject`}>{t("interfaces.subject")}</Label>
      <Textarea id={`${id}-subject`} value={subject} onChange={(e) => setSubject(e.target.value)} />
      <Label htmlFor={`${id}-a`}>{t("interfaces.item.provides", { code: code(item.sideA) })}</Label>
      <Input id={`${id}-a`} value={providesA} onChange={(e) => setProvidesA(e.target.value)} />
      <Label htmlFor={`${id}-b`}>{t("interfaces.item.provides", { code: code(item.sideB) })}</Label>
      <Input id={`${id}-b`} value={providesB} onChange={(e) => setProvidesB(e.target.value)} />
      <Label htmlFor={`${id}-loc`}>{t("interfaces.item.location")}</Label>
      <Input id={`${id}-loc`} value={location} onChange={(e) => setLocation(e.target.value)} />
      <fieldset className="flex flex-col gap-2">
        <legend className="font-medium">{t("interfaces.decide.citations")}</legend>
        {offered.map((c) => (
          <div key={c.id} className="flex flex-wrap items-center gap-2">
            <input
              type="checkbox"
              id={`${id}-keep-${c.id}`}
              checked={kept[c.id] ?? false}
              onChange={(e) => setKept({ ...kept, [c.id]: e.target.checked })}
            />
            <label htmlFor={`${id}-keep-${c.id}`} className="max-w-xl">
              <q>{c.passage}</q>
            </label>
            <select
              aria-label={t("interfaces.decide.assigns")}
              className="rounded-md border bg-background px-2 py-1"
              value={assigns[c.id] ?? ""}
              onChange={(e) => setAssigns({ ...assigns, [c.id]: e.target.value })}
            >
              <option value="">{t("interfaces.item.mentions")}</option>
              <option value={item.sideA}>
                {t("interfaces.item.assigns", { code: code(item.sideA) })}
              </option>
              <option value={item.sideB}>
                {t("interfaces.item.assigns", { code: code(item.sideB) })}
              </option>
            </select>
          </div>
        ))}
      </fieldset>
      <ErrorLine error={error} />
      <div className="flex gap-2">
        <Button type="button" disabled={!hydrated || pending} onClick={() => submit("validated")}>
          {t("interfaces.decide.validate")}
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={!hydrated || pending}
          onClick={() => submit("rejected")}
        >
          {t("interfaces.decide.reject")}
        </Button>
      </div>
    </form>
  );
}

function FollowForm({ item, data }: { item: InterfaceItem; data: Register }) {
  const t = useT();
  const router = useRouter();
  const hydrated = useHydrated();
  const setStatus = useServerFn(setInterfaceStatusFn);
  const setDue = useServerFn(setInterfaceDueFn);
  const link = useServerFn(linkInterfaceFn);
  const [status, setStatusValue] = useState<(typeof STATES)[number]>(
    item.status?.status ?? "to_agree",
  );
  const [reason, setReason] = useState("");
  const [due, setDueValue] = useState(item.due ?? "");
  const [target, setTarget] = useState("");
  const [waitsOn, setWaitsOn] = useState("");
  const [waitError, setWaitError] = useState<SteeringError | null>(null);
  const addWait = useServerFn(addPrerequisite);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<InterfaceError | null>(null);
  const act = async (call: () => Promise<{ ok: boolean; error?: InterfaceError }>) => {
    setPending(true);
    setError(null);
    const r = await call();
    setPending(false);
    if (!r.ok) setError(r.error ?? "invalid");
    else await router.invalidate();
  };
  const entries = data.entries.filter(
    (e) => e.workPackageId === item.sideA || e.workPackageId === item.sideB,
  );
  const id = `follow-${item.id}`;
  return (
    <div className="flex flex-col gap-2 border-t pt-2">
      <div className="flex flex-wrap items-end gap-2">
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-status`}>{t("interfaces.follow.status")}</Label>
          <select
            id={`${id}-status`}
            className="rounded-md border bg-background px-2 py-1"
            value={status}
            onChange={(e) => setStatusValue(e.target.value as (typeof STATES)[number])}
          >
            {STATES.map((s) => (
              <option key={s} value={s}>
                {t(`interfaces.states.${s}`)}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-reason`}>{t("interfaces.follow.reason")}</Label>
          <Input id={`${id}-reason`} value={reason} onChange={(e) => setReason(e.target.value)} />
        </div>
        <Button
          type="button"
          size="sm"
          disabled={!hydrated || pending}
          onClick={() => act(() => setStatus({ data: { itemId: item.id, status, reason } }))}
        >
          {t("interfaces.follow.record")}
        </Button>
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-due`}>{t("interfaces.item.due")}</Label>
          <Input
            id={`${id}-due`}
            type="date"
            value={due}
            onChange={(e) => setDueValue(e.target.value)}
          />
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={!hydrated || pending}
          onClick={() => act(() => setDue({ data: { itemId: item.id, dueOn: due || null } }))}
        >
          {t("interfaces.follow.setDue")}
        </Button>
      </div>
      {(entries.length > 0 || data.changeOrders.length > 0) && (
        <div className="flex flex-wrap items-end gap-2">
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${id}-link`}>{t("interfaces.links.label")}</Label>
            <select
              id={`${id}-link`}
              className="rounded-md border bg-background px-2 py-1"
              value={target}
              onChange={(e) => setTarget(e.target.value)}
            >
              <option value="">{t("interfaces.links.choose")}</option>
              {entries.map((e) => (
                <option key={e.id} value={`register_entry:${e.id}`}>
                  {e.label}
                </option>
              ))}
              {data.changeOrders.map((o) => (
                <option key={o.id} value={`change_order:${o.id}`}>
                  {t("interfaces.links.changeOrder", { number: o.number })}
                </option>
              ))}
            </select>
          </div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={!hydrated || pending || !target}
            onClick={() => {
              const [kind, targetId] = target.split(":") as [
                "register_entry" | "change_order",
                string,
              ];
              return act(() => link({ data: { itemId: item.id, kind, targetId, linked: true } }));
            }}
          >
            {t("interfaces.links.add")}
          </Button>
        </div>
      )}
      {data.entries.length > 0 && (
        <div className="flex flex-wrap items-end gap-2">
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${id}-waits`}>{t("interfaces.waitsOn.add")}</Label>
            <select
              id={`${id}-waits`}
              className="rounded-md border bg-background px-2 py-1"
              value={waitsOn}
              onChange={(e) => setWaitsOn(e.target.value)}
            >
              <option value="">{t("interfaces.links.choose")}</option>
              {data.entries.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.label}
                </option>
              ))}
            </select>
          </div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={!hydrated || pending || !waitsOn}
            onClick={async () => {
              setPending(true);
              setWaitError(null);
              const r = await addWait({
                data: {
                  prerequisiteEntryId: waitsOn,
                  waitingEntryId: null,
                  waitingItemId: item.id,
                },
              });
              setPending(false);
              if (!r.ok) setWaitError(r.error);
              else {
                setWaitsOn("");
                await router.invalidate();
              }
            }}
          >
            {t("interfaces.links.add")}
          </Button>
        </div>
      )}
      <RemarkLinker item={item} act={act} pending={pending} />
      {waitError && (
        <p role="status" className="text-xs text-destructive">
          {t(`register.errors.${waitError}`)}
        </p>
      )}
      <ErrorLine error={error} />
    </div>
  );
}

/** Where to start an item the model did not propose: a passage chosen on the search screen. */
function ByHandHint() {
  const t = useT();
  const params = Route.useParams();
  return (
    <p className="text-sm text-muted-foreground" data-testid="interfaces-by-hand">
      {t("interfaces.create.hint")}{" "}
      <Link to="/projects/$projectId/search" params={params} className="underline">
        {t("interfaces.create.openSearch")}
      </Link>
    </p>
  );
}

/**
 * An item recorded by a person from a passage chosen on the search screen. It is validated as
 * written; the database checks the passage, the sides and the role, as for a decided proposal.
 */
function NewItemForm({
  data,
  fragment,
  pair,
}: {
  data: Register;
  fragment: NonNullable<Register["fragment"]>;
  pair: Pair | null;
}) {
  const t = useT();
  const router = useRouter();
  const navigate = useNavigate();
  const hydrated = useHydrated();
  const { projectId } = Route.useParams();
  const create = useServerFn(createInterfaceFn);
  const own = data.packages.filter((p) => data.rows.includes(p.id));
  const firstA = pair?.[0] ?? own[0]?.id ?? "";
  const [sideA, setSideA] = useState(firstA);
  const [sideB, setSideB] = useState(
    pair?.[1] ?? data.packages.find((p) => p.id !== firstA)?.id ?? "",
  );
  const [subject, setSubject] = useState("");
  const [providesA, setProvidesA] = useState("");
  const [providesB, setProvidesB] = useState("");
  const [location, setLocation] = useState("");
  const [passage, setPassage] = useState(fragment.text.slice(0, 4000));
  const [assigns, setAssigns] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<InterfaceError | null>(null);
  const code = (id: string) => data.packages.find((p) => p.id === id)?.code ?? "";
  const close = () =>
    navigate({ to: "/projects/$projectId/interfaces", params: { projectId }, search: {} });
  const ready = subject.trim() !== "" && passage.trim() !== "" && sideA !== "" && sideB !== "";
  const id = "new-item";
  return (
    <form
      className="flex max-w-3xl flex-col gap-2 rounded-md border p-3 text-sm"
      data-testid="interfaces-new-item"
      aria-label={t("interfaces.create.heading")}
      onSubmit={async (e) => {
        e.preventDefault();
        if (sideA === sideB) {
          setError("invalid");
          return;
        }
        setPending(true);
        setError(null);
        const r = await create({
          data: {
            projectId,
            subject,
            location,
            sideA,
            sideB,
            providesA,
            providesB,
            citations: [
              { fragmentId: fragment.id, passage, assigns: assigns === "" ? null : assigns },
            ],
          },
        });
        setPending(false);
        if (!r.ok) setError(r.error);
        else {
          await close();
          await router.invalidate();
        }
      }}
    >
      <h2 className="text-lg font-semibold">{t("interfaces.create.heading")}</h2>
      <p className="text-muted-foreground">{t("interfaces.create.explain")}</p>
      <div className="flex flex-wrap gap-4">
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-a`}>{t("interfaces.create.sideA")}</Label>
          <select
            id={`${id}-a`}
            className="rounded-md border bg-background px-2 py-1"
            value={sideA}
            onChange={(e) => {
              const a = e.target.value;
              setSideA(a);
              // Side B never equals side A: take another package when A takes B's.
              if (sideB === a) setSideB(data.packages.find((p) => p.id !== a)?.id ?? "");
              setAssigns("");
            }}
          >
            {own.map((p) => (
              <option key={p.id} value={p.id}>
                {p.code} {p.name}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-b`}>{t("interfaces.create.sideB")}</Label>
          <select
            id={`${id}-b`}
            className="rounded-md border bg-background px-2 py-1"
            value={sideB}
            onChange={(e) => {
              setSideB(e.target.value);
              setAssigns("");
            }}
          >
            {data.packages
              .filter((p) => p.id !== sideA)
              .map((p) => (
                <option key={p.id} value={p.id}>
                  {p.code} {p.name}
                </option>
              ))}
          </select>
        </div>
      </div>
      <Label htmlFor={`${id}-subject`}>{t("interfaces.subject")}</Label>
      <Input id={`${id}-subject`} value={subject} onChange={(e) => setSubject(e.target.value)} />
      <Label htmlFor={`${id}-pa`}>{t("interfaces.item.provides", { code: code(sideA) })}</Label>
      <Input id={`${id}-pa`} value={providesA} onChange={(e) => setProvidesA(e.target.value)} />
      <Label htmlFor={`${id}-pb`}>{t("interfaces.item.provides", { code: code(sideB) })}</Label>
      <Input id={`${id}-pb`} value={providesB} onChange={(e) => setProvidesB(e.target.value)} />
      <Label htmlFor={`${id}-loc`}>{t("interfaces.item.location")}</Label>
      <Input id={`${id}-loc`} value={location} onChange={(e) => setLocation(e.target.value)} />
      <Label htmlFor={`${id}-passage`}>
        {t("interfaces.create.passage", { file: fragment.fileName })}
      </Label>
      <Textarea
        id={`${id}-passage`}
        value={passage}
        onChange={(e) => setPassage(e.target.value)}
        rows={5}
      />
      <p className="text-xs text-muted-foreground">{t("interfaces.create.passageHelp")}</p>
      <Label htmlFor={`${id}-assigns`}>{t("interfaces.decide.assigns")}</Label>
      <select
        id={`${id}-assigns`}
        className="w-fit rounded-md border bg-background px-2 py-1"
        value={assigns}
        onChange={(e) => setAssigns(e.target.value)}
      >
        <option value="">{t("interfaces.item.mentions")}</option>
        {sideA && (
          <option value={sideA}>{t("interfaces.item.assigns", { code: code(sideA) })}</option>
        )}
        {sideB && (
          <option value={sideB}>{t("interfaces.item.assigns", { code: code(sideB) })}</option>
        )}
      </select>
      <ErrorLine error={error} />
      <div className="flex gap-2">
        <Button type="submit" disabled={!hydrated || pending || !ready}>
          {t("interfaces.create.record")}
        </Button>
        <Button type="button" variant="outline" disabled={pending} onClick={() => close()}>
          {t("interfaces.create.cancel")}
        </Button>
      </div>
    </form>
  );
}

/** Finds remarks of the item's two packages (or of none) by words, and links one to the item. */
function RemarkLinker({
  item,
  act,
  pending,
}: {
  item: InterfaceItem;
  act: (call: () => Promise<{ ok: boolean; error?: InterfaceError }>) => Promise<void>;
  pending: boolean;
}) {
  const t = useT();
  const hydrated = useHydrated();
  const { projectId } = Route.useParams();
  const find = useServerFn(findInterfaceRemarks);
  const link = useServerFn(linkInterfaceFn);
  const [words, setWords] = useState("");
  const [found, setFound] = useState<Awaited<ReturnType<typeof findInterfaceRemarks>> | null>(null);
  const [searching, setSearching] = useState(false);
  const linked = new Set(item.links.filter((l) => l.kind === "comment").map((l) => l.id));
  const id = `remark-${item.id}`;
  return (
    <div className="flex flex-col gap-2">
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={async (e) => {
          e.preventDefault();
          if (words.trim().length < 2) return;
          setSearching(true);
          const rows = await find({
            data: { projectId, sideA: item.sideA, sideB: item.sideB, words },
          });
          setSearching(false);
          setFound(rows);
        }}
      >
        <div className="flex flex-col gap-1">
          <Label htmlFor={id}>{t("interfaces.remarks.label")}</Label>
          <Input id={id} value={words} onChange={(e) => setWords(e.target.value)} />
        </div>
        <Button
          type="submit"
          size="sm"
          variant="outline"
          disabled={!hydrated || searching || words.trim().length < 2}
        >
          {t("interfaces.remarks.find")}
        </Button>
      </form>
      {found &&
        (found.length === 0 ? (
          <p className="text-xs text-muted-foreground">{t("interfaces.remarks.none")}</p>
        ) : (
          <ul className="flex flex-col gap-1" data-testid="interface-remark-results">
            {found.map((r) => (
              <li key={r.id} className="flex items-start gap-2 text-xs">
                <span className="flex-1">
                  {r.document && <span className="text-muted-foreground">{r.document} · </span>}
                  {r.text}
                </span>
                {linked.has(r.id) ? (
                  <span className="text-muted-foreground">{t("interfaces.remarks.linked")}</span>
                ) : (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={!hydrated || pending}
                    onClick={() =>
                      act(() =>
                        link({
                          data: { itemId: item.id, kind: "comment", targetId: r.id, linked: true },
                        }),
                      )
                    }
                  >
                    {t("interfaces.links.add")}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        ))}
    </div>
  );
}

/** Takes a link off an item: a new row, the earlier ones stay in the history. */
function UnlinkButton({
  item,
  link,
}: {
  item: InterfaceItem;
  link: InterfaceItem["links"][number];
}) {
  const t = useT();
  const router = useRouter();
  const hydrated = useHydrated();
  const unlink = useServerFn(linkInterfaceFn);
  const [pending, setPending] = useState(false);
  return (
    <Button
      type="button"
      size="sm"
      variant="ghost"
      className="h-auto px-1 py-0 text-xs"
      disabled={!hydrated || pending}
      aria-label={t("interfaces.links.remove", { label: link.label })}
      onClick={async () => {
        setPending(true);
        const r = await unlink({
          data: { itemId: item.id, kind: link.kind, targetId: link.id, linked: false },
        });
        setPending(false);
        if (r.ok) await router.invalidate();
      }}
    >
      {t("interfaces.links.removeShort")}
    </Button>
  );
}
