// One entry of the register, one decision at a time (docs/UI-SIMPLE.md): checking a document
// (each value the model read in a calculation note confirmed against the note, the checklist,
// then the results and the decision) and approving it under the four-eyes rule. The document
// stays beside the decision. Every act goes through the complete interface's own server
// functions; the database refuses what a role or the four-eyes rule does not allow.
import { Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { ArrowLeft, Check, CircleAlert } from "lucide-react";
import { type ReactNode, useState } from "react";
import { FeedbackButton } from "@/components/feedback/FeedbackButton";
import { FireSafetyStatement } from "@/components/fire-safety/FireSafetyStatement";
import { NoteChecks, Refusal } from "@/components/register/RegisterParts";
import { SourceViewer } from "@/components/source/SourceViewer";
import { ScreenTour } from "@/components/tour/Tour";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useAction } from "@/components/use-action";
import { type MessageKey, useLocale, useT } from "@/i18n";
import {
  createNoteCheck,
  decideNoteItem,
  type getNotes,
  PENDING_STATES,
  proposeInventory,
  recordNoteOutcome,
} from "@/lib/calc-note/notes";
import { otherReading } from "@/lib/calc-note/numbers";
import { runCheckFn } from "@/lib/checks/checks";
import { inputLabel, RULES, type RuleId, ruleInputs } from "@/lib/checks/rules";
import { readDepositFn, returnIndex } from "@/lib/office/office";
import { markChecklistItemFn } from "@/lib/recurring/recurring";
import { CAUSES } from "@/lib/refusals/list";
import { isLate, type RegisterRow } from "@/lib/register/rank";
import { type getRegister, recordIndexEvent } from "@/lib/register/register";
import type { getEntryDocuments, getProjectPeople } from "@/lib/simple/people";
import { cn, selectClass } from "@/lib/utils";
import type { ProjectRole } from "@/lib/workflow/workflow";

type Register = Awaited<ReturnType<typeof getRegister>>;
type Entry = NonNullable<Register["entry"]>;
type Notes = Awaited<ReturnType<typeof getNotes>>;
type Note = Notes["notes"][number];
type Item = Note["items"][number];
type People = Awaited<ReturnType<typeof getProjectPeople>>;
type Documents = Awaited<ReturnType<typeof getEntryDocuments>>;
type DepositFile = Entry["exchange"]["files"][number];
type Source = Parameters<typeof SourceViewer>[0]["source"];

const has = (roles: ProjectRole[], ...wanted: ProjectRole[]) =>
  wanted.some((r) => roles.includes(r));

const card = "flex flex-col gap-4 rounded-2xl border bg-card p-5 shadow-xs sm:p-6";

export type Acted = "verified" | "approved" | "returned";

/** The act just recorded, and the next entry waiting at the same step. */
function Done({
  projectId,
  acted,
  next,
}: {
  projectId: string;
  acted: Acted;
  next: RegisterRow | undefined;
}) {
  const t = useT();
  if (acted === "returned")
    return (
      <div className={card} role="status" data-testid="simple-returned">
        <h2 className="text-xl font-semibold">{t("simple.decision.returned")}</h2>
        <div>
          <NextLink projectId={projectId} next={next} />
        </div>
      </div>
    );
  return acted === "verified" ? (
    <div className={card} role="status" data-testid="simple-verified">
      <h2 className="text-xl font-semibold">{t("simple.decision.verify.done")}</h2>
      <div>
        <NextLink projectId={projectId} next={next} />
      </div>
    </div>
  ) : (
    <div className={card} role="status" data-testid="simple-approved">
      <h2 className="text-xl font-semibold">{t("simple.decision.approve.done")}</h2>
      <p className="text-[0.9375rem] text-muted-foreground">
        {t("simple.decision.approve.depositHint")}
      </p>
      <div>
        <NextLink projectId={projectId} next={next} />
      </div>
    </div>
  );
}

export function SimpleDecision({
  projectId,
  register,
  entry,
  notes,
  people,
  documents,
  verifiedByMe,
  draftedByMe,
  acted,
  actedAt,
  onActed,
}: {
  projectId: string;
  register: Register;
  entry: Entry;
  notes: Notes | null;
  people: People | null;
  /** The documents read for the entry, oldest first (getEntryDocuments). */
  documents: Documents;
  /** `entryId/index` of the indices this person verified (getMyWork). */
  verifiedByMe: string[];
  /** `entryId/index` of the indices this person drafted (getMyWork): they do not verify them. */
  draftedByMe: string[];
  /** The act this person just recorded on this entry: shown until they leave, whatever reloads. */
  acted: Acted | null;
  /** The step the entry was at when that act was recorded. */
  actedAt: string | null;
  onActed: (kind: Acted) => void;
}) {
  const t = useT();
  const { row } = entry;
  const office = register.offices[row.entryId]?.name ?? null;
  // The latest file deposited at the current index (a returned index may be deposited again
  // under the same label) and the latest document read for it, in-house files included.
  const file = entry.exchange.files.filter((f) => f.index === row.index).at(-1);
  const unread = file?.read === false ? file : null;
  const document = documents.filter((d) => d.index_label === row.index).at(-1);
  // The note read from that document, when the entry is a calculation note and its file was read.
  const note =
    row.kind === "calculation_note" && document && !unread
      ? (notes?.notes.find((n) => n.document_id === document.id) ?? null)
      : null;
  const documentSource: Source | null = file
    ? { indexFileId: file.id }
    : document
      ? { documentId: document.id }
      : null;
  // The next entry waiting at the same step on our side, late first as on To do. After an act,
  // the step the person was deciding, recorded with the act: a return moves the entry to drafting.
  const step =
    acted === "verified"
      ? "verification"
      : acted === "approved"
        ? "approval"
        : acted === "returned"
          ? actedAt === "approval"
            ? "approval"
            : "verification"
          : row.step;
  const mine = new Set(verifiedByMe);
  const drafted = new Set(draftedByMe);
  const waiting = register.rows.filter(
    (r) =>
      r.step === step &&
      r.entryId !== row.entryId &&
      r.holder === "us" &&
      // The four-eyes rule: an index this person verified waits for another approver, one they
      // drafted for another checker.
      !(step === "approval" && mine.has(`${r.entryId}/${r.index ?? ""}`)) &&
      !(step === "verification" && drafted.has(`${r.entryId}/${r.index ?? ""}`)),
  );
  const next = waiting.find((r) => isLate(r, register.today)) ?? waiting[0];
  const who = office ? t("simple.decision.byOffice", { office }) : t("simple.decision.byUs");
  const title =
    step === "approval"
      ? t("simple.decision.approve.title")
      : row.kind === "calculation_note"
        ? t("simple.decision.verify.titleNote")
        : t("simple.decision.verify.title");

  return (
    <section className="flex flex-col gap-6 px-4 pt-6 pb-12 sm:px-6" data-testid="simple-decision">
      <ScreenTour screen={step === "approval" ? "approve" : "verify"} />
      <div className="flex flex-col gap-2">
        <Link
          to="/projects/$projectId/today"
          params={{ projectId }}
          data-tour="decisionBack"
          className="inline-flex items-center gap-1 text-[0.9375rem] text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="size-4" aria-hidden />
          {t("simple.nav.today")}
        </Link>
        <p className="text-[0.9375rem] text-muted-foreground">{title}</p>
        <h1 className="text-[1.75rem] leading-tight font-bold tracking-tight">{row.title}</h1>
        <p className="text-[0.9375rem] text-muted-foreground">
          {row.code}
          {row.index && ` · ${t("today.index", { index: row.index })}`} · {who}
        </p>
      </div>
      {acted ? (
        <Split source={documentSource}>
          <Done projectId={projectId} acted={acted} next={next} />
        </Split>
      ) : row.step === "verification" ? (
        <Verify
          projectId={projectId}
          entry={entry}
          roles={register.roles}
          note={note}
          external={notes?.external ?? false}
          requirements={notes?.requirements ?? []}
          canCheck={notes?.canCheck ?? false}
          documentSource={documentSource}
          unread={unread}
          office={office}
          draftedByMe={drafted.has(`${row.entryId}/${row.index ?? ""}`)}
          onActed={onActed}
        />
      ) : (
        <Approve
          projectId={projectId}
          entry={entry}
          roles={register.roles}
          people={people}
          documentSource={documentSource}
          office={office}
          next={next}
          onActed={onActed}
        />
      )}
    </section>
  );
}

/** The document on the left, the decision on the right; one above the other on a phone. */
function Split({ source, children }: { source: Source | null; children: ReactNode }) {
  const t = useT();
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
      <section
        className="h-[45vh] min-h-72 overflow-hidden rounded-2xl border bg-card lg:sticky lg:top-[calc(var(--preview-h)+4.5rem)] lg:h-[calc(100vh-var(--preview-h)-6rem)]"
        aria-label={t("simple.decision.document")}
        data-tour="decisionDocument"
      >
        {source ? (
          <SourceViewer key={JSON.stringify(source)} source={source} />
        ) : (
          <p className="p-5 text-[0.9375rem] text-muted-foreground" data-testid="simple-no-file">
            {t("simple.decision.noFile")}
          </p>
        )}
      </section>
      <div className="flex min-w-0 flex-col gap-5">{children}</div>
    </div>
  );
}

function Steps({ steps, at }: { steps: MessageKey[]; at: number }) {
  const t = useT();
  return (
    <ol
      className="flex flex-wrap gap-2 text-[0.9375rem]"
      aria-label={t("simple.decision.steps")}
      data-tour="decisionSteps"
    >
      {steps.map((s, i) => (
        <li
          key={s}
          aria-current={i === at ? "step" : undefined}
          className={cn(
            "rounded-full border px-3 py-1",
            i === at && "border-primary bg-primary/10 font-semibold",
            i < at && "text-muted-foreground",
          )}
        >
          {i < at && <Check className="mr-1 inline size-4" aria-hidden />}
          {i + 1}. {t(s)}
        </li>
      ))}
    </ol>
  );
}

function NextLink({ projectId, next }: { projectId: string; next: RegisterRow | undefined }) {
  const t = useT();
  return next ? (
    <Link
      to="/projects/$projectId/register"
      params={{ projectId }}
      search={{ entry: next.entryId }}
      className={buttonVariants({ size: "lg" })}
      data-tour="decisionNext"
    >
      {t("simple.decision.next", { title: next.title })}
    </Link>
  ) : (
    <Link
      to="/projects/$projectId/today"
      params={{ projectId }}
      className={buttonVariants({ size: "lg" })}
      data-tour="decisionNext"
    >
      {t("simple.decision.backToToday")}
    </Link>
  );
}

function FullLink({
  projectId,
  entryId,
  notes,
}: {
  projectId: string;
  entryId: string;
  notes?: boolean;
}) {
  const t = useT();
  return notes ? (
    <Link
      to="/projects/$projectId/notes"
      params={{ projectId }}
      className="text-[0.9375rem] text-link underline"
      data-tour="decisionFull"
    >
      {t("simple.decision.openNotes")}
    </Link>
  ) : (
    <Link
      to="/projects/$projectId/register"
      params={{ projectId }}
      search={{ entry: entryId, full: true }}
      className="text-[0.9375rem] text-link underline"
      data-tour="decisionFull"
    >
      {t("simple.decision.openFull")}
    </Link>
  );
}

// ---------------------------------------------------------------------------------------------
// Checking

function Verify({
  projectId,
  entry,
  roles,
  note,
  external,
  requirements,
  canCheck,
  documentSource,
  unread,
  office,
  draftedByMe,
  onActed,
}: {
  projectId: string;
  entry: Entry;
  roles: ProjectRole[];
  note: Note | null;
  external: boolean;
  requirements: Notes["requirements"];
  canCheck: boolean;
  documentSource: Source | null;
  unread: DepositFile | null;
  office: string | null;
  /** This person drafted the index: another checker verifies it (the four-eyes rule). */
  draftedByMe: boolean;
  onActed: (kind: Acted) => void;
}) {
  const t = useT();
  const { row } = entry;
  // Whoever drafted the index neither verifies it, nor ticks its checklist, nor gives it back.
  const checker = has(roles, "checker") && !draftedByMe;
  // A producer confirms the values and sets their checks up too (require_note_checker); only a
  // checker verifies the index.
  const decides = checker || (row.kind === "calculation_note" && has(roles, "producer", "checker"));
  const notVerifying = draftedByMe
    ? t("simple.decision.verify.draftedByYou")
    : t("simple.decision.verify.producerDone");
  const proposed = note?.items.filter((i) => i.state === "proposed") ?? [];
  // Values confirmed whose calculation is still open: the database refuses to verify the note
  // until each one is computed by the engine or settled by a person with a reason (AR070).
  const open = note?.items.filter((i) => i.state !== "proposed" && isPending(i.state)) ?? [];
  const toMark = entry.checklist.filter((c) => c.mark === null);
  const [skipChecklist, setSkipChecklist] = useState(false);
  const [skipRead, setSkipRead] = useState(false);
  // Passages with a number the model has not examined yet: the reading goes on in batches.
  const unexamined = note ? note.passages.withNumber - note.passages.examined : 0;
  const steps: MessageKey[] = [
    ...(note
      ? (["simple.decision.verify.steps.values", "simple.decision.verify.steps.calcs"] as const)
      : []),
    ...(entry.checklist.length > 0 && checker
      ? (["simple.decision.verify.steps.checklist"] as const)
      : []),
    "simple.decision.verify.steps.decide",
  ];
  const stage = unread
    ? "read"
    : note && (proposed.length > 0 || note.items.length === 0 || (unexamined > 0 && !skipRead))
      ? "values"
      : open.length > 0
        ? "calcs"
        : checker && toMark.length > 0 && !skipChecklist
          ? "checklist"
          : "decide";
  const at = steps.indexOf(`simple.decision.verify.steps.${stage}` as MessageKey);
  const [first] = proposed;
  const shown = stage === "values" ? first : stage === "calcs" ? open[0] : undefined;
  const source: Source | null =
    shown && !external ? { fragmentId: shown.fragment_id, passage: shown.passage } : documentSource;

  if (!decides)
    return (
      <Split source={documentSource}>
        <div className={card}>
          <p className="text-[0.9375rem]">
            {draftedByMe
              ? t("simple.decision.verify.draftedByYou")
              : t("simple.decision.verify.notYours")}
          </p>
          <FullLink projectId={projectId} entryId={row.entryId} />
        </div>
      </Split>
    );

  return (
    <Split source={source}>
      {stage !== "read" && <Steps steps={steps} at={Math.max(at, 0)} />}
      {stage === "read" && unread && <ReadDeposit file={unread} />}
      {stage === "values" && note && (
        <Values
          note={note}
          first={first}
          external={external}
          projectId={projectId}
          unexamined={unexamined}
          onSkip={() => setSkipRead(true)}
        />
      )}
      {stage === "calcs" && note && open[0] && (
        <Calcs
          projectId={projectId}
          note={note}
          open={open}
          item={open[0]}
          requirements={requirements}
          canCheck={canCheck}
        />
      )}
      {stage === "checklist" && <Checklist entry={entry} onSkip={() => setSkipChecklist(true)} />}
      {stage === "decide" &&
        (checker ? (
          <VerifyDecision projectId={projectId} entry={entry} note={note} onActed={onActed} />
        ) : (
          <div className={card} data-testid="simple-producer-done">
            <p className="text-[0.9375rem]">{notVerifying}</p>
          </div>
        ))}
      {checker && (
        // The index can be given back at every step, not only once everything is decided.
        <div className={card}>
          <GiveBack entry={entry} kind="verification_returned" office={office} onActed={onActed} />
        </div>
      )}
    </Split>
  );
}

/** A deposit not read yet: its values and checks exist only once our side reads it (R15). */
function ReadDeposit({ file }: { file: DepositFile }) {
  const t = useT();
  const read = useServerFn(readDepositFn);
  const { run, error, busy } = useAction();
  return (
    <div className={card} data-testid="simple-unread" data-tour="readDeposit">
      <h2 className="text-xl font-semibold">{t("simple.decision.verify.unread")}</h2>
      <p className="text-[0.9375rem] text-muted-foreground">
        {t("simple.decision.verify.unreadDetail", { file: file.fileName })}
      </p>
      {file.canRead && (
        <Button
          size="lg"
          className="w-fit"
          disabled={busy}
          onClick={() => void run(() => read({ data: { fileId: file.id } }))}
        >
          {t("simple.decision.verify.readDeposit")}
        </Button>
      )}
      <Refusal error={error} />
    </div>
  );
}

const noteRefusal = (error: string): MessageKey => `notes.errors.${error}` as MessageKey;
const isPending = (state: string) => (PENDING_STATES as readonly string[]).includes(state);

/**
 * One confirmed value whose calculation is open: the rule engine computes it (the producer sets
 * the check up), or a person settles it with a reason, as on the complete notes screen.
 */
function Calcs({
  projectId,
  note,
  open,
  item,
  requirements,
  canCheck,
}: {
  projectId: string;
  note: Note;
  open: Item[];
  item: Item;
  requirements: Notes["requirements"];
  canCheck: boolean;
}) {
  const t = useT();
  const { act, busy, errorAlert } = useAction(noteRefusal);
  const create = useServerFn(createNoteCheck);
  const runCheck = useServerFn(runCheckFn);
  const settle = useServerFn(recordNoteOutcome);
  const [rule, setRule] = useState<RuleId>("threshold");
  const [how, setHow] = useState<"engine" | "byMe" | "notApplicable" | null>(null);
  const id = item.item_id;
  const settled = note.items.filter((i) => i.state !== "proposed").length - open.length;
  const spec = ruleInputs(rule);
  const withCheck =
    item.check_id !== null && item.state !== "validated" && item.state !== "not_checked";
  const choose = (next: typeof how) => setHow((current) => (current === next ? null : next));
  const reasoned = (kind: "byMe" | "notApplicable") => (
    <form
      className="flex flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        const reason = String(new FormData(event.currentTarget).get("reason") ?? "");
        void act(async () => {
          if (kind === "notApplicable")
            return settle({ data: { itemId: id, kind: "not_applicable", reason } });
          // Checked by a person, not by the engine: "not checked" by the engine, then reviewed.
          if (item.state !== "not_checked") {
            const first = await settle({ data: { itemId: id, kind: "not_checked" } });
            if (!first.ok) return first;
          }
          return settle({ data: { itemId: id, kind: "reviewed", reason } });
        }).then((outcome) => outcome.ok && setHow(null));
      }}
    >
      <Label htmlFor={`simple-reason-${kind}`}>{t("notes.reason")}</Label>
      <Textarea id={`simple-reason-${kind}`} name="reason" rows={2} maxLength={2000} required />
      <Button type="submit" disabled={busy} className="w-fit">
        {t("simple.decision.verify.calcSave")}
      </Button>
    </form>
  );

  return (
    <section className={card} data-testid="simple-calc" aria-label={item.quantity} data-tour="calc">
      <p className="text-[0.9375rem] text-muted-foreground">
        {t("simple.decision.verify.calcPosition", {
          position: settled + 1,
          total: settled + open.length,
        })}
      </p>
      <div className="flex flex-col gap-1">
        <h2 className="text-lg font-semibold">{item.quantity}</h2>
        <p className="text-3xl font-bold tracking-tight">
          {item.value} {item.unit}
        </p>
      </div>
      <p className="text-[0.9375rem] font-medium">{t("simple.decision.verify.calcQuestion")}</p>
      <div className="flex flex-col gap-2">
        {withCheck && item.check_id ? (
          <Button
            size="lg"
            disabled={busy}
            onClick={() => {
              const checkId = item.check_id as string;
              void act(async () => {
                const outcome = await runCheck({ data: { checkId } });
                if (outcome.ok) return outcome;
                const known = ["notValidated", "stale", "forbidden"] as const;
                return {
                  ok: false as const,
                  error: known.find((k) => k === outcome.error) ?? "invalid",
                };
              });
            }}
          >
            {t("checks.run")}
          </Button>
        ) : item.state === "validated" && canCheck && requirements.length > 0 ? (
          <Button
            size="lg"
            variant={how === "engine" ? "default" : "outline"}
            aria-expanded={how === "engine"}
            disabled={busy}
            onClick={() => choose("engine")}
          >
            {t("simple.decision.verify.calcEngine")}
          </Button>
        ) : item.state === "validated" ? (
          <p className="text-sm text-muted-foreground">
            {t(canCheck ? "notes.checkNeedsRequirement" : "notes.checkNeedsProducer")}
          </p>
        ) : null}
        {how === "engine" && (
          <form
            className="flex flex-col gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              const form = new FormData(event.currentTarget);
              const inputName = String(form.get("input") ?? "");
              void act(() =>
                create({
                  data: {
                    itemId: id,
                    requirementId: String(form.get("requirement")),
                    rule,
                    objectLabel: String(form.get("object")),
                    ...(inputName && { inputName }),
                  },
                }),
              ).then((outcome) => outcome.ok && setHow(null));
            }}
          >
            <div className="flex flex-col gap-1">
              <Label htmlFor="simple-requirement">{t("notes.requirement")}</Label>
              <select
                id="simple-requirement"
                name="requirement"
                className={cn(selectClass, "w-full max-w-full")}
              >
                {requirements.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.text}
                    {r.threshold && ` (${r.comparator} ${r.threshold} ${r.unit})`}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="simple-rule">{t("notes.rule")}</Label>
              <select
                id="simple-rule"
                name="rule"
                value={rule}
                onChange={(event) => setRule(event.target.value as RuleId)}
                className={cn(selectClass, "w-full max-w-full")}
              >
                {RULES.map((r) => (
                  <option key={r} value={r}>
                    {t(`checks.rules.${r}`)}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="simple-input">{t("notes.inputName")}</Label>
              <select
                id="simple-input"
                name="input"
                className={cn(selectClass, "w-full max-w-full")}
              >
                {[...spec.required, ...spec.optional].map((name) => (
                  <option key={name} value={name}>
                    {inputLabel(t, name)}
                  </option>
                ))}
                <option value="">{t("notes.noInput")}</option>
              </select>
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="simple-object">{t("notes.object")}</Label>
              <Input id="simple-object" name="object" required />
            </div>
            <Button type="submit" disabled={busy} className="w-fit">
              {t("notes.createCheck")}
            </Button>
          </form>
        )}
        <Button
          size="lg"
          variant={how === "byMe" ? "default" : "outline"}
          aria-expanded={how === "byMe"}
          disabled={busy}
          onClick={() => choose("byMe")}
        >
          {t("simple.decision.verify.calcByMe")}
        </Button>
        {how === "byMe" && reasoned("byMe")}
        <Button
          size="lg"
          variant={how === "notApplicable" ? "default" : "ghost"}
          aria-expanded={how === "notApplicable"}
          disabled={busy}
          onClick={() => choose("notApplicable")}
        >
          {t("notes.notApplicable")}
        </Button>
        {how === "notApplicable" && reasoned("notApplicable")}
      </div>
      {errorAlert}
      <p className="text-sm text-muted-foreground">{t("simple.decision.verify.calcHint")}</p>
      <FullLink projectId={projectId} entryId="" notes />
    </section>
  );
}

function Values({
  note,
  first,
  external,
  projectId,
  unexamined,
  onSkip,
}: {
  note: Note;
  first: Item | undefined;
  external: boolean;
  projectId: string;
  unexamined: number;
  onSkip: () => void;
}) {
  const t = useT();
  const locale = useLocale();
  const { act, busy, errorAlert } = useAction(noteRefusal);
  const read = useServerFn(proposeInventory);
  const [run, setRun] = useState<{ remaining: number } | null>(null);
  const [correcting, setCorrecting] = useState(false);
  // Each run reads the passages with a number that no run examined yet, in one batch.
  const propose = () =>
    void act(() => read({ data: { documentId: note.document_id, from: 0 } })).then((outcome) => {
      if (outcome.ok) setRun({ remaining: outcome.remaining });
    });

  if (!first) {
    // Nothing read yet, or passages with a number left to read: the model reads them in batches.
    const started = note.items.length > 0;
    const left = run ? run.remaining : unexamined;
    return (
      <div className={card} data-testid="simple-read-note" data-tour="readNote">
        <h2 className="text-xl font-semibold">
          {started
            ? t.plural("simple.decision.verify.moreToRead", left)
            : t("simple.decision.verify.noInventory")}
        </h2>
        <p className="text-[0.9375rem] text-muted-foreground">
          {t("simple.decision.verify.readDetail")}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button size="lg" disabled={busy} onClick={propose}>
            {started || (run && run.remaining > 0)
              ? t.plural("simple.decision.verify.readMore", left)
              : t("simple.decision.verify.read")}
          </Button>
          {started && (
            <Button size="lg" variant="ghost" disabled={busy} onClick={onSkip}>
              {t("simple.decision.verify.readLater")}
            </Button>
          )}
        </div>
        {run && run.remaining === 0 && note.items.length === 0 && (
          <p className="text-[0.9375rem]" role="status">
            {t("simple.decision.verify.nothingRead")}
          </p>
        )}
        {errorAlert}
        <FullLink projectId={projectId} entryId="" notes />
      </div>
    );
  }

  const decided = note.items.filter((i) => i.state !== "proposed").length;
  // A "1,200" or a "1.200": the person says which value the note means (AR112).
  const readings = first.anchor?.ambiguous
    ? [first.value, otherReading(first.value)].filter((v): v is string => v !== null)
    : [];
  const plain = new Intl.NumberFormat(locale, { useGrouping: false, maximumFractionDigits: 12 });
  const decide = (
    status: "validated" | "rejected",
    extra: { value?: string; unit?: string } = {},
  ) =>
    void act(() => decideNoteItem({ data: { rowId: first.row_id, status, ...extra } })).then(
      (outcome) => outcome.ok && setCorrecting(false),
    );

  return (
    <section className={card} data-testid="simple-value" aria-label={first.quantity}>
      <p className="text-[0.9375rem] text-muted-foreground">
        {t("simple.decision.verify.position", {
          position: decided + 1,
          total: note.items.length,
        })}
        {first.anchor?.page && ` · ${t("notes.page", { page: first.anchor.page })}`}
        {first.anchor?.sheet &&
          first.anchor.cell &&
          ` · ${t("notes.cell", { sheet: first.anchor.sheet, cell: first.anchor.cell })}`}
      </p>
      {first.origin !== "manual" && (
        <span className="w-fit rounded-full border border-dashed border-amber-500 px-2.5 py-0.5 text-sm text-amber-800 dark:text-amber-300">
          {t("simple.decision.verify.readByModel")} · {t("notes.indicative")}
        </span>
      )}
      <div className="flex flex-col gap-1">
        <h2 className="text-lg font-semibold">{first.quantity}</h2>
        <p className="text-3xl font-bold tracking-tight" data-testid="simple-value-read">
          {first.value} {first.unit}
        </p>
      </div>
      {external && (
        <blockquote className="border-l-2 pl-3 text-[0.9375rem] text-muted-foreground">
          {first.passage}
        </blockquote>
      )}
      <p className="text-[0.9375rem] font-medium">{t("simple.decision.verify.question")}</p>
      {readings.length > 0 && (
        <p role="alert" className="text-[0.9375rem] text-amber-700 dark:text-amber-400">
          {t("notes.ambiguous")}
        </p>
      )}
      <div className="flex flex-col gap-2">
        {readings.length > 0 ? (
          readings.map((value) => (
            <Button
              key={value}
              size="lg"
              disabled={busy}
              data-tour="valueYes"
              onClick={() => decide("validated", { value })}
            >
              {t("notes.readAs", { value: plain.format(Number(value)), unit: first.unit ?? "" })}
            </Button>
          ))
        ) : (
          <Button
            size="lg"
            disabled={busy}
            onClick={() => decide("validated")}
            data-tour="valueYes"
          >
            {t("simple.decision.verify.yes")}
          </Button>
        )}
        <Button
          size="lg"
          variant="outline"
          disabled={busy}
          aria-expanded={correcting}
          onClick={() => setCorrecting((c) => !c)}
          data-tour="valueCorrect"
        >
          {t("simple.decision.verify.correct")}
        </Button>
        {correcting && (
          <form
            className="flex flex-wrap items-end gap-2"
            data-tour="valueCorrect"
            onSubmit={(event) => {
              event.preventDefault();
              const form = new FormData(event.currentTarget);
              decide("validated", {
                value: String(form.get("value") ?? ""),
                unit: String(form.get("unit") ?? ""),
              });
            }}
          >
            <div className="flex flex-col gap-1">
              <Label htmlFor="simple-value">{t("notes.value")}</Label>
              <Input
                id="simple-value"
                name="value"
                defaultValue={first.value}
                required
                className="w-36"
              />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="simple-unit">{t("notes.unit")}</Label>
              <Input
                id="simple-unit"
                name="unit"
                defaultValue={first.unit ?? ""}
                className="w-28"
              />
            </div>
            <Button type="submit" disabled={busy}>
              {t("simple.decision.verify.saveCorrection")}
            </Button>
          </form>
        )}
        <Button
          size="lg"
          variant="ghost"
          disabled={busy}
          onClick={() => decide("rejected")}
          data-tour="valueReject"
        >
          {t("simple.decision.verify.notInNote")}
        </Button>
      </div>
      {errorAlert}
      <p className="text-sm text-muted-foreground">{t("simple.decision.verify.noUnconfirmed")}</p>
      {first.proposalId && (
        <div data-tour="feedback">
          <FeedbackButton kind="note_item" subjectId={first.proposalId} />
        </div>
      )}
      <FullLink projectId={projectId} entryId="" notes />
    </section>
  );
}

function Checklist({ entry, onSkip }: { entry: Entry; onSkip: () => void }) {
  const t = useT();
  const mark = useServerFn(markChecklistItemFn);
  const { run, error, busy } = useAction();
  const toMark = entry.checklist.filter((c) => c.mark === null);
  const [first] = toMark;
  if (!first) return null;
  const position = entry.checklist.length - toMark.length + 1;
  const act = (m: "handled" | "not_applicable") =>
    run(() => mark({ data: { entryId: entry.row.entryId, itemId: first.itemId, mark: m } }));
  return (
    <div className={card} data-testid="simple-checklist" data-tour="checklist">
      <p className="text-[0.9375rem] text-muted-foreground">
        {t("simple.decision.verify.checklistPosition", {
          position,
          total: entry.checklist.length,
        })}
      </p>
      <h2 className="text-xl font-semibold">{first.text}</h2>
      <div className="flex flex-col gap-2">
        <Button size="lg" disabled={busy} onClick={() => void act("handled")}>
          {t("simple.decision.verify.handled")}
        </Button>
        <Button
          size="lg"
          variant="outline"
          disabled={busy}
          onClick={() => void act("not_applicable")}
        >
          {t("simple.decision.verify.notApplicable")}
        </Button>
        <Button size="lg" variant="ghost" disabled={busy} onClick={onSkip}>
          {t("simple.decision.verify.checklistLater")}
        </Button>
      </div>
      <Refusal error={error} />
    </div>
  );
}

function VerifyDecision({
  projectId,
  entry,
  note,
  onActed,
}: {
  projectId: string;
  entry: Entry;
  note: Note | null;
  onActed: (kind: Acted) => void;
}) {
  const t = useT();
  const record = useServerFn(recordIndexEvent);
  const { run, error, busy } = useAction();
  const [reason, setReason] = useState("");
  const { row } = entry;
  const withCheck = note?.items.filter((i) => i.check_id && i.rule) ?? [];
  // Values confirmed or carried whose check is still to set up, run or run again: the producer's
  // work on the complete notes screen, never hidden behind a count of nothing.
  const waiting =
    note?.items.filter((i) => i.state !== "proposed" && isPending(i.state)).length ?? 0;
  const verify = () =>
    void run(
      () =>
        record({
          data: { entryId: row.entryId, kind: "verified", ...(reason.trim() && { reason }) },
        }),
      () => onActed("verified"),
    );
  return (
    <>
      {note && (
        <div className={card} data-testid="simple-results" data-tour="results">
          <h2 className="text-xl font-semibold">{t("simple.decision.verify.results")}</h2>
          <p className="text-[0.9375rem]">
            {t("notes.counts", {
              checked: note.checked,
              reviewed: note.reviewed,
              notApplicable: note.not_applicable,
              pending: note.pending,
              rejected: note.rejected,
            })}
          </p>
          {withCheck.length === 0 ? (
            <p className="text-[0.9375rem] text-muted-foreground">
              {t("simple.decision.verify.noChecks")}
            </p>
          ) : (
            <ul className="flex flex-col gap-3">
              {withCheck.map((i) => (
                <li key={i.row_id} className="flex flex-col gap-0.5 text-[0.9375rem]">
                  <span className="font-medium">{i.quantity}</span>
                  <span>
                    {i.value} {i.unit}
                  </span>
                  <span className="text-muted-foreground">
                    {t("notes.checkLabel", {
                      rule: t(`checks.rules.${i.rule as RuleId}`),
                      object: i.object_label ?? "",
                    })}
                  </span>
                  <span>
                    {i.result_state
                      ? t(`checks.states.${i.result_state as "satisfied"}`)
                      : t("checks.noResult")}
                    {i.assurance && ` · ${t(`checks.assurance.${i.assurance}`)}`}
                  </span>
                  {i.indicative && (
                    <span className="text-sm text-muted-foreground">{t("notes.indicative")}</span>
                  )}
                </li>
              ))}
            </ul>
          )}
          {waiting > 0 && (
            <p className="flex items-start gap-2 text-[0.9375rem]" data-testid="simple-waiting">
              <CircleAlert className="mt-0.5 size-4 shrink-0 text-amber-600" aria-hidden />
              {t.plural("simple.decision.verify.waiting", waiting)}
            </p>
          )}
          {note.passages.withNumber > 0 && note.passages.examined < note.passages.withNumber && (
            <p className="text-[0.9375rem]" data-testid="simple-coverage">
              {t("notes.coverageLeft", {
                examined: note.passages.examined,
                total: note.passages.withNumber,
              })}
            </p>
          )}
          <FireSafetyStatement />
          {/* Lines carried over from the previous index, added values and checks stay there. */}
          <FullLink projectId={projectId} entryId="" notes />
        </div>
      )}
      <div className={card} data-tour="verify">
        {error === "noteNotExamined" && (
          <div className="flex flex-col gap-1">
            <Label htmlFor="simple-verify-reason">{t("register.actions.verifyReason")}</Label>
            <Textarea
              id="simple-verify-reason"
              rows={2}
              maxLength={2000}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </div>
        )}
        <Button size="lg" disabled={busy} onClick={verify}>
          {t("simple.decision.verify.verify")}
        </Button>
        <Refusal error={error} />
      </div>
    </>
  );
}

/** Our return at verification or approval: a cause, a reason, remarks (R12b), as the register. */
function GiveBack({
  entry,
  kind,
  office,
  onActed,
}: {
  entry: Entry;
  kind: "verification_returned" | "approval_returned";
  /** The external office the index goes back to, if any; else it goes back to drafting. */
  office: string | null;
  onActed: (kind: Acted) => void;
}) {
  const t = useT();
  const send = useServerFn(returnIndex);
  const { run, error, busy } = useAction();
  const [open, setOpen] = useState(false);
  const [cause, setCause] = useState("");
  const [reason, setReason] = useState("");
  const [remarks, setRemarks] = useState("");
  const label = office
    ? t("simple.decision.returnTo", { who: office })
    : t("simple.decision.returnIt");
  return (
    <div className="flex flex-col gap-3" data-tour="giveBack">
      <Button
        variant="outline"
        size="lg"
        aria-expanded={open}
        disabled={busy}
        onClick={() => setOpen((o) => !o)}
      >
        {label}
      </Button>
      {open && (
        <form
          className="flex flex-col gap-3"
          data-testid="simple-return"
          onSubmit={(e) => {
            e.preventDefault();
            const lines = remarks
              .split("\n")
              .map((l) => l.trim())
              .filter(Boolean);
            void run(
              () =>
                send({
                  data: {
                    entryId: entry.row.entryId,
                    kind,
                    cause: cause as (typeof CAUSES.index_returned)[number],
                    reason,
                    remarks: lines,
                  },
                }),
              () => onActed("returned"),
            );
          }}
        >
          <div className="flex flex-col gap-1">
            <Label htmlFor="simple-return-cause">{t("refusals.columns.cause")}</Label>
            <select
              id="simple-return-cause"
              className={cn(selectClass, "w-full max-w-full")}
              required
              value={cause}
              onChange={(e) => setCause(e.target.value)}
            >
              <option value="" />
              {CAUSES.index_returned.map((c) => (
                <option key={c} value={c}>
                  {t(`refusals.causes.${c}`)}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="simple-return-reason">{t("register.actions.reason")}</Label>
            <Input
              id="simple-return-reason"
              required
              value={reason}
              aria-describedby="simple-return-reason-reader"
              onChange={(e) => setReason(e.target.value)}
            />
            <span id="simple-return-reason-reader" className="text-sm text-muted-foreground">
              {t("register.actions.reasonReader")}
            </span>
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="simple-return-remarks">{t("simple.decision.remarks")}</Label>
            <Textarea
              id="simple-return-remarks"
              rows={3}
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
            />
          </div>
          <Button type="submit" disabled={busy}>
            {t("register.actions.returnIt")}
          </Button>
          <Refusal error={error} />
        </form>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Approving

function Approve({
  projectId,
  entry,
  roles,
  people,
  documentSource,
  office,
  next,
  onActed,
}: {
  projectId: string;
  entry: Entry;
  roles: ProjectRole[];
  people: People | null;
  documentSource: Source | null;
  office: string | null;
  next: RegisterRow | undefined;
  onActed: (kind: Acted) => void;
}) {
  const t = useT();
  const locale = useLocale();
  const record = useServerFn(recordIndexEvent);
  const { run, error, busy } = useAction();
  const { row, events, noteChecks } = entry;
  const emailOf = new Map((people?.people ?? []).map((p) => [p.userId, p.email]));
  const date = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" });
  const ofIndex = events.filter((e) => e.index_label === row.index);
  const drafted = [...ofIndex].reverse().find((e) => e.kind === "drafted");
  const verified = [...ofIndex].reverse().find((e) => e.kind === "verified");
  // The four-eyes rule (register_approver_not_checker): whoever verified any draft of the index
  // does not approve it. The database refuses it whatever this screen shows.
  const me = people?.me ?? null;
  const checkedByMe =
    me !== null && ofIndex.some((e) => e.kind === "verified" && e.author_id === me);
  const checkers = new Set(ofIndex.filter((e) => e.kind === "verified").map((e) => e.author_id));
  const others = (people?.people ?? []).filter(
    (p) => p.roles.includes("approver") && !checkers.has(p.userId),
  );
  const approver = has(roles, "approver");
  const checkerEmail = verified ? (emailOf.get(verified.author_id) ?? null) : null;
  const approve = async () => {
    await run(
      () => record({ data: { entryId: row.entryId, kind: "approved" } }),
      () => onActed("approved"),
    );
  };

  return (
    <Split source={documentSource}>
      <ol className={cn(card, "gap-3")} aria-label={t("simple.decision.steps")} data-tour="whoDid">
        <li className="flex flex-col">
          <span className="font-semibold">1. {t("simple.decision.approve.drafted")}</span>
          <span className="text-[0.9375rem] text-muted-foreground">
            {office ?? t("simple.decision.approve.us")}
            {drafted && ` · ${date.format(new Date(drafted.created_at))}`}
          </span>
        </li>
        <li className="flex flex-col">
          <span className="font-semibold">2. {t("simple.decision.approve.verified")}</span>
          <span className="text-[0.9375rem] text-muted-foreground" data-testid="simple-checker">
            {verified && verified.author_id === me
              ? t("simple.decision.approve.you")
              : (checkerEmail ?? t("simple.decision.approve.someone"))}
            {verified && ` · ${date.format(new Date(verified.created_at))}`}
          </span>
          {verified?.reason && (
            <span className="text-[0.9375rem]">
              {t("notes.reasoned", { reason: verified.reason })}
            </span>
          )}
        </li>
        <li className="flex flex-col">
          <span className="font-semibold">3. {t("simple.decision.approve.approval")}</span>
          <span className="text-[0.9375rem] text-muted-foreground">
            {t("simple.decision.approve.anotherPerson")}
          </span>
        </li>
      </ol>
      {row.kind === "calculation_note" && (
        <div
          className="flex flex-col gap-3"
          data-testid="simple-note-checks"
          data-tour="noteChecks"
        >
          <NoteChecks projectId={projectId} index={row.index} checks={noteChecks} />
          <FireSafetyStatement />
          <FullLink projectId={projectId} entryId="" notes />
        </div>
      )}
      <div className={card}>
        {!approver ? (
          <>
            <p className="text-[0.9375rem]">{t("simple.decision.approve.notYours")}</p>
            <FullLink projectId={projectId} entryId={row.entryId} />
          </>
        ) : checkedByMe ? (
          <div className="flex flex-col gap-2" data-testid="simple-four-eyes" data-tour="fourEyes">
            <h2 className="text-xl font-semibold">{t("simple.decision.approve.fourEyes")}</h2>
            <p className="text-[0.9375rem]">{t("simple.decision.approve.fourEyesDetail")}</p>
            {others.length > 0 ? (
              <ul className="list-disc pl-5 text-[0.9375rem]">
                {others.map((p) => (
                  <li key={p.userId}>{p.email}</li>
                ))}
              </ul>
            ) : (
              <p className="text-[0.9375rem] font-medium">{t("simple.decision.approve.noOther")}</p>
            )}
            <div>
              <NextLink projectId={projectId} next={next} />
            </div>
          </div>
        ) : (
          <>
            {noteChecks.blocking > 0 ? (
              // The database refuses the approval while a check shows a gap or is to run again
              // (AR114): the derogation or the new run is decided on the checks screen.
              <p
                className="flex items-start gap-2 text-[0.9375rem] font-medium text-destructive"
                data-testid="simple-blocked"
              >
                <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
                {t.plural("simple.decision.approve.blocking", noteChecks.blocking)}
              </p>
            ) : (
              <Button size="lg" disabled={busy} onClick={() => void approve()} data-tour="approve">
                {t("simple.decision.approve.approve")}
              </Button>
            )}
            <Refusal error={error} />
            <div className="border-t pt-4">
              <GiveBack entry={entry} kind="approval_returned" office={office} onActed={onActed} />
            </div>
          </>
        )}
      </div>
    </Split>
  );
}
