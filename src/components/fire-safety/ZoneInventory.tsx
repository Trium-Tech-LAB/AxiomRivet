import { Link } from "@tanstack/react-router";
import { type ReactNode, useId, useState } from "react";
import { FeedbackButton } from "@/components/feedback/FeedbackButton";
import { FireSafetyStatement } from "@/components/fire-safety/FireSafetyStatement";
import { GapList } from "@/components/fire-safety/GapList";
import { SourceButton } from "@/components/source/SourceViewer";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAction } from "@/components/use-action";
import { type MessageKey, useT } from "@/i18n";
import type { SMOKE_LISTS } from "@/lib/feedback/values";
import type { ZoneItem, ZoneReconciliation } from "@/lib/smoke/reconcile";
import { selectClass } from "@/lib/utils";

/**
 * The screens that share this inventory: the catalog namespace, the route and the test ids. A
 * message one of the two catalogs lacks fails `tsc` here.
 */
type Ns = "smoke" | "lighting";
type ListId = (typeof SMOKE_LISTS)[number];
type Refusal = "citation" | "forbidden" | "invalid";
type Outcome = { ok: true } | { ok: false; error: Refusal };

/** A zone as entered: its tags under each field `F` (fans and devices, or units). */
type Entered<F extends string> = {
  id: string;
  documentId: string;
  note: string;
  zone: string;
  fragmentId: string;
  passage: string;
} & Record<F, string[]>;

type Overview<F extends string, K extends string> = {
  external: boolean;
  canEnter: boolean;
  pattern: unknown;
  notes: { id: string; label: string; fragments: { id: string; text: string }[] }[];
  zones: Entered<F>[];
  earlierZones: number;
  reconciliation: ZoneReconciliation<K> | null;
};

type Props<F extends string, K extends string> = {
  ns: Ns;
  projectId: string;
  data: Overview<F, K>;
  /** The fields of tags a zone has, in the order shown, each with its labels. */
  fields: readonly { name: F; label: string; formLabel: string; inputClass: string }[];
  zoneInputClass: string;
  kindLabel: (kind: K) => string;
  /** Records a zone with its citation, or withdraws it. */
  record: (
    entry: { documentId: string; zone: string } & (
      | ({ fragmentId: string; passage: string } & Record<F, string>)
      | { withdraw: true }
    ),
  ) => Promise<Outcome>;
  /** A statement shown above the fire safety one. */
  statement?: ReactNode;
};

/**
 * The zones a person entered from the calculation notes and their reconciliation with the
 * schedules and the drawings (R27 for smoke control, R54 for emergency lighting).
 */
export function ZoneInventory<F extends string, K extends string>(props: Props<F, K>) {
  const { ns, data } = props;
  const t = useT();
  return (
    <section className="mx-auto flex max-w-5xl flex-col gap-6 px-6 pt-2 pb-10">
      <h1 className="text-2xl font-semibold tracking-tight">{t(`${ns}.title`)}</h1>
      {props.statement}
      <FireSafetyStatement />
      <p className="max-w-3xl text-sm text-muted-foreground">{t(`${ns}.intro`)}</p>
      <p data-testid={`${ns}-indicative`} className="text-sm font-medium">
        {t(`${ns}.indicative`)}
      </p>
      {data.external ? (
        <p className="text-sm">{t(`${ns}.external`)}</p>
      ) : data.notes.length === 0 ? (
        <p className="text-sm">{t(`${ns}.noNote`)}</p>
      ) : (
        <>
          {data.earlierZones > 0 && (
            <p className="text-sm" role="note">
              {t(`${ns}.earlierZones`, { count: data.earlierZones })}
            </p>
          )}
          <Zones {...props} />
          {data.canEnter && <ZoneForm {...props} />}
          <Reconciliation {...props} />
        </>
      )}
    </section>
  );
}

const refusalKey =
  (ns: Ns) =>
  (error: Refusal): MessageKey =>
    `${ns}.errors.${error}`;

function Zones<F extends string, K extends string>({ ns, data, fields, record }: Props<F, K>) {
  const t = useT();
  const { act, busy, errorAlert } = useAction(refusalKey(ns));
  return (
    <section aria-label={t(`${ns}.zones.title`)} className="flex flex-col gap-2">
      <h2 className="text-lg font-semibold">{t(`${ns}.zones.title`)}</h2>
      {errorAlert}
      {data.zones.length === 0 && <p className="text-sm">{t(`${ns}.zones.none`)}</p>}
      <ul className="flex flex-col gap-2">
        {data.zones.map((z) => (
          <li
            key={z.id}
            aria-label={z.zone}
            data-testid={`zone-${z.zone}`}
            className="rounded-md border p-3 text-sm"
          >
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium">{z.zone}</span>
              <span className="text-muted-foreground">{z.note}</span>
              <SourceButton source={{ fragmentId: z.fragmentId, passage: z.passage }} />
              {data.canEnter && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() =>
                    act(() => record({ documentId: z.documentId, zone: z.zone, withdraw: true }))
                  }
                >
                  {t(`${ns}.zones.withdraw`, { zone: z.zone })}
                </Button>
              )}
            </div>
            <p className="text-muted-foreground">« {z.passage} »</p>
            {fields.map((field) => (
              <p key={field.name}>
                {field.label}: {z[field.name].join(", ")}
              </p>
            ))}
          </li>
        ))}
      </ul>
    </section>
  );
}

function ZoneForm<F extends string, K extends string>(props: Props<F, K>) {
  const { ns, data, fields, record } = props;
  const t = useT();
  const id = useId();
  const { act, busy, errorAlert } = useAction(refusalKey(ns));
  const [noteId, setNoteId] = useState(data.notes[0]?.id ?? "");
  const note = data.notes.find((n) => n.id === noteId);
  return (
    <form
      aria-label={t(`${ns}.form.title`)}
      className="flex flex-col gap-3 rounded-md border p-3"
      onSubmit={async (e) => {
        e.preventDefault();
        const form = e.currentTarget;
        const f = new FormData(form);
        const text = (name: string) => String(f.get(name) ?? "");
        const outcome = await act(() =>
          record({
            documentId: noteId,
            zone: text("zone"),
            ...(Object.fromEntries(fields.map(({ name }) => [name, text(name)])) as Record<
              F,
              string
            >),
            fragmentId: text("fragment"),
            passage: text("passage"),
          }),
        );
        if (outcome.ok) form.reset();
      }}
    >
      <h2 className="text-lg font-semibold">{t(`${ns}.form.title`)}</h2>
      <p className="text-sm text-muted-foreground">{t(`${ns}.form.intro`)}</p>
      {errorAlert}
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-note`}>{t(`${ns}.form.note`)}</Label>
          <select
            id={`${id}-note`}
            className={selectClass}
            value={noteId}
            onChange={(e) => setNoteId(e.target.value)}
          >
            {data.notes.map((n) => (
              <option key={n.id} value={n.id}>
                {n.label}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-zone`}>{t(`${ns}.form.zone`)}</Label>
          <Input
            id={`${id}-zone`}
            name="zone"
            required
            maxLength={100}
            className={props.zoneInputClass}
          />
        </div>
        {fields.map((field) => (
          <div key={field.name} className="flex flex-col gap-1">
            <Label htmlFor={`${id}-${field.name}`}>{field.formLabel}</Label>
            <Input id={`${id}-${field.name}`} name={field.name} className={field.inputClass} />
          </div>
        ))}
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-fragment`}>{t(`${ns}.form.fragment`)}</Label>
          <select id={`${id}-fragment`} name="fragment" className={`${selectClass} w-80`}>
            {(note?.fragments ?? []).map((f) => (
              <option key={f.id} value={f.id}>
                {f.text.slice(0, 80)}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-passage`}>{t(`${ns}.form.passage`)}</Label>
          <Input id={`${id}-passage`} name="passage" required className="w-80" />
        </div>
        <Button type="submit" disabled={busy || !note?.fragments.length}>
          {t(`${ns}.form.save`)}
        </Button>
      </div>
    </form>
  );
}

function Reconciliation<F extends string, K extends string>(props: Props<F, K>) {
  const { ns, projectId, data, kindLabel } = props;
  const t = useT();
  const r = data.reconciliation;
  if (!r) return null;
  const c = r.counts;
  const feedbackKind = `${ns}_reconciliation_item` as const;
  const item = (i: ZoneItem<K>) =>
    t(`${ns}.item`, { zone: i.zone, kind: kindLabel(i.kind), tag: i.tag });
  // Fire safety: a report is offered on each possible gap listed and on each list as a whole
  // (for what it missed), never on an item found, which is counted and not listed.
  const list = (testId: string, title: string, id: ListId, count: number, items: ReactNode) => (
    <GapList
      testId={testId}
      title={title}
      count={count}
      empty={t(`${ns}.lists.empty`)}
      feedback={
        <FeedbackButton
          computed={{
            kind: feedbackKind,
            anchorId: projectId,
            locator: { list: id, tag: null, zone_id: null },
          }}
        />
      }
    >
      {items}
    </GapList>
  );
  const missing = (testId: string, title: string, id: ListId, items: ZoneItem<K>[]) =>
    list(
      testId,
      title,
      id,
      items.length,
      items.map((i) => (
        <li key={`${i.id}-${i.tag}`} data-testid={`item-${i.tag}`} className="flex flex-col gap-1">
          <span className="flex gap-2">
            <span>{item(i)}</span>
            <span className="text-muted-foreground">
              {i.note} « {i.passage} »
            </span>
            <SourceButton source={{ fragmentId: i.fragmentId, passage: i.passage }} />
          </span>
          <FeedbackButton
            computed={{
              kind: feedbackKind,
              anchorId: i.documentId,
              locator: { list: id, tag: i.tag, zone_id: i.id },
            }}
          />
        </li>
      )),
    );
  return (
    <>
      {!data.pattern && <p className="text-sm">{t(`${ns}.noPattern`)}</p>}
      <section
        aria-label={t(`${ns}.counts.title`)}
        data-testid={`${ns}-counts`}
        className="flex flex-col gap-1 text-sm"
      >
        <h2 className="text-lg font-semibold">{t(`${ns}.counts.title`)}</h2>
        <p>{t(`${ns}.counts.items`, { zones: c.zones, items: c.items, notSought: c.notSought })}</p>
        <p>{t(`${ns}.counts.schedules`, c.schedules)}</p>
        {c.drawings.switchedOn && (
          <p>
            {t(`${ns}.counts.drawingsRead`, {
              read: c.drawings.read,
              drawings: c.drawings.drawings,
              occurrences: c.drawings.occurrences,
              unreadable: c.drawings.pagesUnreadable,
            })}
          </p>
        )}
        {!c.drawings.switchedOn ? (
          <p data-testid={`${ns}-drawings-off`}>{t(`${ns}.drawingsOff`)}</p>
        ) : c.drawings.on ? (
          <>
            <p>
              {t(`${ns}.counts.drawings`, {
                sought: c.drawings.sought,
                missing: c.drawings.missing,
                extra: c.drawings.extra,
                found: c.drawings.found,
              })}
            </p>
            <p data-testid={`${ns}-drawings-gate`}>{t(`${ns}.drawingsGate`)}</p>
          </>
        ) : (
          <p data-testid={`${ns}-drawings-none`}>{t(`${ns}.drawingsNone`)}</p>
        )}
        <Link
          to={`/projects/$projectId/${ns}`}
          params={{ projectId }}
          search={{ drawings: c.drawings.switchedOn ? undefined : "on" }}
          data-testid={`${ns}-drawings-switch`}
          className="underline"
        >
          {t(c.drawings.switchedOn ? `${ns}.drawingsBack` : `${ns}.drawingsOn`)}
        </Link>
      </section>
      {missing(`${ns}-not-sought`, t(`${ns}.lists.notSought`), "not_sought", r.notSought)}
      {missing(
        `${ns}-schedules-missing`,
        t(`${ns}.lists.schedulesMissing`),
        "schedules_missing",
        r.schedules.missing,
      )}
      {list(
        `${ns}-schedules-extra`,
        t(`${ns}.lists.schedulesExtra`),
        "schedules_extra",
        r.schedules.extra.length,
        r.schedules.extra.map((l) => (
          <li
            key={`${l.fragmentId}-${l.tag}`}
            data-testid={`item-${l.tag}`}
            className="flex flex-col gap-1"
          >
            <span className="flex gap-2">
              <span>
                {l.kinds.map(kindLabel).join(" / ")} {l.tag}
              </span>
              <span className="text-muted-foreground">
                {l.label}
                {l.page !== null && ` · ${t(`${ns}.page`, { page: l.page })}`}
              </span>
              <SourceButton source={{ fragmentId: l.fragmentId, passage: l.passage }} />
            </span>
            <FeedbackButton
              computed={{
                kind: feedbackKind,
                anchorId: l.documentId,
                locator: { list: "schedules_extra", tag: l.tag, zone_id: null },
              }}
            />
          </li>
        )),
      )}
      {c.drawings.on && (
        <>
          {missing(
            `${ns}-drawings-missing`,
            t(`${ns}.lists.drawingsMissing`),
            "drawings_missing",
            r.drawings.missing,
          )}
          {list(
            `${ns}-drawings-extra`,
            t(`${ns}.lists.drawingsExtra`),
            "drawings_extra",
            r.drawings.extra.length,
            r.drawings.extra.map((o) => (
              <li
                key={`${o.documentId}-${o.page}-${o.rect.join(",")}`}
                data-testid={`item-${o.tag}`}
                className="flex flex-col gap-1"
              >
                <span className="flex gap-2">
                  <span>
                    {o.kinds.map(kindLabel).join(" / ")} {o.tag}
                  </span>
                  <span className="text-muted-foreground">
                    {o.drawing} · {t(`${ns}.page`, { page: o.page })}
                  </span>
                  <SourceButton source={{ documentId: o.documentId, page: o.page, rect: o.rect }} />
                </span>
                <FeedbackButton
                  computed={{
                    kind: feedbackKind,
                    anchorId: o.documentId,
                    locator: { list: "drawings_extra", tag: o.tag, zone_id: null },
                  }}
                />
              </li>
            )),
          )}
          <GapList
            testId={`${ns}-drawings-not-read`}
            title={t(`${ns}.lists.notRead`)}
            count={r.drawings.notRead.length}
            empty={t(`${ns}.lists.empty`)}
          >
            {r.drawings.notRead.map((d) => (
              <li key={d.documentId}>{d.drawing}</li>
            ))}
          </GapList>
          <GapList
            testId={`${ns}-drawings-unreadable`}
            title={t(`${ns}.lists.unreadable`)}
            count={r.drawings.unreadable.length}
            empty={t(`${ns}.lists.empty`)}
          >
            {r.drawings.unreadable.map((p) => (
              <li key={`${p.documentId}-${p.page}`} className="flex gap-2">
                <span>
                  {p.drawing} · {t(`${ns}.page`, { page: p.page })}
                </span>
                {p.reason && (
                  <span className="text-muted-foreground">
                    {t(`tags.unreadable.reasons.${p.reason as "no_text"}`)}
                  </span>
                )}
                <SourceButton source={{ documentId: p.documentId, page: p.page }} />
              </li>
            ))}
          </GapList>
        </>
      )}
    </>
  );
}
