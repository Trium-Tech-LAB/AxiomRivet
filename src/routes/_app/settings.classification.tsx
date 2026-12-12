import { createFileRoute } from "@tanstack/react-router";
import { type MessageKey, useT } from "@/i18n";
import { agreementLines, agreementTotals } from "@/lib/intake/agreement";
import { getClassificationSettings } from "@/lib/intake/classification";

export const Route = createFileRoute("/_app/settings/classification")({
  loader: () => getClassificationSettings(),
  component: ClassificationPage,
});

type Loaded = Extract<Awaited<ReturnType<typeof getClassificationSettings>>, { ok: true }>;

/** R131: how the classification of the import screen fares against what people confirmed. */
function ClassificationPage() {
  const t = useT();
  const loaded = Route.useLoaderData();
  return (
    <section className="mx-auto flex max-w-4xl flex-col gap-8 px-6 py-10">
      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold tracking-tight">
          {t("classificationSettings.title")}
        </h1>
        <p className="text-sm text-muted-foreground">{t("classificationSettings.intro")}</p>
      </div>
      {loaded.ok ? (
        <Agreement loaded={loaded} />
      ) : (
        <p className="text-sm">{t("classificationSettings.forbidden")}</p>
      )}
    </section>
  );
}

function Agreement({ loaded }: { loaded: Loaded }) {
  const t = useT();
  const kind = (k: string | null) =>
    k === null
      ? t("classificationSettings.agreement.unclassified")
      : t(`pieceKinds.${k}` as MessageKey);
  const origin = (o: string | null) =>
    o === null
      ? t("classificationSettings.agreement.noOrigin")
      : t(`classificationSettings.origins.${o}` as MessageKey);
  const totals = agreementTotals(loaded.agreement);
  const lines = agreementLines(loaded.agreement);
  return (
    <section
      className="flex flex-col gap-4 rounded-md border p-4"
      aria-labelledby="agreement-title"
    >
      <h2 id="agreement-title" className="text-lg font-semibold">
        {t("classificationSettings.agreement.title")}
      </h2>
      <p className="text-sm text-muted-foreground">{t("classificationSettings.agreement.intro")}</p>
      <p className="text-sm" data-testid="agreement-totals">
        {t("classificationSettings.agreement.totals", {
          confirmed: totals.confirmed,
          corrected: totals.corrected,
          unclassified: totals.unclassifiedThenConfirmed,
          unconfirmed: totals.unconfirmed,
        })}
      </p>
      {lines.length === 0 ? (
        <p className="text-sm">{t("classificationSettings.agreement.none")}</p>
      ) : (
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left">
              <th className="py-1 pr-2">{t("classificationSettings.agreement.proposed")}</th>
              <th className="py-1 pr-2">{t("classificationSettings.agreement.origin")}</th>
              <th className="py-1 pr-2 text-right">
                {t("classificationSettings.agreement.confirmed")}
              </th>
              <th className="py-1 pr-2 text-right">
                {t("classificationSettings.agreement.corrected")}
              </th>
              <th className="py-1 pr-2">{t("classificationSettings.agreement.correctedTo")}</th>
              <th className="py-1 text-right">
                {t("classificationSettings.agreement.unconfirmed")}
              </th>
            </tr>
          </thead>
          <tbody>
            {lines.map((l) => (
              <tr key={`${l.proposedKind}-${l.origin}`} className="border-t">
                <td className="py-1 pr-2">{kind(l.proposedKind)}</td>
                <td className="py-1 pr-2">{origin(l.origin)}</td>
                <td className="py-1 pr-2 text-right tabular-nums">{l.confirmed}</td>
                <td className="py-1 pr-2 text-right tabular-nums">{l.corrected}</td>
                <td className="py-1 pr-2">
                  {l.correctedTo.map((c) => `${kind(c.kind)} ${c.files}`).join(", ")}
                </td>
                <td className="py-1 text-right tabular-nums">{l.unconfirmed}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
