// R89: the handover sheet of the offer, per work package. Lists and their counts only: every
// figure is the length of the list it opens. No score, no percentage, no colour.
import { Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type ReactNode, useState } from "react";
import { saveFile } from "@/components/tender/TenderRegister";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { type MessageKey, modelName, useDateFormat, useT } from "@/i18n";
import { COMMON, PAIR_STATES, type SheetFinding } from "@/lib/tender/register";
import type { getTenderHandover } from "@/lib/tender/tender";
import { exportTenderHandoverFn } from "@/lib/tender/tender";

type Handover = NonNullable<Awaited<ReturnType<typeof getTenderHandover>>>;
type Group = Handover["groups"][number];

/** A figure and the list it counts: the count shown is the number of items listed. */
function Figure({ name, items }: { name: string; items: { key: string; node: ReactNode }[] }) {
  const t = useT();
  const label = t(`tender.handover.figures.${name}` as MessageKey);
  return (
    <details className="border-t px-3 py-2 first:border-t-0" data-figure={name}>
      <summary className="flex cursor-pointer items-baseline justify-between gap-4 text-sm">
        <span>{label}</span>
        <span className="tabular-nums" data-testid="tender-handover-count">
          {items.length}
        </span>
      </summary>
      {items.length === 0 ? (
        <p className="mt-2 text-sm text-muted-foreground">{t("tender.handover.none")}</p>
      ) : (
        <ul
          className="mt-2 flex flex-col gap-1 text-sm"
          aria-label={t("tender.handover.listOf", { figure: label })}
        >
          {items.map((item) => (
            <li key={item.key} className="wrap-anywhere" data-testid="tender-handover-item">
              {item.node}
            </li>
          ))}
        </ul>
      )}
    </details>
  );
}

function GroupSheet({ group }: { group: Group }) {
  const t = useT();
  const date = useDateFormat();
  const title =
    group.workPackageId === COMMON
      ? t("tender.handover.common")
      : t("tender.handover.group", { code: group.code ?? "" });
  const found = (list: SheetFinding[]) =>
    list.map((f) => ({
      key: f.id,
      node: (
        <>
          <span className="font-medium">{t(`tender.findingKinds.${f.kind}` as MessageKey)}</span>
          {f.article !== "" &&
            ` · ${t("tender.comparison.findings.article", { article: f.article })}`}
          {` · ${f.note ?? t("tender.handover.noNote")}`}
        </>
      ),
    }));
  return (
    <section className="flex flex-col gap-2" data-testid="tender-handover-group">
      <h2 className="text-lg font-semibold">{title}</h2>
      <div className="rounded-md border">
        <Figure
          name="pieces"
          items={group.pieces.map((p) => ({
            key: p.id,
            node: (
              <>
                <span className="font-medium">{p.fileName}</span>
                {` · ${t(`tender.kinds.${p.kind}` as MessageKey)}`}
                {p.standing && ` · ${t(`tender.standings.${p.standing}`)}`}
              </>
            ),
          }))}
        />
        {PAIR_STATES.map((state) => (
          <Figure
            key={state}
            name={`pairs_${state}`}
            items={group.pairs[state].map((p, i) => ({
              key: `${i}-${p.tender ?? ""}-${p.baseline ?? ""}`,
              node: [
                p.tender && `${t("tender.handover.columns.tender")}: ${p.tender}`,
                p.baseline && `${t("tender.handover.columns.baseline")}: ${p.baseline}`,
              ]
                .filter(Boolean)
                .join(" · "),
            }))}
          />
        ))}
        <Figure name="watch_points" items={found(group.watchPoints)} />
        <Figure name="questions" items={found(group.questions)} />
        <Figure
          name="offer_items"
          items={group.items.map((i) => ({
            key: i.id,
            node: (
              <>
                <span className="font-medium">
                  {t(`tender.items.kinds.${i.kind}` as MessageKey)}
                </span>
                {` · ${i.text}`}
                {i.article !== "" && ` · ${t("tender.items.article", { article: i.article })}`}
                {i.equipmentTag !== "" &&
                  ` · ${t("tender.items.equipmentTag", { tag: i.equipmentTag })}`}
                {i.fate && ` · ${t(`tender.items.fates.${i.fate}` as MessageKey)}`}
                {i.model && ` · ${t("tender.items.byModel", { model: modelName(t, i.model) })}`}
                {i.indicative && ` · ${t("validation.featureIndicative")}`}
                {" · "}
                {i.source ? (
                  <span data-testid="tender-handover-item-citation">
                    {i.source.pieceName} <q>{i.source.passage}</q>
                  </span>
                ) : (
                  <span data-testid="tender-handover-item-stated">
                    {t("tender.items.source.stated", {
                      name: i.statedBy ?? t("tender.items.someone"),
                      date: date.format(new Date(i.statedAt)),
                    })}
                  </span>
                )}
              </>
            ),
          }))}
        />
        <Figure
          name="priced_equipment"
          items={group.priced.map((p) => ({
            key: p.id,
            node: (
              <>
                <span className="font-medium">{p.tag}</span>
                {p.designation !== "" && ` · ${p.designation}`}
                {` · ${t("tender.handover.columns.quote")}: ${p.quote}`}
                {p.supplierReference !== "" &&
                  ` · ${t("tender.handover.columns.supplierReference")}: ${p.supplierReference}`}
                {p.quotedOn !== "" && ` · ${t("tender.handover.columns.quotedOn")}: ${p.quotedOn}`}
                {p.validUntil !== "" &&
                  ` · ${t("tender.handover.columns.validUntil")}: ${p.validUntil}`}
                {p.pricedReference !== "" &&
                  ` · ${t("tender.handover.columns.pricedReference")}: ${p.pricedReference}`}
              </>
            ),
          }))}
        />
      </div>
    </section>
  );
}

export function TenderHandover({ projectId, handover }: { projectId: string; handover: Handover }) {
  const t = useT();
  const date = useDateFormat();
  const exportSheet = useServerFn(exportTenderHandoverFn);
  const [exporting, setExporting] = useState(false);
  return (
    <section className="flex max-w-6xl flex-col gap-6 px-5 pt-2 pb-10">
      <div className="flex flex-col gap-2">
        <h1 className="text-[1.75rem] leading-tight font-bold tracking-tight">
          {t("tender.handover.title")}
        </h1>
        <p className="font-medium">{t("tender.handover.export.internal")}</p>
        <p className="text-sm text-muted-foreground">{t("tender.handover.intro")}</p>
        <p className="flex flex-wrap gap-4 text-sm">
          <Link
            to="/projects/$projectId/tender"
            params={{ projectId }}
            className="text-link hover:underline"
          >
            {t("tender.handover.back")}
          </Link>
          <Link
            to="/projects/$projectId/tender-register"
            params={{ projectId }}
            className="text-link hover:underline"
          >
            {t("tender.handover.register")}
          </Link>
        </p>
      </div>
      {handover.indicative && (
        <Alert>
          <AlertDescription>{t("validation.featureIndicative")}</AlertDescription>
        </Alert>
      )}
      <p className="text-sm text-muted-foreground">
        {handover.comparison
          ? t("tender.handover.comparisonOf", {
              date: date.format(new Date(handover.comparison.recordedAt)),
            })
          : t("tender.handover.noComparison")}
      </p>
      {handover.toTriage > 0 && (
        <Alert data-testid="tender-handover-to-triage" data-count={handover.toTriage}>
          <AlertDescription>
            {t.plural("tender.handover.toTriage", handover.toTriage)}{" "}
            <Link
              to="/projects/$projectId/tender-register"
              params={{ projectId }}
              search={{ status: "to_triage", listed: "gaps" }}
              className="text-link hover:underline"
            >
              {t("tender.handover.openToTriage")}
            </Link>
          </AlertDescription>
        </Alert>
      )}
      {handover.itemsProposed > 0 && (
        <Alert data-testid="tender-handover-items-proposed" data-count={handover.itemsProposed}>
          <AlertDescription>
            {t.plural("tender.handover.itemsProposed", handover.itemsProposed)}{" "}
            <Link
              to="/projects/$projectId/tender-assumptions"
              params={{ projectId }}
              search={{ status: "proposed" }}
              className="text-link hover:underline"
            >
              {t("tender.handover.openItems")}
            </Link>
          </AlertDescription>
        </Alert>
      )}
      <div>
        <Button
          variant="outline"
          disabled={exporting}
          onClick={async () => {
            setExporting(true);
            try {
              const file = await exportSheet({ data: { projectId } });
              if (file.ok) saveFile(file);
            } finally {
              setExporting(false);
            }
          }}
        >
          {t("tender.handover.export.button")}
        </Button>
      </div>
      {handover.groups.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("tender.handover.empty")}</p>
      ) : (
        <>
          <p className="text-xs text-muted-foreground">{t("tender.handover.shared")}</p>
          {handover.groups.map((group) => (
            <GroupSheet key={group.workPackageId} group={group} />
          ))}
        </>
      )}
    </section>
  );
}
