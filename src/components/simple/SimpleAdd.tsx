// The simple interface's "Add documents" (docs/UI-SIMPLE.md, PR 4): the origin is asked first,
// then the import screens of that origin are shown, the same panels as the complete interface.
// Nothing here classifies or imports by itself: every file goes through the existing server
// functions, and a person confirms what the tool proposes.
import { Link, useHydrated, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { Building2, FileStack, HelpCircle, Stamp } from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { ChainsPanel } from "@/components/project/ChainsPanel";
import { CommentsPanel } from "@/components/project/CommentsPanel";
import { PhaseSourcesPanel } from "@/components/project/PhaseSourcesPanel";
import { ReplySheetPanel } from "@/components/project/ReplySheetPanel";
import { SpecificationPanel } from "@/components/project/SpecificationPanel";
import { ScreenTour } from "@/components/tour/Tour";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { type MessageKey, useT } from "@/i18n";
import {
  getChangeOrders,
  importChangeOrder,
  recordChangeOrderStatusFn,
} from "@/lib/change-orders/change-orders";
import type { TourAnchor } from "@/lib/tour/tours";
import { cn } from "@/lib/utils";

export const ORIGINS = ["office", "manager", "contract", "unknown"] as const;
export type Origin = (typeof ORIGINS)[number];

type PanelProps<T extends (...args: never[]) => unknown> = Parameters<T>[0];

export type AddData = {
  projectId: string;
  specification: Omit<PanelProps<typeof SpecificationPanel>, "projectId">;
  comments: PanelProps<typeof CommentsPanel>["sources"];
  chains: Omit<PanelProps<typeof ChainsPanel>, "projectId">;
  phaseSources: PanelProps<typeof PhaseSourcesPanel>["sources"];
  replySheet: Omit<PanelProps<typeof ReplySheetPanel>, "projectId">;
  /** What the database's import guard answers for this person (a reading, never a right). */
  rights: { contract: boolean; returns: boolean; executionEntries: string[] };
};

const TONE: Record<Origin, string> = {
  office: "var(--party-design-office)",
  manager: "var(--party-project-manager)",
  contract: "var(--link)",
  unknown: "var(--muted-foreground)",
};
const ICON = { office: Building2, manager: Stamp, contract: FileStack, unknown: HelpCircle };

const card = "flex flex-col gap-3 rounded-2xl border bg-card p-5 sm:p-6";

export function SimpleAdd({ origin, data }: { origin: Origin | undefined; data: AddData }) {
  const t = useT();
  const { projectId } = data;
  return (
    <section
      className="flex flex-col gap-6 px-4 pt-8 pb-12 sm:px-6 md:pt-10"
      data-testid="simple-add"
    >
      <ScreenTour screen="add" />
      <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">{t("simple.add.title")}</h1>
      {origin ? <Chosen projectId={projectId} origin={origin} /> : <Choose projectId={projectId} />}
      {origin === "contract" && <Contract data={data} />}
      {origin === "manager" && <Manager data={data} />}
      {origin === "office" && <Office data={data} />}
      {origin === "unknown" && <Unknown projectId={projectId} />}
      <Link
        to="/projects/$projectId"
        params={{ projectId }}
        search={{ full: true }}
        className="self-start text-[0.9375rem] font-semibold text-link underline underline-offset-4"
        data-tour="addFull"
      >
        {t("simple.add.openFull")}
      </Link>
    </section>
  );
}

function Choose({ projectId }: { projectId: string }) {
  const t = useT();
  return (
    <section aria-labelledby="simple-add-origin" className="flex flex-col gap-4">
      <h2 id="simple-add-origin" className="text-xl font-semibold">
        {t("simple.add.question")}
      </h2>
      <ul className="grid gap-3 md:grid-cols-3" data-tour="addOrigin">
        {(["office", "manager", "contract"] as const).map((o) => {
          const Icon = ICON[o];
          return (
            <li key={o}>
              <Link
                to="/projects/$projectId"
                params={{ projectId }}
                search={{ origin: o }}
                data-testid={`simple-origin-${o}`}
                className="flex h-full min-h-40 flex-col gap-2 rounded-2xl border-2 bg-card p-5 hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
                style={{ borderColor: TONE[o] }}
              >
                <OriginTag origin={o} icon={<Icon aria-hidden className="size-4" />} />
                <span className="text-xl font-semibold">{t(`simple.add.origins.${o}.title`)}</span>
                <span className="text-[0.9375rem] text-muted-foreground">
                  {t(`simple.add.origins.${o}.detail`)}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
      <p className="text-[0.9375rem] text-muted-foreground">
        {t("simple.add.mixed")}{" "}
        <Link
          to="/projects/$projectId"
          params={{ projectId }}
          search={{ origin: "unknown" }}
          data-testid="simple-origin-unknown"
          data-tour="addUnknown"
          className="font-semibold text-link underline underline-offset-4"
        >
          {t("simple.add.unknownLink")}
        </Link>
      </p>
    </section>
  );
}

function OriginTag({ origin, icon }: { origin: Origin; icon?: ReactNode }) {
  const t = useT();
  return (
    <span
      className="flex items-center gap-1.5 self-start rounded-full border px-3 py-1 text-sm font-semibold"
      style={{ color: TONE[origin], borderColor: TONE[origin] }}
    >
      {icon}
      {t(`simple.add.origins.${origin}.tag`)}
    </span>
  );
}

function Chosen({ projectId, origin }: { projectId: string; origin: Origin }) {
  const t = useT();
  const Icon = ICON[origin];
  return (
    <div className="flex flex-wrap items-center gap-3">
      <OriginTag origin={origin} icon={<Icon aria-hidden className="size-4" />} />
      <Link
        to="/projects/$projectId"
        params={{ projectId }}
        search={{}}
        className="text-[0.9375rem] font-semibold text-link underline underline-offset-4"
        data-tour="addChange"
      >
        {t("simple.add.change")}
      </Link>
    </div>
  );
}

/** A hint card that leads to another screen. */
function Pointer({
  title,
  text,
  children,
  testId,
  tour,
}: {
  title: string;
  text: string;
  children: ReactNode;
  testId?: string;
  /** The help sentence of the card (data-tour). */
  tour: TourAnchor;
}) {
  return (
    <div className={card} data-testid={testId} data-tour={tour}>
      <h2 className="text-lg font-semibold">{title}</h2>
      <p className="text-[0.9375rem] text-muted-foreground">{text}</p>
      <div className="flex flex-wrap gap-3">{children}</div>
    </div>
  );
}

const pointerLink = cn(buttonVariants({ variant: "outline" }), "min-h-11");

/** Said instead of a panel this person's roles do not allow, before any file is chosen. */
function NoRight({ text }: { text: string }) {
  return (
    <p
      className={cn(card, "text-[0.9375rem]")}
      data-testid="simple-add-no-right"
      data-tour="addNoRight"
    >
      {text}
    </p>
  );
}

function Contract({ data }: { data: AddData }) {
  const t = useT();
  const { projectId } = data;
  if (!data.rights.contract) return <NoRight text={t("simple.add.noRight.contract")} />;
  return (
    <>
      <div className={card} data-tour="addSpecification">
        <SpecificationPanel projectId={projectId} {...data.specification} />
      </div>
      <ChangeOrderForm data={data} />
      <Pointer
        title={t("simple.add.standards.title")}
        text={t("simple.add.standards.text")}
        tour="addStandards"
      >
        <Link to="/projects/$projectId/references" params={{ projectId }} className={pointerLink}>
          {t("simple.add.standards.open")}
        </Link>
      </Pointer>
    </>
  );
}

function Manager({ data }: { data: AddData }) {
  const t = useT();
  const { projectId } = data;
  return (
    <>
      {data.rights.returns ? (
        <>
          <div className={card} data-tour="addComments">
            <CommentsPanel projectId={projectId} sources={data.comments} />
          </div>
          <Pointer
            title={t("simple.add.visa.title")}
            text={t("simple.add.visa.text")}
            tour="addVisa"
          >
            <Link to="/projects/$projectId/register" params={{ projectId }} className={pointerLink}>
              {t("simple.add.visa.open")}
            </Link>
          </Pointer>
          <div className={card} data-tour="addChains">
            <ChainsPanel projectId={projectId} {...data.chains} />
          </div>
          <div className={card} data-tour="addReplySheet">
            <ReplySheetPanel projectId={projectId} {...data.replySheet} />
          </div>
        </>
      ) : (
        <NoRight text={t("simple.add.noRight.returns")} />
      )}
      {data.rights.contract && (
        <div className={card} data-tour="addMinutes">
          <PhaseSourcesPanel
            projectId={projectId}
            sources={data.phaseSources}
            only="site_minutes"
          />
        </div>
      )}
      <Pointer
        title={t("simple.add.snags.title")}
        text={t("simple.add.snags.text")}
        tour="addSnags"
      >
        <Link to="/projects/$projectId/snags" params={{ projectId }} className={pointerLink}>
          {t("simple.add.snags.open")}
        </Link>
      </Pointer>
      <Pointer
        title={t("simple.add.answers.title")}
        text={t("simple.add.answers.text")}
        tour="addAnswers"
      >
        <Link to="/projects/$projectId/pm-questions" params={{ projectId }} className={pointerLink}>
          {t("simple.add.answers.open")}
        </Link>
      </Pointer>
    </>
  );
}

function Office({ data }: { data: AddData }) {
  const t = useT();
  const { projectId } = data;
  const executionEntries = new Set(data.rights.executionEntries);
  return (
    <>
      <Pointer
        title={t("simple.add.index.title")}
        text={t("simple.add.index.text")}
        testId="simple-add-index"
        tour="addIndex"
      >
        <Link to="/projects/$projectId/register" params={{ projectId }} className={pointerLink}>
          {t("simple.add.index.open")}
        </Link>
      </Pointer>
      {executionEntries.size > 0 ? (
        <div className={card} data-tour="addExecution">
          <PhaseSourcesPanel
            projectId={projectId}
            sources={{
              ...data.phaseSources,
              entries: data.phaseSources.entries.filter((e) => executionEntries.has(e.id)),
            }}
            only="execution"
          />
        </div>
      ) : (
        <NoRight text={t("simple.add.noRight.execution")} />
      )}
      <Pointer
        title={t("simple.add.order.title")}
        text={t("simple.add.order.text")}
        tour="addOrder"
      >
        <Link to="/projects/$projectId/orders" params={{ projectId }} className={pointerLink}>
          {t("simple.add.order.open")}
        </Link>
      </Pointer>
    </>
  );
}

/** No backend guesses the origin of a file yet: the person is helped to choose it. */
function Unknown({ projectId }: { projectId: string }) {
  const t = useT();
  return (
    <div className={card} data-testid="simple-add-unknown">
      <h2 className="text-lg font-semibold">{t("simple.add.unknown.title")}</h2>
      <p className="text-[0.9375rem] text-muted-foreground">{t("simple.add.unknown.text")}</p>
      <ul className="flex flex-col gap-3" data-tour="addOrigin">
        {(["office", "manager", "contract"] as const).map((o) => (
          <li key={o} className="flex flex-col gap-1 rounded-xl border p-4">
            <span className="font-semibold">{t(`simple.add.origins.${o}.title`)}</span>
            <span className="text-[0.9375rem] text-muted-foreground">
              {t(`simple.add.unknown.examples.${o}`)}
            </span>
            <Link
              to="/projects/$projectId"
              params={{ projectId }}
              search={{ origin: o }}
              className="self-start text-[0.9375rem] font-semibold text-link underline underline-offset-4"
            >
              {t("simple.add.unknown.choose")}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

const FM_STATUSES = ["submitted", "accepted", "refused"] as const;
type FmStatus = (typeof FM_STATUSES)[number];

/**
 * A change order with the status it has today, given at the moment it is added (mockup
 * "AjouterFM"): the import, then the statuses the database allows in order (submitted, then
 * accepted or refused), each with the person's own reason. A file imported before gets only the
 * statuses it does not hold yet.
 */
function ChangeOrderForm({ data }: { data: AddData }) {
  const t = useT();
  const id = useId();
  const router = useRouter();
  const hydrated = useHydrated();
  const upload = useServerFn(importChangeOrder);
  const record = useServerFn(recordChangeOrderStatusFn);
  const readOrders = useServerFn(getChangeOrders);
  const [status, setStatus] = useState<FmStatus>("submitted");
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<{
    error: boolean;
    key: MessageKey;
    number?: string;
    existing?: string;
  } | null>(null);
  const { projectId } = data;
  const workPackages = data.specification.workPackages;
  return (
    <form
      aria-labelledby={`${id}-title`}
      className={card}
      data-testid="simple-change-order"
      data-tour="addChangeOrder"
      onSubmit={async (event) => {
        event.preventDefault();
        const form = event.currentTarget;
        const values = new FormData(form);
        const number = String(values.get("number") ?? "").trim();
        const reason = String(values.get("reason") ?? "").trim();
        const decision = String(values.get("decisionReason") ?? "").trim();
        const effectiveOn = String(values.get("effectiveOn") ?? "") || null;
        const body = new FormData();
        body.set("projectId", projectId);
        const file = values.get("file");
        if (file instanceof File) body.set("file", file);
        body.set(
          "changeOrder",
          JSON.stringify({ number, workPackageIds: values.getAll("workPackage") }),
        );
        setPending(true);
        setNotice(null);
        try {
          const imported = await upload({ data: body });
          if (!imported.ok) {
            // The same file imported before under another number: the server changed nothing.
            if (imported.error === "otherNumber") {
              setNotice({
                error: true,
                key: "simple.add.changeOrder.otherNumber",
                number,
                existing: imported.existing,
              });
              return;
            }
            setNotice({
              error: true,
              key: (imported.error === "duplicateNumber" || imported.error === "notChangeOrder"
                ? `changeOrders.errors.${imported.error}`
                : `import.errors.${imported.error}`) as MessageKey,
            });
            return;
          }
          // The same file imported before under this number: only the statuses it does not hold
          // yet are recorded. A draft goes on to its submission like a new order.
          let current: string | null = null;
          let currentDate: string | null = null;
          if (imported.duplicate) {
            const known = await readOrders({ data: { projectId } });
            const order = known.changeOrders.find((o) => o.documentId === imported.documentId);
            current = order?.status ?? null;
            currentDate = order?.effectiveOn ?? null;
          }
          if (current === "draft") current = null;
          const wanted: FmStatus[] = status === "submitted" ? ["submitted"] : ["submitted", status];
          const already = current === null ? 0 : wanted.indexOf(current as FmStatus) + 1;
          if (current !== null && already === 0) {
            setNotice({ error: true, key: "simple.add.changeOrder.otherStatus", number });
            return;
          }
          // Already accepted from another date: a correction of the date is made on the change
          // orders screen, never taken as nothing to do.
          if (current === "accepted" && status === "accepted" && currentDate !== effectiveOn) {
            setNotice({ error: true, key: "simple.add.changeOrder.otherDate", number });
            return;
          }
          let recorded: FmStatus | null = null;
          for (const step of wanted.slice(already)) {
            const done = await record({
              data: {
                documentId: imported.documentId,
                status: step,
                reason: step === "submitted" ? reason : decision,
                effectiveOn: step === "accepted" ? effectiveOn : null,
              },
            });
            if (!done.ok) {
              setNotice({
                error: true,
                key:
                  recorded === null
                    ? `simple.add.changeOrder.failed.${done.error}`
                    : `simple.add.changeOrder.failedAfter.${done.error}`,
                number,
              });
              return;
            }
            recorded = step;
          }
          form.reset();
          setStatus("submitted");
          setNotice({ error: false, key: `simple.add.changeOrder.done.${status}`, number });
        } finally {
          setPending(false);
          await router.invalidate();
        }
      }}
    >
      <h2 id={`${id}-title`} className="text-lg font-semibold">
        {t("simple.add.changeOrder.title")}
      </h2>
      <p className="text-[0.9375rem] text-muted-foreground">{t("simple.add.changeOrder.text")}</p>
      <div className="flex flex-wrap gap-4">
        <div className="flex min-w-0 flex-1 basis-64 flex-col gap-2">
          <Label htmlFor={`${id}-file`}>{t("changeOrders.file")}</Label>
          <Input id={`${id}-file`} name="file" type="file" accept=".pdf,.docx" required />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor={`${id}-number`}>{t("changeOrders.number")}</Label>
          <Input id={`${id}-number`} name="number" required maxLength={100} className="w-40" />
        </div>
      </div>
      {workPackages.length > 0 && (
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 text-sm font-medium">{t("changeOrders.workPackages")}</legend>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-[0.9375rem]">
            {workPackages.map((wp) => (
              <label key={wp.id} className="flex min-h-11 items-center gap-2">
                <input type="checkbox" name="workPackage" value={wp.id} className="size-4" />
                {wp.code}
              </label>
            ))}
          </div>
        </fieldset>
      )}
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 font-semibold">{t("simple.add.changeOrder.where")}</legend>
        <div className="flex flex-wrap gap-2">
          {FM_STATUSES.map((s) => (
            <Button
              key={s}
              type="button"
              size="lg"
              variant={status === s ? "default" : "outline"}
              aria-pressed={status === s}
              disabled={!hydrated}
              onClick={() => setStatus(s)}
            >
              {t(`simple.add.changeOrder.status.${s}`)}
            </Button>
          ))}
        </div>
        <p className="text-sm text-muted-foreground">
          {t(`simple.add.changeOrder.statusHint.${status}`)}
        </p>
      </fieldset>
      <div className="flex flex-col gap-2">
        <Label htmlFor={`${id}-reason`}>{t("simple.add.changeOrder.reason")}</Label>
        <Textarea id={`${id}-reason`} name="reason" required maxLength={2000} rows={2} />
      </div>
      {status !== "submitted" && (
        <div className="flex flex-col gap-2">
          <Label htmlFor={`${id}-decision`}>
            {t(`simple.add.changeOrder.decisionReason.${status}`)}
          </Label>
          <Textarea
            id={`${id}-decision`}
            name="decisionReason"
            required
            maxLength={2000}
            rows={2}
          />
        </div>
      )}
      {status === "accepted" && (
        <div className="flex flex-col gap-2">
          <Label htmlFor={`${id}-on`}>{t("simple.add.changeOrder.effectiveOn")}</Label>
          <Input id={`${id}-on`} name="effectiveOn" type="date" required className="w-auto" />
        </div>
      )}
      <Button type="submit" size="lg" className="self-start" disabled={pending || !hydrated}>
        {t("simple.add.changeOrder.submit")}
      </Button>
      {notice && (
        <Alert
          variant={notice.error ? "destructive" : "default"}
          role={notice.error ? "alert" : "status"}
        >
          <AlertDescription className="flex flex-col gap-2">
            <span>
              {t(notice.key, { number: notice.number ?? "", existing: notice.existing ?? "" })}
            </span>
            <Link
              to="/projects/$projectId/change-orders"
              params={{ projectId }}
              className="font-semibold text-link underline underline-offset-4"
            >
              {t("simple.add.changeOrder.open")}
            </Link>
          </AlertDescription>
        </Alert>
      )}
    </form>
  );
}
