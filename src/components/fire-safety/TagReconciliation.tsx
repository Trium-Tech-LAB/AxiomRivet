import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { GapList } from "@/components/fire-safety/GapList";
import { SourceButton } from "@/components/source/SourceViewer";
import { useT } from "@/i18n";
import type { SMOKE_LISTS } from "@/lib/feedback/values";
import type { ZoneItem, ZoneReconciliation } from "@/lib/smoke/reconcile";

type ListId = (typeof SMOKE_LISTS)[number];

/**
 * The tags entered per zone against the schedules and the drawings (`reconcileZones`), as the
 * four fire safety inventories show them. A message one of their catalogs lacks fails `tsc` here.
 */
type Props<K extends string> = {
  /** The catalog namespace of the screen. */
  ns: "smoke" | "lighting" | "fireDetection" | "sprinklerInstallations";
  /** The last segment of the screen's route, also the prefix of its test ids. */
  slug: "smoke" | "lighting" | "fire-detection" | "sprinkler";
  projectId: string;
  tags: ZoneReconciliation<K>;
  kindLabel: (kind: K) => string;
  /** The report button on one item of a list, or on the list as a whole (`tag` null). */
  feedback: (
    anchorId: string,
    list: ListId,
    tag: string | null,
    zoneId: string | null,
  ) => ReactNode;
  /** Where an entered item comes from, and what tells it apart in a test id; its note by default. */
  source?: (item: ZoneItem<K>) => { cited: string; suffix: string };
};

/** The lines on the drawings inside the counts section, and the link that switches them on. */
export function DrawingsCounts<K extends string>({ ns, slug, projectId, tags }: Props<K>) {
  const t = useT();
  const d = tags.counts.drawings;
  return (
    <>
      {d.switchedOn && (
        <p>
          {t(`${ns}.counts.drawingsRead`, {
            read: d.read,
            drawings: d.drawings,
            occurrences: d.occurrences,
            unreadable: d.pagesUnreadable,
          })}
        </p>
      )}
      {!d.switchedOn ? (
        <p data-testid={`${slug}-drawings-off`}>{t(`${ns}.drawingsOff`)}</p>
      ) : d.on ? (
        <>
          <p>
            {t(`${ns}.counts.drawings`, {
              sought: d.sought,
              missing: d.missing,
              extra: d.extra,
              found: d.found,
            })}
          </p>
          <p data-testid={`${slug}-drawings-gate`}>{t(`${ns}.drawingsGate`)}</p>
        </>
      ) : (
        <p data-testid={`${slug}-drawings-none`}>{t(`${ns}.drawingsNone`)}</p>
      )}
      <Link
        to={`/projects/$projectId/${slug}`}
        params={{ projectId }}
        search={{ drawings: d.switchedOn ? undefined : "on" }}
        data-testid={`${slug}-drawings-switch`}
        className="underline"
      >
        {t(d.switchedOn ? `${ns}.drawingsBack` : `${ns}.drawingsOn`)}
      </Link>
    </>
  );
}

/** The lists of possible gaps on tags: not sought, schedules, then drawings once switched on. */
export function TagLists<K extends string>(props: Props<K>) {
  const { ns, slug, projectId, tags: r, kindLabel, feedback } = props;
  const t = useT();
  const empty = t(`${ns}.lists.empty`);
  const source =
    props.source ?? ((i: ZoneItem<K>) => ({ cited: `${i.note} « ${i.passage} »`, suffix: "" }));
  // Fire safety: a report is offered on each possible gap listed and on each list as a whole
  // (for what it missed), never on an item found, which is counted and not listed.
  const missing = (testId: string, title: string, list: ListId, items: ZoneItem<K>[]) => (
    <GapList
      testId={testId}
      title={title}
      count={items.length}
      empty={empty}
      feedback={feedback(projectId, list, null, null)}
    >
      {items.map((i) => {
        const { cited, suffix } = source(i);
        return (
          <li
            key={`${i.id}-${i.tag}`}
            data-testid={`item-${i.tag}${suffix}`}
            className="flex flex-col gap-1"
          >
            <span className="flex gap-2">
              <span>{t(`${ns}.item`, { zone: i.zone, kind: kindLabel(i.kind), tag: i.tag })}</span>
              <span className="text-muted-foreground">{cited}</span>
              <SourceButton source={{ fragmentId: i.fragmentId, passage: i.passage }} />
            </span>
            {feedback(i.documentId, list, i.tag, i.id)}
          </li>
        );
      })}
    </GapList>
  );
  return (
    <>
      {missing(`${slug}-not-sought`, t(`${ns}.lists.notSought`), "not_sought", r.notSought)}
      {missing(
        `${slug}-schedules-missing`,
        t(`${ns}.lists.schedulesMissing`),
        "schedules_missing",
        r.schedules.missing,
      )}
      <GapList
        testId={`${slug}-schedules-extra`}
        title={t(`${ns}.lists.schedulesExtra`)}
        count={r.schedules.extra.length}
        empty={empty}
        feedback={feedback(projectId, "schedules_extra", null, null)}
      >
        {r.schedules.extra.map((l) => (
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
            {feedback(l.documentId, "schedules_extra", l.tag, null)}
          </li>
        ))}
      </GapList>
      {r.counts.drawings.on && (
        <>
          {missing(
            `${slug}-drawings-missing`,
            t(`${ns}.lists.drawingsMissing`),
            "drawings_missing",
            r.drawings.missing,
          )}
          <GapList
            testId={`${slug}-drawings-extra`}
            title={t(`${ns}.lists.drawingsExtra`)}
            count={r.drawings.extra.length}
            empty={empty}
            feedback={feedback(projectId, "drawings_extra", null, null)}
          >
            {r.drawings.extra.map((o) => (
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
                {feedback(o.documentId, "drawings_extra", o.tag, null)}
              </li>
            ))}
          </GapList>
          <GapList
            testId={`${slug}-drawings-not-read`}
            title={t(`${ns}.lists.notRead`)}
            count={r.drawings.notRead.length}
            empty={empty}
          >
            {r.drawings.notRead.map((d) => (
              <li key={d.documentId}>{d.drawing}</li>
            ))}
          </GapList>
          <GapList
            testId={`${slug}-drawings-unreadable`}
            title={t(`${ns}.lists.unreadable`)}
            count={r.drawings.unreadable.length}
            empty={empty}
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
