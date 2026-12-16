import { createFileRoute } from "@tanstack/react-router";
import { FeedbackButton } from "@/components/feedback/FeedbackButton";
import { FireSafetyStatement } from "@/components/fire-safety/FireSafetyStatement";
import { GapList } from "@/components/fire-safety/GapList";
import { SourceButton } from "@/components/source/SourceViewer";
import { useT } from "@/i18n";
import type { LOAD_LISTS } from "@/lib/feedback/values";
import { getLoads } from "@/lib/loads/loads";
import type { PowerSource } from "@/lib/loads/reconcile";

// R100, part 1: the electrical loads reconciled between trades. Possible gaps only, each with its
// sources; what is found is counted, never listed; nothing here is a check result.

type LoadList = (typeof LOAD_LISTS)[number];

export const Route = createFileRoute("/_app/projects/$projectId_/loads")({
  loader: ({ params }) => getLoads({ data: { projectId: params.projectId } }),
  component: LoadsPage,
});

type Data = Awaited<ReturnType<typeof getLoads>>;

function LoadsPage() {
  const t = useT();
  const data = Route.useLoaderData();
  return (
    <section className="flex max-w-5xl flex-col gap-6 px-5 pt-2 pb-10">
      <h1 className="text-[1.75rem] leading-tight font-bold tracking-tight">{t("loads.title")}</h1>
      <FireSafetyStatement>
        <p className="text-muted-foreground">{t("loads.fireSafety")}</p>
      </FireSafetyStatement>
      <p className="max-w-3xl text-sm text-muted-foreground">{t("loads.intro")}</p>
      <p data-testid="loads-indicative" className="text-sm font-medium">
        {t("loads.indicative")}
      </p>
      {data.external ? (
        <p className="text-sm">{t("loads.external")}</p>
      ) : (
        <Reconciliation data={data} />
      )}
    </section>
  );
}

function Source({ source: s }: { source: PowerSource }) {
  const t = useT();
  return (
    <span className="flex flex-wrap items-center gap-2 text-muted-foreground">
      <span>
        {t("loads.source", {
          origin: t(`loads.origins.${s.origin}`),
          document: s.document,
          value: s.value,
          unit: s.unit,
        })}
      </span>
      <SourceButton source={{ fragmentId: s.fragmentId, passage: s.passage }} />
    </span>
  );
}

function Reconciliation({ data }: { data: Data }) {
  const t = useT();
  const { projectId } = Route.useParams();
  const r = data.reconciliation;
  if (!r) return null;
  const c = r.counts;
  const empty = t("loads.lists.empty");
  const feedback = (
    anchorId: string,
    list: LoadList,
    tag: string | null,
    zoneId: string | null,
  ) => (
    <FeedbackButton
      computed={{
        kind: "load_reconciliation_item",
        anchorId,
        locator: { list, tag, zone_id: zoneId },
      }}
    />
  );
  // A list as a whole is reported only when it was looked for: the balance side needs a balance.
  const whole = (list: LoadList) =>
    r.balanceRead || list === "not_sought" ? feedback(projectId, list, null, null) : undefined;
  const equipmentLabel = (e: { tag: string; designation: string; workPackageId: string }) =>
    [e.tag, e.designation, data.packages[e.workPackageId]].filter(Boolean).join(" · ");
  return (
    <>
      {!data.pattern && <p className="text-sm">{t("loads.noPattern")}</p>}
      {!r.balanceRead && (
        <p data-testid="loads-no-balance" className="text-sm">
          {t("loads.noBalance")}
        </p>
      )}
      <section
        aria-label={t("loads.counts.title")}
        data-testid="loads-counts"
        className="flex flex-col gap-1 text-sm"
      >
        <h2 className="text-lg font-semibold">{t("loads.counts.title")}</h2>
        <p>
          {t("loads.counts.stating", { count: c.stating })} ·{" "}
          {t("loads.counts.found", { count: c.found })} ·{" "}
          {t("loads.counts.sameValue", { count: c.sameValue })} ·{" "}
          {t("loads.counts.notCompared", { count: c.notCompared })}
        </p>
        <p>{t("loads.counts.balance", { items: c.balanceItems, tagged: c.balanceTagged })}</p>
        {c.notElectrical > 0 && (
          <p>{t("loads.counts.notElectrical", { count: c.notElectrical })}</p>
        )}
      </section>
      <GapList
        testId="loads-stated_not_in_balance"
        title={t("loads.lists.stated_not_in_balance")}
        count={r.stated_not_in_balance.length}
        empty={empty}
        feedback={whole("stated_not_in_balance")}
      >
        {r.stated_not_in_balance.map((e) => (
          <li key={e.id} data-testid={`load-${e.tag}`} className="flex flex-col gap-1">
            <span>{equipmentLabel(e)}</span>
            {e.stated.map((s) => (
              <Source key={s.id} source={s} />
            ))}
            {feedback(e.id, "stated_not_in_balance", e.tag, null)}
          </li>
        ))}
      </GapList>
      <GapList
        testId="loads-powers_differ"
        title={t("loads.lists.powers_differ")}
        count={r.powers_differ.length}
        empty={empty}
        feedback={whole("powers_differ")}
      >
        {r.powers_differ.map((p) => (
          <li
            key={`${p.equipment.id}-${p.stated.id}-${p.balance.id}`}
            data-testid={`load-${p.equipment.tag}-${p.balance.id}`}
            className="flex flex-col gap-1"
          >
            <span>{equipmentLabel(p.equipment)}</span>
            <Source source={p.stated} />
            <Source source={p.balance} />
            {feedback(p.equipment.id, "powers_differ", p.equipment.tag, p.balance.id)}
          </li>
        ))}
      </GapList>
      <GapList
        testId="loads-balance_not_on_list"
        title={t("loads.lists.balance_not_on_list")}
        count={r.balance_not_on_list.length}
        empty={empty}
        feedback={whole("balance_not_on_list")}
      >
        {r.balance_not_on_list.map((b) => (
          <li
            key={`${b.item.id}-${b.tag}`}
            data-testid={`load-${b.tag}`}
            className="flex flex-col gap-1"
          >
            <span>{b.tag}</span>
            <Source source={b.item} />
            {feedback(b.item.id, "balance_not_on_list", b.tag, null)}
          </li>
        ))}
      </GapList>
      <GapList
        testId="loads-not_sought"
        title={t("loads.lists.not_sought")}
        count={r.not_sought.length}
        empty={empty}
        feedback={whole("not_sought")}
      >
        {r.not_sought.map((e) => (
          <li key={e.id} data-testid={`load-${e.tag}`} className="flex flex-col gap-1">
            <span>{equipmentLabel(e)}</span>
            {feedback(e.id, "not_sought", e.tag, null)}
          </li>
        ))}
      </GapList>
    </>
  );
}
