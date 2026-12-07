import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useId, useRef, useState } from "react";
import { z } from "zod";
import { ExportButton } from "@/components/ExportButton";
import { PdfPage } from "@/components/review/PdfPage";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useT } from "@/i18n";
import {
  type ChainView,
  decideReplyLink,
  decideThreadLink,
  getChainView,
  importReplies,
  type ViewRemark,
} from "@/lib/chains/chain";
import { previewReviewSheet } from "@/lib/comments/import";
import type { SheetPreview } from "@/lib/comments/xlsx";

export const Route = createFileRoute("/_app/projects/$projectId_/chain")({
  // Without a document code (an address typed by hand), the screen says where chains are opened.
  validateSearch: z.object({ code: z.string().min(1).max(200).optional().catch(undefined) }),
  loaderDeps: ({ search }) => ({ code: search.code }),
  loader: ({ params, deps }) =>
    deps.code
      ? getChainView({ data: { projectId: params.projectId, documentCode: deps.code } })
      : null,
  component: ChainScreen,
});

type View = ChainView & { urls: Record<string, string | null> };
const selectClass = "h-9 rounded-md border bg-background px-2 text-sm";

function Signal({ id }: { id: ViewRemark["threadSignal"] | ViewRemark["replySignal"] }) {
  const t = useT();
  if (!id) return null;
  return (
    <Badge variant="outline" data-signal={id}>
      {t(`chains.signals.${id}`)}
    </Badge>
  );
}

function ChainScreen() {
  const t = useT();
  const { projectId } = Route.useParams();
  const loaded = Route.useLoaderData() as View | null;
  if (!loaded)
    return (
      <section className="mx-auto flex max-w-6xl flex-col gap-4 px-6 pt-2 pb-10">
        <Link
          to="/projects/$projectId"
          params={{ projectId }}
          className="text-sm text-muted-foreground underline-offset-4 hover:underline"
        >
          {t("chains.back")}
        </Link>
        <h1 className="text-2xl font-semibold tracking-tight">{t("chains.title")}</h1>
        <p className="text-sm text-muted-foreground" data-testid="chain-no-code">
          {t("chains.noCode")}
        </p>
      </section>
    );
  return <ChainLoaded view={loaded} />;
}

function ChainLoaded({ view }: { view: View }) {
  const t = useT();
  const { projectId } = Route.useParams();
  const [thread, setThread] = useState<number | null>(null);
  const remarks = new Map(view.returns.flatMap((r) => r.remarks.map((m) => [m.id, m])));
  const revisionOf = new Map(
    view.returns.flatMap((r) => r.remarks.map((m) => [m.id, r.revision] as const)),
  );

  return (
    <section className="mx-auto flex max-w-6xl flex-col gap-10 px-6 pt-2 pb-10">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-col gap-1">
          <Link
            to="/projects/$projectId"
            params={{ projectId }}
            className="text-sm text-muted-foreground underline-offset-4 hover:underline"
          >
            {t("chains.back")}
          </Link>
          <h1 className="text-2xl font-semibold tracking-tight">
            {t("chains.screenTitle", { code: view.documentCode })}
          </h1>
        </div>
        <ExportButton projectId={projectId} />
      </div>

      <Tracking view={view} open={setThread} />
      {thread !== null && view.threads[thread] && (
        <ThreadDetail view={view} row={view.threads[thread]} close={() => setThread(null)} />
      )}
      <Links view={view} projectId={projectId} remarks={remarks} revisionOf={revisionOf} />
      <Replies view={view} projectId={projectId} remarks={remarks} />
    </section>
  );
}

function Tracking({ view, open }: { view: View; open: (row: number) => void }) {
  const t = useT();
  const rows = useRef<(HTMLTableRowElement | null)[]>([]);
  const remarks = new Map(view.returns.flatMap((r) => r.remarks.map((m) => [m.id, m])));
  const move = (index: number) =>
    rows.current[Math.max(0, Math.min(index, view.threads.length - 1))]?.focus();
  return (
    <section aria-labelledby="tracking-title" className="flex flex-col gap-3">
      <h2 id="tracking-title" className="text-lg font-semibold">
        {t("chains.tracking.title")}
      </h2>
      <p className="max-w-[75ch] text-sm text-muted-foreground">{t("chains.tracking.intro")}</p>
      <p className="text-xs text-muted-foreground">{t("chains.tracking.keyboard")}</p>
      <div className="overflow-x-auto rounded-md border">
        <table className="w-full text-sm" aria-label={t("chains.tracking.table")}>
          <thead className="border-b bg-muted/40 text-left align-top">
            <tr>
              {view.returns.map((r) => (
                <th key={r.id} scope="col" className="min-w-56 px-3 py-2 font-medium">
                  <div>{t("chains.revisionHeader", { revision: r.revision })}</div>
                  <div
                    className="text-xs font-normal text-muted-foreground"
                    data-testid="review-code"
                  >
                    {r.reviewCode
                      ? t("chains.reviewCodeLine", { code: r.reviewCode })
                      : t("chains.noReviewCode")}
                  </div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {view.threads.map((row, index) => (
              <tr
                key={row.find(Boolean) ?? index}
                ref={(el) => {
                  rows.current[index] = el;
                }}
                tabIndex={0}
                aria-label={t("chains.tracking.open")}
                data-testid="thread-row"
                className="cursor-pointer border-b align-top last:border-0 hover:bg-muted/40 focus-visible:bg-muted/60 focus-visible:outline-2 focus-visible:outline-ring"
                onClick={() => open(index)}
                onKeyDown={(event) => {
                  if (event.key === "ArrowDown") {
                    event.preventDefault();
                    move(index + 1);
                  } else if (event.key === "ArrowUp") {
                    event.preventDefault();
                    move(index - 1);
                  } else if (event.key === "Enter") {
                    // Else the same key press lands on the detail's focused close button.
                    event.preventDefault();
                    open(index);
                  }
                }}
              >
                {row.map((id, column) => {
                  const remark = id ? remarks.get(id) : undefined;
                  return (
                    <td key={view.returns[column]?.id} className="px-3 py-2">
                      {remark ? (
                        <div className="flex flex-col gap-1.5">
                          <span className="line-clamp-3">{remark.text}</span>
                          <span className="flex flex-wrap gap-1">
                            <Signal id={remark.threadSignal} />
                            <Signal id={remark.replySignal} />
                          </span>
                        </div>
                      ) : (
                        <span className="text-muted-foreground">{t("chains.tracking.empty")}</span>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function ThreadDetail({
  view,
  row,
  close,
}: {
  view: View;
  row: (string | null)[];
  close: () => void;
}) {
  const t = useT();
  const remarks = new Map(view.returns.flatMap((r) => r.remarks.map((m) => [m.id, m])));
  const heading = useId();
  return (
    <section
      aria-labelledby={heading}
      className="flex flex-col gap-4 rounded-md border p-4"
      data-testid="thread-detail"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id={heading} className="text-lg font-semibold">
          {t("chains.thread.title")}
        </h2>
        <Button variant="outline" size="sm" onClick={close} autoFocus>
          {t("chains.thread.close")}
        </Button>
      </div>
      <p className="max-w-[75ch] text-sm text-muted-foreground">
        {t("chains.thread.evidenceOnly")}
      </p>
      <div className="grid gap-4 md:grid-cols-2">
        {view.returns.map((ret, column) => {
          const id = row[column];
          const remark = id ? remarks.get(id) : undefined;
          const url = view.urls[ret.documentId];
          return (
            <figure key={ret.id} className="flex flex-col gap-2">
              <figcaption className="text-sm">
                <span className="font-medium">
                  {t("chains.thread.atRevision", { revision: ret.revision })}
                </span>
                {remark ? (
                  <span className="mt-1 block">{remark.text}</span>
                ) : (
                  <span className="mt-1 block text-muted-foreground">
                    {t("chains.thread.notInReturn")}
                  </span>
                )}
              </figcaption>
              {remark && url && remark.page !== null ? (
                <PdfPage url={url} page={remark.page} rect={remark.rect} />
              ) : remark ? (
                <p className="text-sm text-muted-foreground">{t("chains.thread.noPage")}</p>
              ) : null}
            </figure>
          );
        })}
      </div>
    </section>
  );
}

function Links({
  view,
  projectId,
  remarks,
  revisionOf,
}: {
  view: View;
  projectId: string;
  remarks: Map<string, ViewRemark>;
  revisionOf: Map<string, string>;
}) {
  const t = useT();
  const router = useRouter();
  const decide = useServerFn(decideThreadLink);
  const [pending, setPending] = useState(false);
  const act = async (fromId: string, toId: string, decision: "confirmed" | "rejected") => {
    setPending(true);
    try {
      await decide({ data: { projectId, fromId, toId, decision } });
      await router.invalidate();
    } finally {
      setPending(false);
    }
  };
  return (
    <section aria-labelledby="links-title" className="flex flex-col gap-3">
      <h2 id="links-title" className="text-lg font-semibold">
        {t("chains.links.title")}
      </h2>
      <p className="max-w-[75ch] text-sm text-muted-foreground">{t("chains.links.intro")}</p>
      <p className="text-sm font-medium" data-testid="link-counts">
        {t("chains.links.counts", view.counts)}
      </p>
      {view.links.length === 0 && (
        <p className="text-sm text-muted-foreground">{t("chains.links.none")}</p>
      )}
      <ul className="flex flex-col gap-3">
        {view.links.map((link) => (
          <li
            key={`${link.fromId}-${link.toId}`}
            className="grid gap-3 rounded-md border p-3 text-sm md:grid-cols-[1fr_1fr_auto]"
            data-testid="thread-link"
            data-state={link.state}
          >
            {[link.fromId, link.toId].map((id) => (
              <div key={id} className="flex flex-col gap-1">
                <span className="text-xs text-muted-foreground">
                  {t("chains.revisionHeader", { revision: revisionOf.get(id) ?? "" })}
                </span>
                <span>{remarks.get(id)?.text}</span>
              </div>
            ))}
            <div className="flex flex-col gap-2 md:items-end">
              <Badge variant={link.state === "proposed" ? "secondary" : "outline"}>
                {t(`chains.links.states.${link.state}`)}
              </Badge>
              <span className="text-xs text-muted-foreground">
                {t("chains.links.score", { score: link.score })} ·{" "}
                {t("chains.links.similarity", {
                  percent: Math.round(link.evidence.similarity * 100),
                })}{" "}
                · {t(link.evidence.samePage ? "chains.links.samePage" : "chains.links.otherPage")}
                {link.evidence.distance !== null &&
                  ` · ${t("chains.links.distance", { distance: link.evidence.distance })}`}
              </span>
              <span className="text-xs text-muted-foreground">
                {t("chains.links.sharedWords", { words: link.evidence.sharedWords.join(", ") })}
              </span>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  disabled={pending || link.state === "confirmed"}
                  onClick={() => void act(link.fromId, link.toId, "confirmed")}
                >
                  {t("chains.links.confirm")}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={pending || link.state === "rejected"}
                  onClick={() => void act(link.fromId, link.toId, "rejected")}
                >
                  {t("chains.links.reject")}
                </Button>
              </div>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Replies({
  view,
  projectId,
  remarks,
}: {
  view: View;
  projectId: string;
  remarks: Map<string, ViewRemark>;
}) {
  const t = useT();
  const router = useRouter();
  const id = useId();
  const decide = useServerFn(decideReplyLink);
  const [returnId, setReturnId] = useState(view.returns[0]?.id ?? "");
  const [file, setFile] = useState<File | null>(null);
  const [sheets, setSheets] = useState<SheetPreview[] | null>(null);
  const [sheet, setSheet] = useState("");
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const columns = sheets?.find((s) => s.name === sheet)?.columns ?? [];

  const choose = async (chosen: File | null) => {
    setFile(chosen);
    setSheets(null);
    setMessage(null);
    if (!chosen) return;
    const data = new FormData();
    data.set("projectId", projectId);
    data.set("file", chosen);
    const preview = await previewReviewSheet({ data });
    if (!preview.ok) return setMessage(t(`import.errors.${preview.error}`));
    setSheets(preview.sheets);
    setSheet(preview.sheets[0]?.name ?? "");
    setMapping({ reply: preview.sheets[0]?.columns.at(-1)?.letter ?? "" });
  };

  const submit = async () => {
    if (!file) return;
    setPending(true);
    try {
      const data = new FormData();
      data.set("projectId", projectId);
      data.set("file", file);
      data.set(
        "source",
        JSON.stringify({
          reviewReturnId: returnId,
          sheet,
          mapping: {
            reply: mapping.reply ?? "",
            reference: mapping.reference || null,
            remark: mapping.remark || null,
          },
        }),
      );
      const result = await importReplies({ data });
      setMessage(
        !result.ok
          ? t(`import.errors.${result.error}`)
          : result.duplicate
            ? t("chains.replies.duplicate")
            : t("chains.replies.imported", {
                entries: result.sourceEntries,
                created: result.created,
                skipped: result.skipped.length,
                attached: result.attachedByReference,
              }),
      );
      setFile(null);
      setSheets(null);
      await router.invalidate();
    } finally {
      setPending(false);
    }
  };

  const fields = [
    ["reply", "chains.replies.columns.reply"],
    ["reference", "chains.replies.columns.reference"],
    ["remark", "chains.replies.columns.remark"],
  ] as const;

  return (
    <section aria-labelledby={`${id}-title`} className="flex flex-col gap-3">
      <h2 id={`${id}-title`} className="text-lg font-semibold">
        {t("chains.replies.title")}
      </h2>
      <p className="max-w-[75ch] text-sm text-muted-foreground">{t("chains.replies.intro")}</p>
      <form
        className="flex flex-wrap items-end gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <div className="flex flex-col gap-2">
          <Label htmlFor={`${id}-return`}>{t("chains.replies.return")}</Label>
          <select
            id={`${id}-return`}
            className={selectClass}
            value={returnId}
            onChange={(event) => setReturnId(event.target.value)}
          >
            {view.returns.map((r) => (
              <option key={r.id} value={r.id}>
                {t("chains.revisionHeader", { revision: r.revision })}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor={`${id}-file`}>{t("chains.replies.file")}</Label>
          <Input
            id={`${id}-file`}
            type="file"
            accept=".xlsx"
            onChange={(event) => void choose(event.target.files?.[0] ?? null)}
          />
        </div>
        {sheets && (
          <>
            <div className="flex flex-col gap-2">
              <Label htmlFor={`${id}-sheet`}>{t("chains.replies.sheet")}</Label>
              <select
                id={`${id}-sheet`}
                className={selectClass}
                value={sheet}
                onChange={(event) => setSheet(event.target.value)}
              >
                {sheets.map((s) => (
                  <option key={s.name} value={s.name}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
            {fields.map(([field, label]) => (
              <div key={field} className="flex flex-col gap-2">
                <Label htmlFor={`${id}-${field}`}>{t(label)}</Label>
                <select
                  id={`${id}-${field}`}
                  className={selectClass}
                  value={mapping[field] ?? ""}
                  required={field === "reply"}
                  onChange={(event) => setMapping({ ...mapping, [field]: event.target.value })}
                >
                  {field !== "reply" && (
                    <option value="">{t("chains.replies.columns.none")}</option>
                  )}
                  {columns.map((c) => (
                    <option key={c.letter} value={c.letter}>
                      {c.letter} — {c.header}
                    </option>
                  ))}
                </select>
              </div>
            ))}
          </>
        )}
        <Button type="submit" disabled={pending || !file || !sheets}>
          {t("chains.replies.import")}
        </Button>
      </form>
      {message && (
        <p role="status" className="text-sm" data-testid="reply-import-result">
          {message}
        </p>
      )}
      <ul className="flex flex-col gap-2">
        {view.replies.map((reply) => (
          <li key={reply.id} className="rounded-md border p-3 text-sm" data-testid="reply">
            <div className="text-xs text-muted-foreground">
              {t("chains.replies.cell", { cell: reply.cell })}
            </div>
            <div>{reply.replyText}</div>
            {reply.link ? (
              <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                <span className="text-muted-foreground">
                  {reply.link.method === "reference"
                    ? t("chains.replies.byReference", { reference: reply.reference ?? "" })
                    : t("chains.replies.bySimilarity")}
                  {" — "}
                  {remarks.get(reply.link.commentId)?.text}
                </span>
                {reply.link.method === "similarity" && (
                  <Badge variant="outline">{t(`chains.links.states.${reply.link.state}`)}</Badge>
                )}
                {reply.link.method === "similarity" && reply.link.state !== "confirmed" && (
                  <Button
                    size="sm"
                    onClick={async () => {
                      if (!reply.link) return;
                      await decide({
                        data: {
                          projectId,
                          replyId: reply.id,
                          commentId: reply.link.commentId,
                          method: "similarity",
                          decision: "confirmed",
                        },
                      });
                      await router.invalidate();
                    }}
                  >
                    {t("chains.links.confirm")}
                  </Button>
                )}
                {reply.link.state !== "rejected" && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={async () => {
                      if (!reply.link) return;
                      await decide({
                        data: {
                          projectId,
                          replyId: reply.id,
                          commentId: reply.link.commentId,
                          method: reply.link.method,
                          decision: "rejected",
                        },
                      });
                      await router.invalidate();
                    }}
                  >
                    {t("chains.links.reject")}
                  </Button>
                )}
              </div>
            ) : (
              <div className="mt-2 text-xs text-muted-foreground">
                {t("chains.replies.noRemark")}
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
