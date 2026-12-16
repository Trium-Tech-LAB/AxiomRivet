import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { FeedbackButton } from "@/components/feedback/FeedbackButton";
import { FireSafetyStatement } from "@/components/fire-safety/FireSafetyStatement";
import { NoteCarryPanel } from "@/components/notes/NoteCarryPanel";
import { DeliverablePassages } from "@/components/pairing/DeliverablePassages";
import { SourceButton } from "@/components/source/SourceViewer";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAction } from "@/components/use-action";
import { type MessageKey, useLocale, useT } from "@/i18n";
import {
  addNoteItem,
  bindNoteItemInput,
  createNoteCheck,
  decideNoteItem,
  getNotes,
  PENDING_STATES,
  proposeInventory,
  recordNoteOutcome,
} from "@/lib/calc-note/notes";
import { otherReading } from "@/lib/calc-note/numbers";
import { runCheckFn } from "@/lib/checks/checks";
import { inputLabel, RULES, type RuleId, ruleInputs } from "@/lib/checks/rules";
import { selectClass } from "@/lib/utils";

export const Route = createFileRoute("/_app/projects/$projectId_/notes")({
  loader: ({ params }) => getNotes({ data: { projectId: params.projectId } }),
  component: NotesPage,
});

type Data = Awaited<ReturnType<typeof getNotes>>;
type Note = Data["notes"][number];
type Item = Note["items"][number];
type Refusal =
  | "passage"
  | "pending"
  | "citation"
  | "state"
  | "stale"
  | "notValidated"
  | "forbidden"
  | "invalid"
  | "noProvider"
  | "callCap"
  | "ambiguous";

const refusalKey = (error: Refusal): MessageKey => `notes.errors.${error}`;

function NotesPage() {
  const t = useT();
  const data = Route.useLoaderData();
  return (
    <section className="flex max-w-5xl flex-col gap-6 px-5 pt-2 pb-10">
      <h1 className="text-[1.75rem] leading-tight font-bold tracking-tight">{t("notes.title")}</h1>
      <p className="max-w-3xl text-sm text-muted-foreground">{t("notes.intro")}</p>
      <div className="grid gap-3 text-sm md:grid-cols-2">
        <div className="rounded-md border p-3">
          <h2 className="font-medium">{t("notes.proves")}</h2>
          <p className="text-muted-foreground">{t("notes.provesText")}</p>
        </div>
        <div className="rounded-md border p-3">
          <h2 className="font-medium">{t("notes.notProves")}</h2>
          <p className="text-muted-foreground">{t("notes.notProvesText")}</p>
        </div>
      </div>
      <FireSafetyStatement />
      <p className="text-sm text-muted-foreground">{t("notes.noVerdict")}</p>
      {data.notes.length === 0 && <p className="text-sm">{t("notes.none")}</p>}
      {data.notes.map((note) => (
        <NoteCard key={note.document_id} note={note} data={data} />
      ))}
    </section>
  );
}

function NoteCard({ note, data }: { note: Note; data: Data }) {
  const t = useT();
  const { act, busy, errorAlert } = useAction(refusalKey);
  const [run, setRun] = useState<{
    proposed: number;
    examined: number;
    refused: number;
    remaining: number;
    next: number;
  } | null>(null);
  const propose = (from: number) =>
    void act(() => proposeInventory({ data: { documentId: note.document_id, from } })).then(
      (outcome) => {
        if (outcome.ok)
          setRun({
            proposed: outcome.proposed,
            examined: outcome.examined,
            refused: outcome.refused.length,
            remaining: outcome.remaining,
            next: outcome.next,
          });
      },
    );
  return (
    <section
      id={`item-${note.document_id}`}
      aria-label={`${note.code} ${note.index_label}`}
      data-testid="note"
      className="flex flex-col gap-3 rounded-lg border p-4"
    >
      <header className="flex flex-col gap-1">
        <h2 className="text-lg font-semibold">
          {note.code} {note.index_label} &middot; {note.title}
        </h2>
        <p className="text-sm text-muted-foreground">
          {note.file_name} &middot;{" "}
          {note.producer ? t("notes.producer", { name: note.producer }) : t("notes.ours")}
        </p>
        <p data-testid="note-counts" className="text-sm">
          {t("notes.counts", {
            checked: note.checked,
            reviewed: note.reviewed,
            notApplicable: note.not_applicable,
            pending: note.pending,
            rejected: note.rejected,
          })}
        </p>
        {note.items.length === 0 ? (
          <p className="text-sm text-amber-700 dark:text-amber-400">{t("notes.noInventory")}</p>
        ) : (
          note.pending > 0 && (
            <p className="text-sm text-amber-700 dark:text-amber-400">{t("notes.pendingBlock")}</p>
          )
        )}
        {note.passages.withNumber > 0 && (
          <p
            data-testid="note-coverage"
            className={
              note.passages.examined < note.passages.withNumber
                ? "text-sm text-amber-700 dark:text-amber-400"
                : "text-sm text-muted-foreground"
            }
          >
            {t(
              note.passages.examined < note.passages.withNumber
                ? "notes.coverageLeft"
                : "notes.coverageDone",
              { examined: note.passages.examined, total: note.passages.withNumber },
            )}
          </p>
        )}
        {note.passages.withoutItem > 0 && (
          <p className="text-sm text-muted-foreground" data-testid="note-coverage-without-item">
            {t.plural("notes.coverageWithoutItem", note.passages.withoutItem)}
          </p>
        )}
      </header>
      {data.canDecide && (
        <div className="flex flex-wrap items-center gap-3">
          <Button disabled={busy} onClick={() => propose(0)}>
            {busy ? t("notes.proposing") : t("notes.propose")}
          </Button>
          {run && (
            <>
              <span data-testid="inventory-run" className="text-sm text-muted-foreground">
                {t("notes.proposed", run)}
              </span>
              {run.remaining > 0 && (
                <Button variant="outline" disabled={busy} onClick={() => propose(0)}>
                  {t("notes.more")}
                </Button>
              )}
            </>
          )}
        </div>
      )}
      {errorAlert}
      {data.canDecide && <AddItemForm documentId={note.document_id} />}
      {data.canDecide && earlierIndex(note, data) && (
        <NoteCarryPanel
          documentId={note.document_id}
          earlierIndex={earlierIndex(note, data)}
          lines={note.items.filter((i) => i.status !== "rejected")}
          canCheck={data.canCheck}
        />
      )}
      {!data.external && <DeliverablePassages documentId={note.document_id} />}
      <ul className="flex flex-col gap-3">
        {note.items.map((item) => (
          <ItemCard key={item.item_id} item={item} data={data} checks={noteChecks(note)} />
        ))}
      </ul>
    </section>
  );
}

/**
 * R96: the index of the note of the same register entry imported just before this one, at another
 * index, as a hint for the carry-over button; the server decides which note is the previous one.
 */
function earlierIndex(note: Note, data: Data): string | null {
  const earlier = data.notes.filter(
    (n) =>
      n.entry_id === note.entry_id &&
      n.index_label !== note.index_label &&
      n.imported_at < note.imported_at,
  );
  return earlier.at(-1)?.index_label ?? null;
}

/** The checks items of this note opened, once each: the checks another item may fill (R19a). */
function noteChecks(note: Note): NoteCheck[] {
  const seen = new Map<string, NoteCheck>();
  for (const i of note.items)
    if (i.check_id && i.rule && !seen.has(i.check_id))
      seen.set(i.check_id, {
        id: i.check_id,
        rule: i.rule as RuleId,
        object: i.object_label ?? "",
      });
  return [...seen.values()];
}

type NoteCheck = { id: string; rule: RuleId; object: string };

function ItemCard({ item, data, checks }: { item: Item; data: Data; checks: NoteCheck[] }) {
  const t = useT();
  const { act, busy, errorAlert } = useAction(refusalKey);
  const pending = (PENDING_STATES as readonly string[]).includes(item.state);
  const anchor = item.anchor;
  return (
    <li
      data-testid={`item-${item.state}`}
      aria-label={item.quantity}
      className="flex flex-col gap-2 rounded-md border p-3 text-sm"
    >
      <div className="flex flex-wrap items-baseline gap-2">
        <span className="font-medium">{item.quantity}</span>
        <span>
          {item.value} {item.unit}
        </span>
        <Badge variant={pending ? "outline" : item.state === "rejected" ? "secondary" : "default"}>
          {t(`notes.states.${item.state as "proposed"}`)}
        </Badge>
        {item.origin === "llm" && !item.carried_from_index && (
          <span className="text-xs text-muted-foreground">
            {t("notes.fromModel")} &middot; {t("notes.indicative")}
          </span>
        )}
        {item.carried_from_index && (
          <span data-testid="item-carried" className="text-xs text-muted-foreground">
            {t("notes.carriedFrom", { index: item.carried_from_index })} &middot;{" "}
            {t("notes.indicative")}
          </span>
        )}
        {item.decidedBy && (
          <span className="text-xs text-muted-foreground">
            {t("notes.decidedBy", { who: item.decidedBy })}
          </span>
        )}
      </div>
      <div className="flex items-start gap-2">
        <blockquote className="border-l-2 pl-3 text-muted-foreground">{item.passage}</blockquote>
        {!data.external && (
          <SourceButton source={{ fragmentId: item.fragment_id, passage: item.passage }} />
        )}
      </div>
      {anchor && (
        <p className="text-xs text-muted-foreground">
          {anchor.sheet &&
            anchor.cell &&
            t("notes.cell", { sheet: anchor.sheet, cell: anchor.cell })}
          {anchor.hidden && ` (${t("notes.hidden")})`}
          {anchor.formula && ` · ${t("notes.formula", { formula: anchor.formula })}`}
          {anchor.page && t("notes.page", { page: anchor.page })}
          {anchor.rounded && ` ${t("notes.rounded")}`}
        </p>
      )}
      {item.inputs.length > 0 && (
        <p className="text-xs text-muted-foreground">
          {t("notes.inputs", { inputs: item.inputs.join(", ") })}
        </p>
      )}
      {item.reason && (
        <p>
          {item.outcome === "reviewed" && item.decidedBy
            ? t("notes.reviewed", { who: item.decidedBy, reason: item.reason })
            : t("notes.reasoned", { reason: item.reason })}
        </p>
      )}
      {item.check_id && item.rule && (
        <p data-testid="item-check">
          {t("notes.checkLabel", {
            rule: t(`checks.rules.${item.rule as RuleId}`),
            object: item.object_label ?? "",
          })}
          {": "}
          {item.result_state
            ? t(`checks.states.${item.result_state as "satisfied"}`)
            : t("checks.noResult")}
          {item.assurance && ` · ${t(`checks.assurance.${item.assurance}`)}`}
          {item.indicative && ` · ${t("notes.indicative")}`}
          {item.input_name && ` · ${t("notes.fills", { input: inputLabel(t, item.input_name) })}`}
        </p>
      )}
      {item.carried_from_index && !data.external && (
        <FeedbackButton kind="note_item" subjectId={item.row_id} />
      )}
      {/* A model's proposal a person carried a line of the previous index onto: one feedback,
          on the carry-over. */}
      {item.origin === "llm" && !item.carried_from_index && !data.external && item.proposalId && (
        <FeedbackButton kind="note_item" subjectId={item.proposalId} />
      )}
      {data.canDecide && (
        <ItemActions item={item} data={data} checks={checks} act={act} busy={busy} />
      )}
      {errorAlert}
    </li>
  );
}

function ItemActions({
  item,
  data,
  checks,
  act,
  busy,
}: {
  item: Item;
  data: Data;
  checks: NoteCheck[];
  act: ReturnType<typeof useAction>["act"];
  busy: boolean;
}) {
  const t = useT();
  const locale = useLocale();
  const [rule, setRule] = useState<RuleId>("threshold");
  const id = item.item_id;
  const reasonForm = (kind: "reviewed" | "not_applicable", label: string) => (
    <form
      className="flex flex-wrap items-end gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        const reason = String(new FormData(event.currentTarget).get("reason") ?? "");
        void act(() => recordNoteOutcome({ data: { itemId: id, kind, reason } }));
      }}
    >
      <div className="flex flex-col gap-1">
        <Label htmlFor={`${kind}-${id}`}>{t("notes.reason")}</Label>
        <Input id={`${kind}-${id}`} name="reason" required className="w-72" />
      </div>
      <Button type="submit" size="sm" variant="outline" disabled={busy}>
        {label}
      </Button>
    </form>
  );
  // A "1,200" or a "1.200": the person chooses which of the two values the note means, and the
  // value goes with the decision (the database refuses a plain validation, AR112).
  const readings = item.anchor?.ambiguous
    ? [item.value, otherReading(item.value)].filter((v): v is string => v !== null)
    : [];
  // Each reading written so that it reads one way in the interface's language: no digit group,
  // no trailing zero ("1.25" or "1,25", and "1250").
  const plain = new Intl.NumberFormat(locale, { useGrouping: false, maximumFractionDigits: 12 });
  if (item.state === "proposed")
    return (
      <div className="flex flex-col gap-2">
        {readings.length > 0 && (
          <p
            data-testid="item-ambiguous"
            role="alert"
            className="text-amber-700 dark:text-amber-400"
          >
            {t("notes.ambiguous")}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          {readings.map((value) => (
            <Button
              key={value}
              size="sm"
              disabled={busy}
              onClick={() =>
                void act(() =>
                  decideNoteItem({
                    data: { rowId: item.row_id, status: "validated", value },
                  }),
                )
              }
            >
              {t("notes.readAs", { value: plain.format(Number(value)), unit: item.unit ?? "" })}
            </Button>
          ))}
          {readings.length === 0 && (
            <Button
              size="sm"
              disabled={busy}
              onClick={() =>
                void act(() =>
                  decideNoteItem({ data: { rowId: item.row_id, status: "validated" } }),
                )
              }
            >
              {t("notes.validate")}
            </Button>
          )}
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() =>
              void act(() => decideNoteItem({ data: { rowId: item.row_id, status: "rejected" } }))
            }
          >
            {t("notes.reject")}
          </Button>
        </div>
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            void act(() =>
              decideNoteItem({
                data: {
                  rowId: item.row_id,
                  status: "validated",
                  value: String(form.get("value") ?? ""),
                  unit: String(form.get("unit") ?? ""),
                },
              }),
            );
          }}
        >
          <div className="flex flex-col gap-1">
            <Label htmlFor={`value-${id}`}>{t("notes.value")}</Label>
            <Input
              id={`value-${id}`}
              name="value"
              defaultValue={item.value}
              required
              className="w-32"
            />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor={`unit-${id}`}>{t("notes.unit")}</Label>
            <Input id={`unit-${id}`} name="unit" defaultValue={item.unit ?? ""} className="w-24" />
          </div>
          <Button type="submit" size="sm" variant="outline" disabled={busy}>
            {t("notes.correct")}
          </Button>
        </form>
      </div>
    );
  if (item.state === "validated") {
    const spec = ruleInputs(rule);
    return (
      <div className="flex flex-col gap-2">
        {/* Why no rule can be run here, rather than a missing form (audit of 1.2). */}
        {!data.canCheck ? (
          <p className="text-xs text-muted-foreground" data-testid="check-needs-role">
            {t("notes.checkNeedsProducer")}
          </p>
        ) : data.requirements.length === 0 ? (
          <p className="text-xs text-muted-foreground" data-testid="check-needs-requirement">
            {t("notes.checkNeedsRequirement")}
          </p>
        ) : null}
        {data.canCheck && data.requirements.length > 0 && (
          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              const form = new FormData(event.currentTarget);
              const inputName = String(form.get("input") ?? "");
              void act(() =>
                createNoteCheck({
                  data: {
                    itemId: id,
                    requirementId: String(form.get("requirement")),
                    rule,
                    objectLabel: String(form.get("object")),
                    ...(inputName && { inputName }),
                  },
                }),
              );
            }}
          >
            <div className="flex flex-col gap-1">
              <Label htmlFor={`req-${id}`}>{t("notes.requirement")}</Label>
              <select id={`req-${id}`} name="requirement" className={`${selectClass} w-64`}>
                {data.requirements.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.text}
                    {r.threshold && ` (${r.comparator} ${r.threshold} ${r.unit})`}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor={`rule-${id}`}>{t("notes.rule")}</Label>
              <select
                id={`rule-${id}`}
                name="rule"
                value={rule}
                onChange={(event) => setRule(event.target.value as RuleId)}
                className={`${selectClass} max-w-xs`}
              >
                {RULES.map((r) => (
                  <option key={r} value={r}>
                    {t(`checks.rules.${r}`)}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor={`input-${id}`}>{t("notes.inputName")}</Label>
              <select id={`input-${id}`} name="input" className={selectClass}>
                {[...spec.required, ...spec.optional].map((name) => (
                  <option key={name} value={name}>
                    {inputLabel(t, name)}
                  </option>
                ))}
                <option value="">{t("notes.noInput")}</option>
              </select>
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor={`object-${id}`}>{t("notes.object")}</Label>
              <Input id={`object-${id}`} name="object" required className="w-40" />
            </div>
            <Button type="submit" size="sm" disabled={busy}>
              {t("notes.createCheck")}
            </Button>
          </form>
        )}
        {data.canCheck && checks.length > 0 && (
          <BindInputForm itemId={id} checks={checks} act={act} busy={busy} />
        )}
        <div className="flex flex-wrap items-end gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() =>
              void act(() => recordNoteOutcome({ data: { itemId: id, kind: "not_checked" } }))
            }
          >
            {t("notes.notChecked")}
          </Button>
        </div>
        {reasonForm("not_applicable", t("notes.notApplicable"))}
      </div>
    );
  }
  if (item.state === "not_checked")
    return (
      <div className="flex flex-col gap-2">
        {reasonForm("reviewed", t("notes.review"))}
        {reasonForm("not_applicable", t("notes.notApplicable"))}
      </div>
    );
  if (
    (item.state === "awaiting_run" ||
      item.state === "to_revalidate" ||
      item.state === "not_computed") &&
    item.check_id
  ) {
    const checkId = item.check_id;
    // A check that cannot settle the item gives way to a person's review.
    return (
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            disabled={busy}
            onClick={() =>
              void act(async () => {
                const outcome = await runCheckFn({ data: { checkId } });
                if (outcome.ok) return outcome;
                const known = ["notValidated", "stale", "forbidden"] as const;
                const error = known.find((k) => k === outcome.error) ?? "invalid";
                return { ok: false as const, error };
              })
            }
          >
            {t("checks.run")}
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() =>
              void act(() => recordNoteOutcome({ data: { itemId: id, kind: "not_checked" } }))
            }
          >
            {t("notes.notChecked")}
          </Button>
        </div>
        {reasonForm("not_applicable", t("notes.notApplicable"))}
      </div>
    );
  }
  return null;
}

/** A calculation the model missed, added by hand from a passage of the note. */
function AddItemForm({ documentId }: { documentId: string }) {
  const t = useT();
  const { act, busy, errorAlert } = useAction(refusalKey);
  const [open, setOpen] = useState(false);
  const [quantity, setQuantity] = useState("");
  const [value, setValue] = useState("");
  const [unit, setUnit] = useState("");
  const [passage, setPassage] = useState("");
  if (!open)
    return (
      <div>
        <Button type="button" variant="outline" disabled={busy} onClick={() => setOpen(true)}>
          {t("notes.add.open")}
        </Button>
      </div>
    );
  const id = `add-${documentId}`;
  const ready = quantity.trim() !== "" && value.trim() !== "" && passage.trim() !== "";
  return (
    <form
      aria-label={t("notes.add.heading")}
      data-testid="note-add-item"
      className="flex flex-col gap-2 rounded-md border p-3 text-sm"
      onSubmit={async (e) => {
        e.preventDefault();
        const outcome = await act(() =>
          addNoteItem({ data: { documentId, quantity, value, unit, passage } }),
        );
        if (outcome.ok) {
          setQuantity("");
          setValue("");
          setUnit("");
          setPassage("");
          setOpen(false);
        }
      }}
    >
      <h3 className="font-medium">{t("notes.add.heading")}</h3>
      <p className="text-muted-foreground">{t("notes.add.explain")}</p>
      <div className="flex flex-wrap gap-3">
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-quantity`}>{t("notes.add.quantity")}</Label>
          <Input
            id={`${id}-quantity`}
            value={quantity}
            onChange={(e) => setQuantity(e.target.value)}
          />
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-value`}>{t("notes.add.value")}</Label>
          <Input
            id={`${id}-value`}
            inputMode="decimal"
            value={value}
            onChange={(e) => setValue(e.target.value)}
          />
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-unit`}>{t("notes.add.unit")}</Label>
          <Input id={`${id}-unit`} value={unit} onChange={(e) => setUnit(e.target.value)} />
        </div>
      </div>
      <Label htmlFor={`${id}-passage`}>{t("notes.add.passage")}</Label>
      <textarea
        id={`${id}-passage`}
        className="min-h-20 rounded-md border bg-background px-3 py-2"
        value={passage}
        onChange={(e) => setPassage(e.target.value)}
      />
      <p className="text-xs text-muted-foreground">{t("notes.add.passageHelp")}</p>
      {errorAlert}
      <div className="flex gap-2">
        <Button type="submit" disabled={busy || !ready}>
          {t("notes.add.submit")}
        </Button>
        <Button type="button" variant="outline" disabled={busy} onClick={() => setOpen(false)}>
          {t("notes.add.cancel")}
        </Button>
      </div>
    </form>
  );
}

/**
 * R19a: the validated value fills one input of a check another item of this note opened. List
 * inputs are named `prefix.N` or `prefix.N.field`, so the name is typed, with the rule's inputs
 * offered; the database refuses a name the rule does not take or an input already entered.
 */
function BindInputForm({
  itemId,
  checks,
  act,
  busy,
}: {
  itemId: string;
  checks: NoteCheck[];
  act: ReturnType<typeof useAction>["act"];
  busy: boolean;
}) {
  const t = useT();
  const [checkId, setCheckId] = useState(checks[0]?.id ?? "");
  const check = checks.find((c) => c.id === checkId) ?? checks[0];
  const spec = check ? ruleInputs(check.rule) : { required: [], optional: [], lists: [] };
  const suggestions = [
    ...spec.required,
    ...spec.optional,
    ...spec.lists.map((l) =>
      l.fields.length > 0 ? `${l.prefix}.1.${l.fields[0]}` : `${l.prefix}.1`,
    ),
  ];
  return (
    <form
      className="flex flex-wrap items-end gap-2"
      data-testid="bind-input"
      aria-label={t("notes.bindTitle")}
      onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        void act(() =>
          bindNoteItemInput({
            data: {
              itemId,
              checkId: String(form.get("check")),
              inputName: String(form.get("input") ?? ""),
            },
          }),
        );
      }}
    >
      <p className="w-full text-xs text-muted-foreground">{t("notes.bindTitle")}</p>
      <div className="flex flex-col gap-1">
        <Label htmlFor={`bind-check-${itemId}`}>{t("notes.bindCheck")}</Label>
        <select
          id={`bind-check-${itemId}`}
          name="check"
          value={checkId}
          onChange={(event) => setCheckId(event.target.value)}
          className={`${selectClass} max-w-xs`}
        >
          {checks.map((c) => (
            <option key={c.id} value={c.id}>
              {t("notes.checkLabel", { rule: t(`checks.rules.${c.rule}`), object: c.object })}
            </option>
          ))}
        </select>
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor={`bind-input-${itemId}`}>{t("notes.bindInput")}</Label>
        <Input
          id={`bind-input-${itemId}`}
          name="input"
          required
          list={`bind-inputs-${itemId}`}
          className="w-48"
        />
        <datalist id={`bind-inputs-${itemId}`}>
          {suggestions.map((name) => (
            <option key={name} value={name}>
              {inputLabel(t, name)}
            </option>
          ))}
        </datalist>
      </div>
      <Button type="submit" size="sm" variant="outline" disabled={busy}>
        {t("notes.bind")}
      </Button>
    </form>
  );
}
