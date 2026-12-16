// R90: the offer assumptions register. One item per thing the offer wrote: its kind, its status,
// and its source, which is either a passage of a tender piece (a citation the server checked) or
// nothing written (shown as stated by a person, never as a citation). The model, when the
// deployment's setting allows it, only proposes; a person validates or rejects. No amount.
import { Link, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useId, useRef, useState } from "react";
import { FeedbackButton } from "@/components/feedback/FeedbackButton";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useAction } from "@/components/use-action";
import { type MessageKey, modelName, useDateFormat, useLocale, useT } from "@/i18n";
import { AMOUNT_MASK } from "@/lib/tender/amounts";
import {
  TENDER_ITEM_FATES,
  TENDER_ITEM_STATUSES,
  type TenderItemFate,
  type TenderItemStatus,
} from "@/lib/tender/items";
import type {
  ItemError,
  OfferItem,
  OfferItemsView,
  OfferQuote,
  RunError,
} from "@/lib/tender/items.server";
import { SENT_FRAGMENT_CHARS, TENDER_ITEM_KINDS, type TenderItemKind } from "@/lib/tender/kinds";
import {
  advanceOfferRunFn,
  decideOfferItemFn,
  quoteOfferItemsFn,
  recordOfferFateFn,
  recordOfferItemFn,
  startOfferRunFn,
  stopOfferRunFn,
} from "@/lib/tender/tender";
import { selectClass } from "@/lib/utils";

export type ItemsFilter = { status?: TenderItemStatus; kind?: TenderItemKind };

type Packages = OfferItemsView["workPackages"];

/** The fields a person may write on an item: kind, one sentence, work packages, article, tag. */
function ItemFields({
  id,
  packages,
  kind,
  setKind,
  text,
  setText,
  chosen,
  setChosen,
  article,
  setArticle,
  tag,
  setTag,
}: {
  id: string;
  packages: Packages;
  kind: TenderItemKind;
  setKind: (kind: TenderItemKind) => void;
  text: string;
  setText: (text: string) => void;
  chosen: string[];
  setChosen: (ids: string[]) => void;
  article: string;
  setArticle: (article: string) => void;
  tag: string;
  setTag: (tag: string) => void;
}) {
  const t = useT();
  return (
    <>
      <div className="flex flex-col gap-1">
        <Label htmlFor={`${id}-kind`}>{t("tender.items.decide.kind")}</Label>
        <select
          id={`${id}-kind`}
          className={selectClass}
          value={kind}
          onChange={(event) => setKind(event.target.value as TenderItemKind)}
          data-testid="tender-item-kind"
        >
          {TENDER_ITEM_KINDS.map((k) => (
            <option key={k} value={k}>
              {t(`tender.items.kinds.${k}`)}
            </option>
          ))}
        </select>
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor={`${id}-text`}>{t("tender.items.decide.text")}</Label>
        <Textarea
          id={`${id}-text`}
          value={text}
          maxLength={1000}
          required
          onChange={(event) => setText(event.target.value)}
          data-testid="tender-item-text"
        />
      </div>
      {packages.length > 0 && (
        <fieldset className="flex flex-col gap-1">
          <legend className="text-sm font-medium">{t("tender.items.decide.workPackages")}</legend>
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            {packages.map((wp) => (
              <label key={wp.id} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={chosen.includes(wp.id)}
                  onChange={(event) =>
                    setChosen(
                      event.target.checked ? [...chosen, wp.id] : chosen.filter((c) => c !== wp.id),
                    )
                  }
                />
                {wp.code}
              </label>
            ))}
          </div>
          {chosen.length === 0 && (
            <span className="text-xs text-muted-foreground">{t("tender.items.common")}</span>
          )}
        </fieldset>
      )}
      <div className="grid gap-2 md:grid-cols-2">
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-article`}>{t("tender.items.decide.article")}</Label>
          <Input
            id={`${id}-article`}
            value={article}
            maxLength={100}
            onChange={(event) => setArticle(event.target.value)}
          />
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-tag`}>{t("tender.items.decide.equipmentTag")}</Label>
          <Input
            id={`${id}-tag`}
            value={tag}
            maxLength={100}
            onChange={(event) => setTag(event.target.value)}
          />
        </div>
      </div>
    </>
  );
}

/** A person validates or rejects an item, as it is or corrected. Nothing here is automatic. */
function DecideForm({ item, packages }: { item: OfferItem; packages: Packages }) {
  const t = useT();
  const id = useId();
  const decide = useServerFn(decideOfferItemFn);
  const action = useAction<ItemError>((error) => `tender.items.errors.${error}`);
  const [kind, setKind] = useState(item.kind);
  const [text, setText] = useState(item.text);
  const [chosen, setChosen] = useState(item.workPackageIds);
  const [article, setArticle] = useState(item.article ?? "");
  const [tag, setTag] = useState(item.equipmentTag ?? "");
  const send = (status: "validated" | "rejected") =>
    void action.run(() =>
      decide({
        data: {
          itemId: item.id,
          status,
          kind,
          text,
          workPackageIds: chosen,
          article,
          equipmentTag: tag,
        },
      }),
    );
  return (
    <details className="text-sm">
      <summary className="cursor-pointer">{t("tender.items.decide.open")}</summary>
      <form
        className="mt-2 flex flex-col gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          send("validated");
        }}
      >
        {action.errorAlert}
        <ItemFields
          id={id}
          packages={packages}
          kind={kind}
          setKind={setKind}
          text={text}
          setText={setText}
          chosen={chosen}
          setChosen={setChosen}
          article={article}
          setArticle={setArticle}
          tag={tag}
          setTag={setTag}
        />
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            type="submit"
            disabled={action.busy || text.trim() === ""}
            data-testid="tender-item-validate"
          >
            {t("tender.items.decide.validate")}
          </Button>
          <Button
            size="sm"
            type="button"
            variant="outline"
            disabled={action.busy || text.trim() === ""}
            onClick={() => send("rejected")}
            data-testid="tender-item-reject"
          >
            {t("tender.items.decide.reject")}
          </Button>
        </div>
      </form>
    </details>
  );
}

/** What became of a validated variant or option: retained needs a passage of the baseline. */
function FateForm({ item, baseline }: { item: OfferItem; baseline: OfferItemsView["baseline"] }) {
  const t = useT();
  const id = useId();
  const record = useServerFn(recordOfferFateFn);
  const action = useAction<ItemError>((error) => `tender.items.errors.${error}`);
  const [fate, setFate] = useState<TenderItemFate>(item.fate?.fate ?? "unknown");
  const [documentId, setDocumentId] = useState(baseline[0]?.id ?? "");
  const [passage, setPassage] = useState("");
  const cited = fate === "retained";
  return (
    <details className="text-sm">
      <summary className="cursor-pointer">{t("tender.items.fate.title")}</summary>
      <form
        className="mt-2 flex flex-col gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void action.run(() =>
            record({
              data: {
                itemId: item.id,
                fate,
                documentId: cited ? documentId : null,
                passage: cited ? passage : "",
              },
            }),
          );
        }}
      >
        {action.errorAlert}
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-fate`}>{t("tender.items.fate.label")}</Label>
          <select
            id={`${id}-fate`}
            className={selectClass}
            value={fate}
            onChange={(event) => setFate(event.target.value as TenderItemFate)}
            data-testid="tender-item-fate"
          >
            {TENDER_ITEM_FATES.map((f) => (
              <option key={f} value={f} disabled={f === "retained" && baseline.length === 0}>
                {t(`tender.items.fates.${f}`)}
              </option>
            ))}
          </select>
        </div>
        {cited && (
          <>
            <div className="flex flex-col gap-1">
              <Label htmlFor={`${id}-piece`}>{t("tender.items.fate.piece")}</Label>
              <select
                id={`${id}-piece`}
                className={selectClass}
                value={documentId}
                onChange={(event) => setDocumentId(event.target.value)}
                data-testid="tender-item-fate-piece"
              >
                {baseline.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.fileName}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor={`${id}-passage`}>{t("tender.items.fate.passage")}</Label>
              <Textarea
                id={`${id}-passage`}
                value={passage}
                maxLength={2000}
                required
                onChange={(event) => setPassage(event.target.value)}
                data-testid="tender-item-fate-passage"
              />
            </div>
          </>
        )}
        <div>
          <Button
            size="sm"
            type="submit"
            disabled={action.busy || (cited && (documentId === "" || passage.trim() === ""))}
            data-testid="tender-item-fate-save"
          >
            {t("tender.items.fate.save")}
          </Button>
        </div>
      </form>
    </details>
  );
}

function ItemCard({ item, view }: { item: OfferItem; view: OfferItemsView }) {
  const t = useT();
  const date = useDateFormat();
  const codeOf = new Map(view.workPackages.map((wp) => [wp.id, wp.code]));
  const someone = t("tender.items.someone");
  const source = item.source;
  const decision: MessageKey =
    item.status === "proposed"
      ? item.origin === "llm"
        ? "tender.items.decision.proposedByModel"
        : "tender.items.decision.proposed"
      : `tender.items.decision.${item.status}`;
  return (
    <li
      className="flex flex-col gap-3 rounded-xl border p-4"
      data-testid="tender-item"
      data-kind={item.kind}
      data-status={item.status}
      data-origin={item.origin}
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold">{t(`tender.items.kinds.${item.kind}`)}</span>
        <Badge variant="outline" data-testid="tender-item-status">
          {t(`tender.items.statuses.${item.status}`)}
        </Badge>
        <Badge variant="outline">
          {item.workPackageIds.length === 0
            ? t("tender.items.common")
            : item.workPackageIds
                .map((wp) => t("tender.items.workPackage", { code: codeOf.get(wp) ?? "" }))
                .join(", ")}
        </Badge>
        {item.origin === "llm" && (
          <Badge variant="outline" data-testid="tender-item-by-model">
            {t("tender.items.byModel", { model: modelName(t, item.model) })}
          </Badge>
        )}
      </div>
      {item.indicative && (
        <p className="text-xs text-muted-foreground" data-testid="tender-item-indicative">
          {t("validation.featureIndicative")}
        </p>
      )}
      <p className="text-sm wrap-anywhere" data-testid="tender-item-text-shown">
        {item.text}
      </p>
      {(item.article || item.equipmentTag) && (
        <p className="flex flex-wrap gap-x-4 text-xs text-muted-foreground">
          {item.article && <span>{t("tender.items.article", { article: item.article })}</span>}
          {item.equipmentTag && (
            <span>{t("tender.items.equipmentTag", { tag: item.equipmentTag })}</span>
          )}
        </p>
      )}
      {source ? (
        // A citation: a passage the server found word for word in the text read from the piece.
        <figure className="flex flex-col gap-1 text-sm" data-testid="tender-item-citation">
          <figcaption className="text-xs text-muted-foreground">
            <span className="font-medium">{t("tender.items.source.title")}</span>
            {` · ${source.pieceName} · ${
              source.pieceKind === "other" && source.pieceKindLabel
                ? source.pieceKindLabel
                : t(`tender.kinds.${source.pieceKind}`)
            } · ${
              source.standing
                ? t(`tender.standings.${source.standing}`)
                : t("tender.items.source.noStanding")
            }`}
            {source.article &&
              ` · ${t("tender.items.source.article", { article: source.article })}`}
            {source.page !== null && ` · ${t("tender.items.source.page", { page: source.page })}`}
            {source.sheet !== null &&
              source.row !== null &&
              ` · ${t("tender.items.source.row", { sheet: source.sheet, row: source.row })}`}
          </figcaption>
          <blockquote className="border-l-2 pl-3 wrap-anywhere">{source.passage}</blockquote>
        </figure>
      ) : (
        // No written source: said as a person's statement, and never laid out as a citation.
        <p className="text-sm" data-testid="tender-item-stated">
          {t("tender.items.source.stated", {
            name: item.enteredBy ?? someone,
            date: date.format(new Date(item.enteredAt)),
          })}
        </p>
      )}
      <p className="text-xs text-muted-foreground" data-testid="tender-item-decision">
        {t(decision, {
          name: (item.status === "proposed" ? item.enteredBy : item.decidedBy) ?? someone,
          date: date.format(new Date(item.decidedAt)),
        })}
      </p>
      {item.fated && (
        <div className="flex flex-col gap-1 text-sm" data-testid="tender-item-fate-shown">
          <span className="text-xs font-medium">{t("tender.items.fate.title")}</span>
          {item.fate ? (
            <>
              <span>
                {t("tender.items.fate.recorded", {
                  fate: t(`tender.items.fates.${item.fate.fate}`),
                  name: item.fate.by ?? someone,
                  date: date.format(new Date(item.fate.at)),
                })}
              </span>
              {item.fate.passage !== null && (
                <figure className="flex flex-col gap-1">
                  <figcaption className="text-xs text-muted-foreground">
                    {t("tender.items.fate.citation", { piece: item.fate.fileName ?? "" })}
                    {item.fate.article &&
                      ` · ${t("tender.items.source.article", { article: item.fate.article })}`}
                  </figcaption>
                  <blockquote className="border-l-2 pl-3 wrap-anywhere">
                    {item.fate.passage}
                  </blockquote>
                </figure>
              )}
            </>
          ) : (
            <span className="text-muted-foreground">{t("tender.items.fate.none")}</span>
          )}
        </div>
      )}
      <div className="flex flex-wrap items-start gap-4">
        {view.canWrite && (
          // A recorded decision gives a fresh form, closed, starting from what the item holds.
          <DecideForm key={`${item.decidedAt}-d`} item={item} packages={view.workPackages} />
        )}
        {view.canWrite && item.fated && (
          <FateForm key={`${item.fate?.at ?? "none"}-f`} item={item} baseline={view.baseline} />
        )}
        {item.origin === "llm" && <FeedbackButton kind="tender_item" subjectId={item.id} />}
      </div>
    </li>
  );
}

/** A person enters an item: with a passage of a piece, or stated by them with no written source. */
function AddForm({ projectId, view }: { projectId: string; view: OfferItemsView }) {
  const t = useT();
  const id = useId();
  const record = useServerFn(recordOfferItemFn);
  const action = useAction<ItemError>((error) => `tender.items.errors.${error}`);
  const [kind, setKind] = useState<TenderItemKind>("assumption");
  const [text, setText] = useState("");
  const [chosen, setChosen] = useState<string[]>([]);
  const [article, setArticle] = useState("");
  const [tag, setTag] = useState("");
  const [pieceId, setPieceId] = useState("");
  const [passage, setPassage] = useState("");
  return (
    <details className="rounded-md border p-3 text-sm" data-testid="tender-item-add">
      <summary className="cursor-pointer font-medium">{t("tender.items.add.title")}</summary>
      <form
        className="mt-3 flex flex-col gap-2"
        onSubmit={async (event) => {
          event.preventDefault();
          const ok = await action.run(() =>
            record({
              data: {
                projectId,
                kind,
                text,
                workPackageIds: chosen,
                article,
                equipmentTag: tag,
                pieceId: pieceId === "" ? null : pieceId,
                passage: pieceId === "" ? "" : passage,
              },
            }),
          );
          if (ok) {
            setText("");
            setPassage("");
            setArticle("");
            setTag("");
          }
        }}
      >
        {action.errorAlert}
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-piece`}>{t("tender.items.add.piece")}</Label>
          <select
            id={`${id}-piece`}
            className={selectClass}
            value={pieceId}
            onChange={(event) => setPieceId(event.target.value)}
            data-testid="tender-item-add-piece"
          >
            <option value="">{t("tender.items.add.noPiece")}</option>
            {view.pieces.map((p) => (
              <option key={p.id} value={p.id}>
                {p.fileName}
              </option>
            ))}
          </select>
        </div>
        {pieceId === "" ? (
          <p className="text-xs text-muted-foreground">{t("tender.items.add.statedHint")}</p>
        ) : (
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${id}-passage`}>{t("tender.items.add.passage")}</Label>
            <Textarea
              id={`${id}-passage`}
              value={passage}
              maxLength={2000}
              required
              onChange={(event) => setPassage(event.target.value)}
              data-testid="tender-item-add-passage"
            />
            <span className="text-xs text-muted-foreground">
              {t("tender.items.add.passageHint")}
            </span>
          </div>
        )}
        <ItemFields
          id={id}
          packages={view.workPackages}
          kind={kind}
          setKind={setKind}
          text={text}
          setText={setText}
          chosen={chosen}
          setChosen={setChosen}
          article={article}
          setArticle={setArticle}
          tag={tag}
          setTag={setTag}
        />
        <div>
          <Button
            size="sm"
            type="submit"
            disabled={action.busy || text.trim() === ""}
            data-testid="tender-item-add-save"
          >
            {t("tender.items.add.save")}
          </Button>
        </div>
      </form>
    </details>
  );
}

/**
 * The model, behind the deployment's setting. Nothing is sent before a person saw the quote and
 * confirmed a cap; a run goes on only while this screen asks for its next calls.
 */
function ModelPanel({ projectId, view }: { projectId: string; view: OfferItemsView }) {
  const t = useT();
  const locale = useLocale();
  const capId = useId();
  const date = useDateFormat({ dateStyle: "short", timeStyle: "short" });
  const router = useRouter();
  const quoteFn = useServerFn(quoteOfferItemsFn);
  const startFn = useServerFn(startOfferRunFn);
  const advanceFn = useServerFn(advanceOfferRunFn);
  const stopFn = useServerFn(stopOfferRunFn);
  const [chosen, setChosen] = useState<string[]>([]);
  // The quote, with the pieces it was asked for: the run starts on those pieces and model.
  const [quote, setQuote] = useState<(OfferQuote & { pieceIds: string[] }) | null>(null);
  const [cap, setCap] = useState(0);
  const [error, setError] = useState<RunError | null>(null);
  const [busy, setBusy] = useState(false);
  const [driving, setDriving] = useState(false);
  // One loop at a time, and a stop asked from this screen ends it between two batches.
  const loop = useRef({ running: false, stop: false });
  // Leaving the screen pauses the run as a stop does: the batch under way ends, no other starts.
  useEffect(
    () => () => {
      loop.current.stop = true;
    },
    [],
  );
  const run = view.run;
  const open = run !== null && run.ended === null;
  const money = (n: number) => n.toFixed(n < 1 ? 3 : 2);

  const drive = async (runId: string) => {
    if (loop.current.running) return;
    loop.current = { running: true, stop: false };
    setDriving(true);
    setError(null);
    try {
      while (!loop.current.stop) {
        const step = await advanceFn({ data: { runId } });
        await router.invalidate();
        if (!step.ok) {
          setError(step.error);
          break;
        }
        if (step.ended !== null) break;
      }
    } catch {
      setError("failed");
    } finally {
      loop.current.running = false;
      setDriving(false);
    }
  };

  const guarded = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch {
      setError("failed");
    } finally {
      setBusy(false);
    }
  };

  if (!view.modelOn)
    return (
      <section className="flex flex-col gap-2" data-testid="tender-items-model" data-on="false">
        <h2 className="text-lg font-semibold">{t("tender.items.model.title")}</h2>
        <p className="text-sm text-muted-foreground">{t("tender.items.model.off")}</p>
      </section>
    );
  return (
    <section className="flex flex-col gap-3" data-testid="tender-items-model" data-on="true">
      <h2 className="text-lg font-semibold">{t("tender.items.model.title")}</h2>
      <Alert>
        <AlertDescription>{t("tender.items.model.on")}</AlertDescription>
      </Alert>
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{t(`tender.items.model.errors.${error}`)}</AlertDescription>
        </Alert>
      )}
      {run && (
        <div className="flex flex-col gap-1 text-sm" data-testid="tender-items-run">
          <p>
            {t("tender.items.model.last", {
              date: date.format(new Date(run.startedAt)),
              model: modelName(t, run.model),
              calls: run.calls,
              cap: run.callCap,
            })}
          </p>
          <p className="text-muted-foreground" data-testid="tender-items-run-results">
            {t("tender.items.model.results", {
              proposed: run.proposed,
              refused: run.refused,
              known: run.known,
              unanswered: run.ended === null && driving ? 0 : run.unanswered,
            })}
          </p>
          {run.ended ? (
            <p data-testid="tender-items-run-ended" data-reason={run.ended}>
              {t(`tender.items.model.ended.${run.ended}`)}
            </p>
          ) : driving ? (
            <p data-testid="tender-items-run-running">
              {t("tender.items.model.running", { calls: run.calls, cap: run.callCap })}
            </p>
          ) : (
            <p data-testid="tender-items-run-paused">
              {t("tender.items.model.paused", { calls: run.calls, cap: run.callCap })}
            </p>
          )}
          {open && view.canWrite && (
            <div className="flex flex-wrap gap-2">
              {!driving && (
                <Button
                  size="sm"
                  disabled={busy}
                  onClick={() => void drive(run.id)}
                  data-testid="tender-items-run-resume"
                >
                  {t("tender.items.model.resume")}
                </Button>
              )}
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() =>
                  void guarded(async () => {
                    loop.current.stop = true;
                    await stopFn({ data: { runId: run.id } });
                    await router.invalidate();
                  })
                }
                data-testid="tender-items-run-stop"
              >
                {t("tender.items.model.stop")}
              </Button>
            </div>
          )}
        </div>
      )}
      {view.canWrite && !driving && (
        <form
          className="flex flex-col gap-2 text-sm"
          onSubmit={(event) => {
            event.preventDefault();
            void guarded(async () => {
              setQuote(null);
              const pieceIds = chosen;
              const answer = await quoteFn({ data: { projectId, pieceIds } });
              if (!answer.ok) return setError(answer.error);
              setQuote({ ...answer, pieceIds });
              setCap(answer.calls);
            });
          }}
        >
          <fieldset className="flex flex-col gap-1">
            <legend className="font-medium">{t("tender.items.model.pieces")}</legend>
            {view.pieces.map((p) => (
              <label key={p.id} className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={chosen.includes(p.id)}
                  // No other choice while an estimate is asked: it would answer for the old one.
                  disabled={busy}
                  onChange={(event) => {
                    // The quote is of the pieces it was asked for: another choice asks again.
                    setQuote(null);
                    setChosen(
                      event.target.checked ? [...chosen, p.id] : chosen.filter((c) => c !== p.id),
                    );
                  }}
                  data-testid="tender-items-run-piece"
                />
                <span className="wrap-anywhere">{p.fileName}</span>
              </label>
            ))}
          </fieldset>
          <div>
            <Button
              size="sm"
              type="submit"
              variant="outline"
              disabled={busy || chosen.length === 0}
              data-testid="tender-items-quote"
            >
              {t("tender.items.model.quote")}
            </Button>
          </div>
        </form>
      )}
      {view.canWrite && !driving && quote && (
        <div
          className="flex flex-col gap-2 rounded-md border p-3 text-sm"
          data-testid="tender-items-quote-shown"
          data-calls={quote.calls}
        >
          <span className="font-medium">{t("tender.items.model.quoteTitle")}</span>
          <span>{t("tender.items.model.modelName", { model: modelName(t, quote.model) })}</span>
          <span>
            {t("tender.items.model.scope", {
              pieces: quote.pieces,
              fragments: quote.fragments,
              examined: quote.examined,
            })}
          </span>
          {quote.cut > 0 && (
            <span data-testid="tender-items-quote-cut">
              {t.plural("tender.items.model.cut", quote.cut, {
                chars: SENT_FRAGMENT_CHARS.toLocaleString(locale),
              })}
            </span>
          )}
          {quote.calls === 0 ? (
            <span>{t("tender.items.model.nothingLeft")}</span>
          ) : (
            <>
              <span>{t.plural("tender.items.model.calls", quote.calls)}</span>
              <span>
                {t("tender.items.model.tokens", {
                  low: quote.inputTokens.low,
                  high: quote.inputTokens.high,
                  outLow: quote.outputTokens.low,
                  outHigh: quote.outputTokens.high,
                })}
              </span>
              <span>
                {quote.cost
                  ? t("tender.items.model.cost", {
                      low: money(quote.cost.low),
                      high: money(quote.cost.high),
                      currency: quote.cost.currency,
                    })
                  : t("tender.items.model.noCost")}
              </span>
              <form
                className="flex flex-wrap items-end gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  void guarded(async () => {
                    const started = await startFn({
                      data: {
                        projectId,
                        pieceIds: quote.pieceIds,
                        callCap: cap,
                        model: quote.model,
                      },
                    });
                    if (!started.ok) return setError(started.error);
                    setQuote(null);
                    await router.invalidate();
                    void drive(started.runId);
                  });
                }}
              >
                <div className="flex flex-col gap-1">
                  <Label htmlFor={capId}>{t("tender.items.model.cap")}</Label>
                  <Input
                    id={capId}
                    type="number"
                    min={1}
                    max={quote.calls}
                    value={cap}
                    onChange={(event) => setCap(Number(event.target.value))}
                    className="w-32"
                    data-testid="tender-items-cap"
                  />
                </div>
                <Button
                  size="sm"
                  type="submit"
                  disabled={busy || !Number.isInteger(cap) || cap < 1 || cap > quote.calls}
                  data-testid="tender-items-start"
                >
                  {t("tender.items.model.confirm")}
                </Button>
              </form>
            </>
          )}
        </div>
      )}
    </section>
  );
}

export function TenderItems({
  projectId,
  view,
  filter,
  show,
}: {
  projectId: string;
  view: OfferItemsView;
  filter: ItemsFilter;
  /** Lists other items: the page's address carries the filter. */
  show: (filter: ItemsFilter) => void;
}) {
  const t = useT();
  const listed = view.items.filter(
    (i) =>
      (filter.status === undefined || i.status === filter.status) &&
      (filter.kind === undefined || i.kind === filter.kind),
  );
  return (
    <section className="flex max-w-6xl flex-col gap-6 px-5 pt-2 pb-10">
      <div className="flex flex-col gap-2">
        <h1 className="text-[1.75rem] leading-tight font-bold tracking-tight">
          {t("tender.items.title")}
        </h1>
        <p className="font-medium">{t("tender.statement")}</p>
        <p className="text-sm text-muted-foreground">{t("tender.items.intro")}</p>
        <p className="text-sm text-muted-foreground">
          {t("tender.items.amounts", { mask: AMOUNT_MASK })}
        </p>
        <p className="flex flex-wrap gap-4 text-sm">
          <Link
            to="/projects/$projectId/tender"
            params={{ projectId }}
            className="text-link hover:underline"
          >
            {t("tender.items.back")}
          </Link>
          <Link
            to="/projects/$projectId/tender-handover"
            params={{ projectId }}
            className="text-link hover:underline"
          >
            {t("tender.items.handover")}
          </Link>
        </p>
      </div>
      {!view.canWrite && (
        <p className="text-sm text-muted-foreground">{t("tender.items.decide.forbidden")}</p>
      )}
      <ModelPanel projectId={projectId} view={view} />
      {view.canWrite && <AddForm projectId={projectId} view={view} />}
      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">{t("tender.items.filters.title")}</h2>
        {/* Counts by status, each opening the list it counts: no score, no percentage. */}
        <ul
          className="flex flex-wrap gap-x-6 gap-y-1 text-sm"
          aria-label={t("tender.items.counts")}
        >
          {TENDER_ITEM_STATUSES.map((s) => (
            <li key={s}>
              <button
                type="button"
                className="text-link hover:underline"
                onClick={() => show({ status: s })}
                data-testid={`tender-items-count-${s}`}
                data-count={view.counts[s]}
              >
                {t(`tender.items.statuses.${s}`)}
                {" · "}
                <span className="tabular-nums">{view.counts[s]}</span>
              </button>
            </li>
          ))}
        </ul>
        <div className="flex flex-wrap gap-4">
          <label className="flex flex-col gap-1 text-sm">
            <span>{t("tender.items.filters.status")}</span>
            <select
              className={selectClass}
              value={filter.status ?? ""}
              onChange={(event) =>
                show({
                  ...filter,
                  status:
                    event.target.value === ""
                      ? undefined
                      : (event.target.value as TenderItemStatus),
                })
              }
              data-testid="tender-items-filter-status"
            >
              <option value="">{t("tender.items.filters.all")}</option>
              {TENDER_ITEM_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {t(`tender.items.statuses.${s}`)}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span>{t("tender.items.filters.kind")}</span>
            <select
              className={selectClass}
              value={filter.kind ?? ""}
              onChange={(event) =>
                show({
                  ...filter,
                  kind:
                    event.target.value === "" ? undefined : (event.target.value as TenderItemKind),
                })
              }
              data-testid="tender-items-filter-kind"
            >
              <option value="">{t("tender.items.filters.all")}</option>
              {TENDER_ITEM_KINDS.map((k) => (
                <option key={k} value={k}>
                  {t(`tender.items.kinds.${k}`)}
                </option>
              ))}
            </select>
          </label>
        </div>
        {listed.length === 0 ? (
          <p className="text-sm text-muted-foreground" data-testid="tender-items-none">
            {t(view.items.length === 0 ? "tender.items.empty" : "tender.items.none")}
          </p>
        ) : (
          <ul className="flex flex-col gap-3">
            {listed.map((item) => (
              <ItemCard key={item.id} item={item} view={view} />
            ))}
          </ul>
        )}
      </section>
    </section>
  );
}
