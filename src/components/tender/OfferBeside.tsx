// R92: the offer beside a remark's assessment or a change order, for an account that reads the
// tender file, and absent for any other (the server answers it with nothing). Headed as internal
// and not contractual. It shows the validated items of the offer assumptions register and the rows
// of the pricing studies that share an article number or an equipment tag with the contract side,
// and no amount: a row shows what its price cell holds, never its value.
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useId, useState } from "react";
import { SourceButton } from "@/components/source/SourceViewer";
import { Badge } from "@/components/ui/badge";
import { useT } from "@/i18n";
import type { OfferBeside as Beside } from "@/lib/tender/beside.server";
import { getOfferBeside } from "@/lib/tender/tender";

type Target = { assessmentId: string } | { changeOrderId: string };

function Shared({ match }: { match: Beside["rows"][number]["match"] }) {
  const t = useT();
  return (
    <span className="text-xs text-muted-foreground">
      {[
        ...match.articles.map((a) => t("tender.beside.byArticle", { article: a })),
        ...match.tags.map((tag) => t("tender.beside.byTag", { tag })),
      ].join(" · ")}
    </span>
  );
}

export function OfferBeside({ projectId, target }: { projectId: string; target: Target }) {
  const t = useT();
  const id = useId();
  const read = useServerFn(getOfferBeside);
  const [beside, setBeside] = useState<Beside | null>(null);
  const key = JSON.stringify(target);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` stands for the target's value
  useEffect(() => {
    let live = true;
    setBeside(null);
    read({ data: { projectId, ...target } }).then(
      (next) => live && setBeside(next),
      () => live && setBeside(null),
    );
    return () => {
      live = false;
    };
  }, [projectId, key, read]);
  if (!beside) return null;
  const nothing = beside.itemCount === 0 && beside.rowCount === 0;
  return (
    <section
      aria-labelledby={`${id}-title`}
      className="flex flex-col gap-2 rounded-md border border-dashed p-3 text-sm"
      data-testid="offer-beside"
    >
      <h3 id={`${id}-title`} className="font-medium">
        {t("tender.beside.title")}
      </h3>
      <p className="text-xs text-muted-foreground">{t("tender.beside.intro")}</p>
      {beside.articles.length === 0 && beside.tags.length === 0 ? (
        <p className="text-muted-foreground">{t("tender.beside.noKey")}</p>
      ) : nothing ? (
        <p className="text-muted-foreground">
          {t("tender.beside.nothing", {
            keys: [...beside.articles, ...beside.tags].join(", "),
          })}
        </p>
      ) : null}
      {beside.items.length > 0 && (
        <>
          <h4 className="mt-1 font-medium">
            {t("tender.beside.items", { count: beside.itemCount })}
          </h4>
          <ul className="flex flex-col gap-2" data-testid="offer-beside-items">
            {beside.items.map((i) => (
              <li key={i.id} className="flex flex-col gap-0.5">
                <span className="flex flex-wrap items-center gap-2">
                  <Badge variant="outline">{t(`tender.items.kinds.${i.kind}`)}</Badge>
                  {i.pieceName && (
                    <span className="text-xs text-muted-foreground">
                      {i.pieceName}
                      {i.standing && ` · ${t(`tender.standings.${i.standing}`)}`}
                    </span>
                  )}
                </span>
                <span>{i.text}</span>
                <Shared match={i.match} />
              </li>
            ))}
          </ul>
        </>
      )}
      {beside.rows.length > 0 && (
        <>
          <h4 className="mt-1 font-medium">
            {t("tender.beside.rows", { count: beside.rowCount })}
          </h4>
          <ul className="flex flex-col gap-2" data-testid="offer-beside-rows">
            {beside.rows.map((r) => (
              <li key={r.fragmentId} className="flex items-start gap-2">
                <SourceButton source={{ tenderFragmentId: r.fragmentId }} />
                <span className="flex flex-col gap-0.5">
                  <span>
                    {r.article && <span className="mr-1 font-medium">{r.article}</span>}
                    {r.designation}
                    {(r.quantity || r.unit) && (
                      <span className="text-muted-foreground">
                        {" "}
                        · {[r.quantity, r.unit].filter(Boolean).join(" ")}
                      </span>
                    )}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {r.pieceName}
                    {r.sheet && ` · ${r.sheet}`}
                    {r.row !== null && ` · ${t("tender.beside.row", { row: r.row })}`}
                    {r.standing && ` · ${t(`tender.standings.${r.standing}`)}`}
                    {r.priceState &&
                      ` · ${
                        r.priceState === "mention"
                          ? t("tender.beside.mention", { mention: r.priceMention ?? "" })
                          : t(`tender.beside.priceStates.${r.priceState}`)
                      }`}
                  </span>
                  <Shared match={r.match} />
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
