import { createFileRoute, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useId, useState } from "react";
import { PendingLinks, type PendingPiece } from "@/components/project/PendingLinks";
import { FragmentLocation } from "@/components/project/piece";
import { SourceButton } from "@/components/source/SourceViewer";
import { OfferBeside } from "@/components/tender/OfferBeside";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { type MessageKey, useT } from "@/i18n";
import {
  amendRequirementFn,
  type ChangeOrderStatus,
  getChangeOrders,
  importChangeOrder,
  linkChangeOrderRemarkFn,
  nextStatuses,
  recordChangeOrderStatusFn,
  withdrawRequirementFn,
} from "@/lib/change-orders/change-orders";
import { listPendingLinks } from "@/lib/contract/contract";
import { getProject } from "@/lib/projects";
import { COMPARATORS, QUANTITY_KINDS } from "@/lib/requirements/values";
import { selectClass } from "@/lib/utils";

export const Route = createFileRoute("/_app/projects/$projectId_/change-orders")({
  loader: async ({ params }) => {
    const data = { projectId: params.projectId };
    const [project, changeOrders, pendingLinks] = await Promise.all([
      getProject({ data }),
      getChangeOrders({ data }),
      listPendingLinks({ data }),
    ]);
    return { project, changeOrders, pendingLinks };
  },
  component: ChangeOrdersPage,
});

type Data = Awaited<ReturnType<typeof getChangeOrders>>;
type ChangeOrder = Data["changeOrders"][number];
type Notice = { kind: "error" | "done"; key: MessageKey; values?: Record<string, string> } | null;

const utc = (iso: string) => iso.slice(0, 16).replace("T", " ");

/** Maps a server outcome to the notice shown at the top of the page. */
function noticeOf(
  outcome: { ok: true } | { ok: false; error: string },
  done: MessageKey | null,
): Notice {
  if (outcome.ok) return done ? { kind: "done", key: done } : null;
  const key = `changeOrders.errors.${outcome.error}`;
  return { kind: "error", key: key as MessageKey };
}

function ChangeOrdersPage() {
  const t = useT();
  const { project, changeOrders: data, pendingLinks } = Route.useLoaderData();
  const [notice, setNotice] = useState<Notice>(null);
  return (
    <section className="flex max-w-5xl flex-col gap-8 px-5 pt-2 pb-10">
      <div className="flex flex-col gap-2">
        <h1 className="text-[1.75rem] leading-tight font-bold tracking-tight">
          {t("changeOrders.title")}
        </h1>
        <p className="text-sm text-muted-foreground">{t("changeOrders.intro")}</p>
      </div>
      {notice && (
        <Alert variant={notice.kind === "error" ? "destructive" : "default"} role="status">
          <AlertDescription>{t(notice.key, notice.values)}</AlertDescription>
        </Alert>
      )}
      {data.canEdit && (
        <ImportForm
          projectId={project.id}
          data={data}
          pendingLinks={pendingLinks}
          onNotice={setNotice}
        />
      )}
      {data.changeOrders.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("changeOrders.none")}</p>
      ) : (
        data.changeOrders.map((order) => (
          <ChangeOrderCard key={order.documentId} order={order} data={data} onNotice={setNotice} />
        ))
      )}
      <Remarks data={data} onNotice={setNotice} />
    </section>
  );
}

function ImportForm({
  projectId,
  data,
  pendingLinks,
  onNotice,
}: {
  projectId: string;
  data: Data;
  pendingLinks: PendingPiece[];
  onNotice: (n: Notice) => void;
}) {
  const t = useT();
  const id = useId();
  const router = useRouter();
  const upload = useServerFn(importChangeOrder);
  const [pending, setPending] = useState(false);
  return (
    <>
      <form
        aria-label={t("changeOrders.importTitle")}
        className="flex flex-col gap-3 rounded-lg border p-4"
        onSubmit={async (event) => {
          event.preventDefault();
          const form = event.currentTarget;
          const values = new FormData(form);
          const body = new FormData();
          body.set("projectId", projectId);
          const file = values.get("file");
          if (file instanceof File) body.set("file", file);
          body.set(
            "changeOrder",
            JSON.stringify({
              number: String(values.get("number") ?? ""),
              workPackageIds: values.getAll("workPackage"),
            }),
          );
          setPending(true);
          try {
            const outcome = await upload({ data: body });
            if (outcome.ok) {
              onNotice({ kind: "done", key: "changeOrders.imported" });
              form.reset();
              await router.invalidate();
            } else
              onNotice(
                outcome.error === "otherNumber"
                  ? {
                      kind: "error",
                      key: "changeOrders.errors.otherNumber",
                      values: { existing: outcome.existing },
                    }
                  : {
                      kind: "error",
                      key: (outcome.error === "duplicateNumber" ||
                      outcome.error === "notChangeOrder"
                        ? `changeOrders.errors.${outcome.error}`
                        : `import.errors.${outcome.error}`) as MessageKey,
                    },
              );
          } finally {
            setPending(false);
          }
        }}
      >
        <h2 className="text-lg font-semibold">{t("changeOrders.importTitle")}</h2>
        <div className="flex flex-wrap items-end gap-3">
          <div className="flex flex-col gap-2">
            <Label htmlFor={`${id}-file`}>{t("changeOrders.file")}</Label>
            <Input id={`${id}-file`} name="file" type="file" accept=".pdf,.docx" required />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor={`${id}-number`}>{t("changeOrders.number")}</Label>
            <Input id={`${id}-number`} name="number" required maxLength={100} className="w-40" />
          </div>
          {data.workPackages.length > 0 && (
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-2 text-sm font-medium">{t("changeOrders.workPackages")}</legend>
              <div className="flex h-9 flex-wrap items-center gap-3 text-sm">
                {data.workPackages.map((wp) => (
                  <label key={wp.id} className="flex items-center gap-1">
                    <input type="checkbox" name="workPackage" value={wp.id} />
                    {wp.code}
                  </label>
                ))}
              </div>
            </fieldset>
          )}
          <Button type="submit" disabled={pending}>
            {t("changeOrders.importSubmit")}
          </Button>
        </div>
      </form>
      {/* Recorded pending links of the change orders: they survive a reload (link_request). */}
      <PendingLinks
        pieces={pendingLinks.filter((p) =>
          data.changeOrders.some((o) => o.documentId === p.documentId),
        )}
        workPackages={data.workPackages}
      />
    </>
  );
}

function StatusBadge({ status }: { status: ChangeOrderStatus | null }) {
  const t = useT();
  if (!status) return <Badge variant="outline">{t("changeOrders.noStatus")}</Badge>;
  return (
    <Badge variant={status === "accepted" ? "default" : "secondary"}>
      {t(`changeOrders.statuses.${status}`)}
    </Badge>
  );
}

function ChangeOrderCard({
  order,
  data,
  onNotice,
}: {
  order: ChangeOrder;
  data: Data;
  onNotice: (n: Notice) => void;
}) {
  const t = useT();
  const { projectId } = Route.useParams();
  const title = t("changeOrders.numbered", { number: order.number });
  const packages = data.workPackages.filter((wp) => order.workPackageIds.includes(wp.id));
  return (
    <article
      id={`item-${order.documentId}`}
      aria-label={title}
      className="flex flex-col gap-4 rounded-lg border p-4"
      data-testid="change-order"
    >
      <header className="flex flex-wrap items-center gap-3">
        <h2 className="text-lg font-semibold">{title}</h2>
        <StatusBadge status={order.status} />
        {order.effectiveOn && (
          <span className="text-sm">
            {t("changeOrders.effectiveOn")} {order.effectiveOn}
          </span>
        )}
        <span className="text-sm text-muted-foreground">{order.fileName}</span>
        <SourceButton source={{ documentId: order.documentId }} />
        <span className="flex gap-1">
          {packages.length === 0 ? (
            <Badge variant="outline">{t("changeOrders.common")}</Badge>
          ) : (
            packages.map((wp) => (
              <Badge key={wp.id} variant="secondary">
                {wp.code}
              </Badge>
            ))
          )}
        </span>
      </header>
      {order.history.length > 0 && (
        <table className="w-full text-sm">
          <caption className="mb-1 text-left font-medium">{t("changeOrders.history")}</caption>
          <thead className="text-left text-muted-foreground">
            <tr>
              <th className="py-1 pr-4 font-medium">{t("changeOrders.recordedAt")}</th>
              <th className="py-1 pr-4 font-medium">{t("changeOrders.status")}</th>
              <th className="py-1 pr-4 font-medium">{t("changeOrders.effectiveOn")}</th>
              <th className="py-1 font-medium">{t("changeOrders.reason")}</th>
            </tr>
          </thead>
          <tbody>
            {order.history.map((h) => (
              <tr key={h.id} className="border-t">
                <td className="py-1 pr-4 tabular-nums">{utc(h.recordedAt)}</td>
                <td className="py-1 pr-4">{t(`changeOrders.statuses.${h.status}`)}</td>
                <td className="py-1 pr-4 tabular-nums">{h.effectiveOn ?? "–"}</td>
                <td className="py-1">{h.reason}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {data.canEdit && <StatusForm order={order} onNotice={onNotice} />}
      <details>
        <summary className="cursor-pointer text-sm font-medium">{t("changeOrders.text")}</summary>
        <ol className="mt-2 flex flex-col gap-2 text-sm">
          {order.fragments.map((f) => (
            <li key={f.id} className="rounded-md bg-muted p-2">
              <span className="text-xs text-muted-foreground">
                {f.article ?? ""} · <FragmentLocation fragment={f} />
              </span>
              <p>{f.text}</p>
            </li>
          ))}
        </ol>
      </details>
      {/* R92: for a reader of the tender file only. */}
      <OfferBeside projectId={projectId} target={{ changeOrderId: order.documentId }} />
      {(order.status === "accepted" || order.retroactive.length > 0) && (
        <Retroactive order={order} />
      )}
      {order.status === "accepted" && data.canEdit && (
        <AmendForm order={order} data={data} onNotice={onNotice} />
      )}
    </article>
  );
}

function StatusForm({ order, onNotice }: { order: ChangeOrder; onNotice: (n: Notice) => void }) {
  const t = useT();
  const id = useId();
  const router = useRouter();
  const record = useServerFn(recordChangeOrderStatusFn);
  const choices = nextStatuses(order.status);
  const [status, setStatus] = useState<ChangeOrderStatus | "">("");
  const [pending, setPending] = useState(false);
  if (choices.length === 0) return <p className="text-sm">{t("changeOrders.final")}</p>;
  return (
    <form
      aria-label={t("changeOrders.recordTitle", { number: order.number })}
      className="flex flex-wrap items-end gap-3"
      onSubmit={async (event) => {
        event.preventDefault();
        if (!status) return;
        const form = event.currentTarget;
        const values = new FormData(form);
        setPending(true);
        try {
          const outcome = await record({
            data: {
              documentId: order.documentId,
              status,
              reason: String(values.get("reason") ?? ""),
              effectiveOn: status === "accepted" ? String(values.get("effectiveOn")) : null,
            },
          });
          onNotice(noticeOf(outcome, null));
          if (outcome.ok) {
            form.reset();
            setStatus("");
            await router.invalidate();
          }
        } finally {
          setPending(false);
        }
      }}
    >
      <div className="flex flex-col gap-2">
        <Label htmlFor={`${id}-status`}>{t("changeOrders.newStatus")}</Label>
        <select
          id={`${id}-status`}
          className={selectClass}
          value={status}
          required
          onChange={(event) => setStatus(event.target.value as ChangeOrderStatus | "")}
        >
          <option value="">{t("changeOrders.choose")}</option>
          {choices.map((s) => (
            <option key={s} value={s}>
              {t(`changeOrders.statuses.${s}`)}
            </option>
          ))}
        </select>
      </div>
      {status === "accepted" && (
        <div className="flex flex-col gap-2">
          <Label htmlFor={`${id}-on`}>{t("changeOrders.effectiveOn")}</Label>
          <Input
            id={`${id}-on`}
            name="effectiveOn"
            type="date"
            required
            className="w-auto"
            defaultValue={order.effectiveOn ?? ""}
          />
        </div>
      )}
      <div className="flex grow flex-col gap-2">
        <Label htmlFor={`${id}-reason`}>{t("changeOrders.reason")}</Label>
        <Input id={`${id}-reason`} name="reason" required maxLength={2000} />
      </div>
      <Button type="submit" disabled={pending || !status}>
        {t("changeOrders.recordSubmit")}
      </Button>
    </form>
  );
}

function Retroactive({ order }: { order: ChangeOrder }) {
  const t = useT();
  return (
    <section className="flex flex-col gap-2" aria-label={t("changeOrders.retroactiveTitle")}>
      <h3 className="font-medium">{t("changeOrders.retroactiveTitle")}</h3>
      {order.retroactive.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("changeOrders.retroactiveNone")}</p>
      ) : (
        <>
          <p className="text-sm">{t("changeOrders.retroactiveIntro")}</p>
          <ul className="flex flex-col gap-1 text-sm" data-testid="retroactive">
            {order.retroactive.map((r) => (
              <li key={`${r.kind}:${r.id}`} className="flex gap-3">
                <span className="tabular-nums">{utc(r.recordedAt)}</span>
                {t(`changeOrders.retroactiveKinds.${r.kind}`)}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

function AmendForm({
  order,
  data,
  onNotice,
}: {
  order: ChangeOrder;
  data: Data;
  onNotice: (n: Notice) => void;
}) {
  const t = useT();
  const id = useId();
  const router = useRouter();
  const amend = useServerFn(amendRequirementFn);
  const withdraw = useServerFn(withdrawRequirementFn);
  const [versionId, setVersionId] = useState("");
  const [fragmentId, setFragmentId] = useState(order.fragments[0]?.id ?? "");
  const [passage, setPassage] = useState("");
  const [action, setAction] = useState<"amend" | "withdraw">("amend");
  const [pending, setPending] = useState(false);
  const requirement = data.requirements.find((r) => r.versionId === versionId);
  const title = t("changeOrders.amendTitle", { number: order.number });
  if (data.requirements.length === 0)
    return <p className="text-sm text-muted-foreground">{t("changeOrders.noRequirement")}</p>;
  const quantified = Boolean(requirement?.quantityKind);
  return (
    <form
      aria-label={title}
      className="flex flex-col gap-3 rounded-md border p-3"
      onSubmit={async (event) => {
        event.preventDefault();
        if (!requirement) return;
        const values = new FormData(event.currentTarget);
        const cited = { versionId: requirement.versionId, fragmentId, passage };
        setPending(true);
        try {
          const outcome =
            action === "withdraw"
              ? await withdraw({ data: { ...cited, text: requirement.text } })
              : await amend({
                  data: {
                    ...cited,
                    text: String(values.get("text") ?? ""),
                    quantity: quantified
                      ? {
                          kind: String(values.get("kind")) as (typeof QUANTITY_KINDS)[number],
                          comparator: String(
                            values.get("comparator"),
                          ) as (typeof COMPARATORS)[number],
                          threshold: String(values.get("threshold") ?? ""),
                          unit: String(values.get("unit") ?? ""),
                          tolerance: String(values.get("tolerance") ?? ""),
                        }
                      : null,
                    required: requirement.classes
                      ? requirement.classes.map((_, i) => String(values.get(`class-${i}`)))
                      : null,
                  },
                });
          onNotice(
            noticeOf(
              outcome,
              action === "withdraw" ? "changeOrders.withdrawn" : "changeOrders.amended",
            ),
          );
          if (outcome.ok) {
            setVersionId("");
            setPassage("");
            setAction("amend");
            await router.invalidate();
          }
        } finally {
          setPending(false);
        }
      }}
    >
      <h3 className="font-medium">{title}</h3>
      <p className="text-sm text-muted-foreground">{t("changeOrders.amendIntro")}</p>
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex flex-col gap-2">
          <Label htmlFor={`${id}-req`}>{t("changeOrders.requirement")}</Label>
          <select
            id={`${id}-req`}
            className={`${selectClass} max-w-md`}
            value={versionId}
            required
            onChange={(event) => {
              setVersionId(event.target.value);
              // A withdrawn requirement is brought back, never withdrawn again.
              setAction("amend");
            }}
          >
            <option value="">{t("changeOrders.choose")}</option>
            {data.requirements.map((r) => (
              <option key={r.versionId} value={r.versionId}>
                {r.text}
                {r.threshold ? ` (${r.threshold} ${r.unit})` : ""}
                {r.withdrawn ? ` · ${t("changeOrders.withdrawnMark")}` : ""}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor={`${id}-fragment`}>{t("changeOrders.fragment")}</Label>
          <select
            id={`${id}-fragment`}
            className={`${selectClass} max-w-md`}
            value={fragmentId}
            onChange={(event) => setFragmentId(event.target.value)}
          >
            {order.fragments.map((f) => (
              <option key={f.id} value={f.id}>
                {f.article ?? f.ordinal + 1} · {f.text.slice(0, 60)}
              </option>
            ))}
          </select>
        </div>
      </div>
      {requirement && (
        <>
          {requirement.withdrawn ? (
            <p className="text-sm text-muted-foreground" data-testid="amend-brings-back">
              {t("changeOrders.bringsBack")}
            </p>
          ) : (
            <fieldset className="flex flex-wrap gap-4 text-sm">
              <legend className="mb-1 font-medium">{t("changeOrders.effect")}</legend>
              {(["amend", "withdraw"] as const).map((a) => (
                <label key={a} className="flex items-center gap-2">
                  <input
                    type="radio"
                    name="action"
                    value={a}
                    checked={action === a}
                    onChange={() => setAction(a)}
                  />
                  {t(`changeOrders.effects.${a}`)}
                </label>
              ))}
            </fieldset>
          )}
          <div className="flex flex-col gap-2">
            <Label htmlFor={`${id}-passage`}>{t("changeOrders.passage")}</Label>
            <Textarea
              id={`${id}-passage`}
              value={passage}
              required
              onChange={(event) => setPassage(event.target.value)}
            />
          </div>
          {action === "withdraw" ? (
            <p className="text-sm text-muted-foreground">{t("changeOrders.withdrawHint")}</p>
          ) : (
            <div className="flex flex-wrap items-end gap-3" key={requirement.versionId}>
              <div className="flex grow flex-col gap-2">
                <Label htmlFor={`${id}-text`}>{t("changeOrders.requirementText")}</Label>
                <Input
                  id={`${id}-text`}
                  name="text"
                  required
                  maxLength={2000}
                  defaultValue={requirement.text}
                />
              </div>
              {quantified && (
                <>
                  <div className="flex flex-col gap-2">
                    <Label htmlFor={`${id}-kind`}>{t("requirements.fields.kind")}</Label>
                    <select
                      id={`${id}-kind`}
                      name="kind"
                      className={selectClass}
                      defaultValue={requirement.quantityKind ?? ""}
                    >
                      {QUANTITY_KINDS.map((k) => (
                        <option key={k} value={k}>
                          {t(`requirements.kinds.${k}`)}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="flex flex-col gap-2">
                    <Label htmlFor={`${id}-comparator`}>
                      {t("requirements.fields.comparator")}
                    </Label>
                    <select
                      id={`${id}-comparator`}
                      name="comparator"
                      className={selectClass}
                      defaultValue={requirement.comparator ?? ""}
                    >
                      {COMPARATORS.map((c) => (
                        <option key={c} value={c}>
                          {t(`requirements.comparators.${c}`)}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="flex flex-col gap-2">
                    <Label htmlFor={`${id}-threshold`}>{t("changeOrders.threshold")}</Label>
                    <Input id={`${id}-threshold`} name="threshold" required className="w-28" />
                  </div>
                  <div className="flex flex-col gap-2">
                    <Label htmlFor={`${id}-unit`}>{t("requirements.fields.unit")}</Label>
                    <Input
                      id={`${id}-unit`}
                      name="unit"
                      required
                      maxLength={20}
                      className="w-24"
                      defaultValue={requirement.unit ?? ""}
                    />
                  </div>
                  <div className="flex flex-col gap-2">
                    <Label htmlFor={`${id}-tolerance`}>{t("changeOrders.tolerance")}</Label>
                    <Input
                      id={`${id}-tolerance`}
                      name="tolerance"
                      required
                      className="w-28"
                      defaultValue={requirement.tolerance ?? "0"}
                    />
                  </div>
                </>
              )}
              {requirement.classes?.map((c, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: the scales of a version keep their order
                <div key={i} className="flex flex-col gap-2">
                  <Label htmlFor={`${id}-class-${i}`}>
                    {t("changeOrders.requiredClass", { rank: i + 1 })}
                  </Label>
                  <select
                    id={`${id}-class-${i}`}
                    name={`class-${i}`}
                    className={selectClass}
                    defaultValue={c.required}
                  >
                    {c.scale.map((label) => (
                      <option key={label} value={label}>
                        {label}
                      </option>
                    ))}
                  </select>
                </div>
              ))}
            </div>
          )}
          <div>
            <Button type="submit" disabled={pending}>
              {t(
                action === "withdraw" ? "changeOrders.withdrawSubmit" : "changeOrders.amendSubmit",
              )}
            </Button>
          </div>
        </>
      )}
    </form>
  );
}

function Remarks({ data, onNotice }: { data: Data; onNotice: (n: Notice) => void }) {
  const t = useT();
  const router = useRouter();
  const link = useServerFn(linkChangeOrderRemarkFn);
  const [chosen, setChosen] = useState<Record<string, string>>({});
  const numberOf = new Map(data.changeOrders.map((o) => [o.documentId, o.number]));
  const run = async (commentId: string, documentId: string, linked: boolean) => {
    const outcome = await link({ data: { commentId, documentId, linked } });
    onNotice(noticeOf(outcome, null));
    if (outcome.ok) await router.invalidate();
  };
  return (
    <section aria-labelledby="co-remarks" className="flex flex-col gap-3">
      <h2 id="co-remarks" className="text-lg font-semibold">
        {t("changeOrders.remarksTitle")}
      </h2>
      <p className="text-sm text-muted-foreground">{t("changeOrders.remarksIntro")}</p>
      {data.remarks.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("changeOrders.remarksNone")}</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {data.remarks.map((r) => {
            const label = t("changeOrders.remark", { ordinal: r.ordinal + 1, file: r.fileName });
            const unlinked = data.changeOrders.filter((o) => !r.linkedTo.includes(o.documentId));
            return (
              <li
                key={r.commentId}
                aria-label={label}
                className="flex flex-col gap-2 border-t pt-2"
              >
                <span className="text-xs text-muted-foreground">{label}</span>
                <p className="text-sm">{r.text}</p>
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <span>{t("changeOrders.linkedTo")}</span>
                  {r.linkedTo.length === 0 && (
                    <span className="text-muted-foreground">{t("changeOrders.notLinked")}</span>
                  )}
                  {r.linkedTo.map((documentId) => (
                    <span key={documentId} className="flex items-center gap-1">
                      <Badge variant="secondary">
                        {t("changeOrders.numbered", { number: numberOf.get(documentId) ?? "" })}
                      </Badge>
                      {data.canEdit && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => void run(r.commentId, documentId, false)}
                        >
                          {t("changeOrders.unlink", { number: numberOf.get(documentId) ?? "" })}
                        </Button>
                      )}
                    </span>
                  ))}
                  {data.canEdit && unlinked.length > 0 && (
                    <>
                      <select
                        aria-label={`${t("changeOrders.linkTo")} ${label}`}
                        className={selectClass}
                        value={chosen[r.commentId] ?? ""}
                        onChange={(event) =>
                          setChosen({ ...chosen, [r.commentId]: event.target.value })
                        }
                      >
                        <option value="">{t("changeOrders.choose")}</option>
                        {unlinked.map((o) => (
                          <option key={o.documentId} value={o.documentId}>
                            {t("changeOrders.numbered", { number: o.number })}
                          </option>
                        ))}
                      </select>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={!chosen[r.commentId]}
                        onClick={() => {
                          const documentId = chosen[r.commentId];
                          setChosen({ ...chosen, [r.commentId]: "" });
                          if (documentId) void run(r.commentId, documentId, true);
                        }}
                      >
                        {t("changeOrders.linkTo")}
                      </Button>
                    </>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
