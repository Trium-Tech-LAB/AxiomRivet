import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { z } from "zod";
import { TenderComparison } from "@/components/tender/TenderComparison";
import { TenderCoverage } from "@/components/tender/TenderCoverage";
import { TenderDrop } from "@/components/tender/TenderDrop";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useAction } from "@/components/use-action";
import { useDateFormat, useT } from "@/i18n";
import { TENDER_STANDINGS, type TenderStanding } from "@/lib/tender/kinds";
import {
  downloadTenderPieceFn,
  getTenderComparison,
  getTenderCoverage,
  getTenderFile,
  getTenderUploadsFn,
  grantTenderReaderFn,
  recordTenderStandingFn,
  withdrawTenderReaderFn,
} from "@/lib/tender/tender";

// R86: the tender file, apart from the contract baseline. For an account that does not read it,
// this screen does not exist: the answer is that of an address the tool does not have.
export const Route = createFileRoute("/_app/projects/$projectId_/tender")({
  // R87: the day the signed baseline is read at; today's when the address names none.
  validateSearch: z.object({
    day: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional()
      .catch(undefined),
  }),
  loaderDeps: ({ search }) => ({ day: search.day }),
  loader: async ({ params, deps }) => {
    const [tender, comparison, coverage, uploads] = await Promise.all([
      getTenderFile({ data: { projectId: params.projectId } }),
      getTenderComparison({ data: { projectId: params.projectId, effectiveOn: deps.day } }),
      getTenderCoverage({ data: { projectId: params.projectId } }),
      // R137: the files the person sent through the API; null when they do not write the file.
      getTenderUploadsFn({ data: { projectId: params.projectId } }),
    ]);
    if (!tender || !comparison || !coverage) throw notFound();
    return { tender, comparison, coverage, uploads };
  },
  component: TenderFile,
});

type Tender = NonNullable<Awaited<ReturnType<typeof getTenderFile>>>;
// R87 adds the comparison with the signed baseline below the pieces, and R88 the pricing
// coverage below it, both read with the same access.

function Readers({ projectId, readers }: { projectId: string; readers: Tender["readers"] }) {
  const t = useT();
  const date = useDateFormat();
  const grant = useServerFn(grantTenderReaderFn);
  const withdraw = useServerFn(withdrawTenderReaderFn);
  const action = useAction<"forbidden" | "notFullMember" | "alreadyNamed">(
    (error) => `tender.readers.errors.${error}`,
  );
  if (!readers) return null;
  return (
    <section className="flex flex-col gap-3" aria-labelledby="tender-readers">
      <h2 id="tender-readers" className="text-lg font-semibold">
        {t("tender.readers.title")}
      </h2>
      <p className="text-sm text-muted-foreground">{t("tender.readers.intro")}</p>
      {action.errorAlert}
      <div className="overflow-x-auto rounded-md border">
        <table className="w-full text-sm" aria-label={t("tender.readers.table")}>
          <thead className="border-b bg-muted/40 text-left">
            <tr>
              <th className="px-3 py-2 font-medium">{t("tender.readers.columns.account")}</th>
              <th className="px-3 py-2 font-medium">{t("tender.readers.columns.access")}</th>
              <th className="px-3 py-2" />
            </tr>
          </thead>
          <tbody>
            {readers.map((reader) => (
              <tr key={reader.userId} className="border-t">
                <td className="px-3 py-2 wrap-anywhere">{reader.email}</td>
                <td className="px-3 py-2">
                  {t(`tender.readers.basis.${reader.basis}`, {
                    date: reader.namedAt ? date.format(new Date(reader.namedAt)) : "",
                  })}
                </td>
                <td className="px-3 py-2 text-right">
                  {reader.basis === "none" && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={action.busy}
                      aria-label={t("tender.readers.nameOf", { email: reader.email })}
                      onClick={() =>
                        void action.run(() => grant({ data: { projectId, userId: reader.userId } }))
                      }
                    >
                      {t("tender.readers.name")}
                    </Button>
                  )}
                  {reader.named && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={action.busy}
                      aria-label={t("tender.readers.withdrawOf", { email: reader.email })}
                      onClick={() =>
                        void action.run(() =>
                          withdraw({ data: { projectId, userId: reader.userId } }),
                        )
                      }
                    >
                      {t("tender.readers.withdraw")}
                    </Button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Pieces({ tender }: { tender: Tender }) {
  const t = useT();
  const date = useDateFormat();
  const download = useServerFn(downloadTenderPieceFn);
  const record = useServerFn(recordTenderStandingFn);
  const action = useAction(() => "tender.pieces.forbidden");
  const [gone, setGone] = useState(false);
  const codeOf = new Map(tender.workPackages.map((wp) => [wp.id, wp.code]));

  const save = async (pieceId: string) => {
    setGone(false);
    const file = await download({ data: { pieceId } });
    if (!file.ok) {
      setGone(true);
      return;
    }
    // The bytes came in this answer: the address made here lives in this page only.
    const url = URL.createObjectURL(
      new Blob([Uint8Array.from(atob(file.base64), (c) => c.charCodeAt(0))]),
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = file.fileName;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <section className="flex flex-col gap-3" aria-labelledby="tender-pieces">
      <h2 id="tender-pieces" className="text-lg font-semibold">
        {t("tender.pieces.title")}
      </h2>
      {action.errorAlert}
      {gone && (
        <Alert variant="destructive" role="status">
          <AlertDescription>{t("tender.pieces.forbidden")}</AlertDescription>
        </Alert>
      )}
      {tender.pieces.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("tender.pieces.none")}</p>
      ) : (
        <div className="overflow-x-auto rounded-md border">
          <table className="w-full text-sm" aria-label={t("tender.pieces.table")}>
            <thead className="border-b bg-muted/40 text-left">
              <tr>
                <th className="px-3 py-2 font-medium">{t("tender.pieces.columns.piece")}</th>
                <th className="px-3 py-2 font-medium">{t("tender.pieces.columns.kind")}</th>
                <th className="px-3 py-2 font-medium">{t("tender.pieces.columns.standing")}</th>
                <th className="px-3 py-2 font-medium">{t("tender.pieces.columns.read")}</th>
                <th className="px-3 py-2 font-medium">{t("tender.pieces.columns.imported")}</th>
                <th className="px-3 py-2" />
              </tr>
            </thead>
            <tbody>
              {tender.pieces.map((piece) => (
                <tr key={piece.id} className="border-t align-top" data-testid="tender-piece">
                  <td className="px-3 py-2">
                    <div className="flex flex-col items-start gap-1">
                      <span className="wrap-anywhere">{piece.fileName}</span>
                      <span className="text-xs text-muted-foreground">
                        {piece.workPackageIds.map((id) => codeOf.get(id) ?? "").join(" · ")}
                      </span>
                      {piece.inBaseline && (
                        <Badge variant="outline">{t("tender.pieces.inBaseline")}</Badge>
                      )}
                    </div>
                  </td>
                  <td className="px-3 py-2">
                    {piece.kind === "other" && piece.kindLabel
                      ? piece.kindLabel
                      : t(`tender.kinds.${piece.kind}`)}
                    {piece.pieceKind && (
                      <span className="block text-xs text-muted-foreground">
                        {t(`pieceKinds.${piece.pieceKind}`)}
                        {piece.index ? `, ${t("tender.pieces.index", { index: piece.index })}` : ""}
                        {piece.datedOn ? `, ${date.format(new Date(piece.datedOn))}` : ""}
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2">
                    {tender.canWrite ? (
                      <select
                        aria-label={t("tender.pieces.standingOf", { file: piece.fileName })}
                        className="h-8 rounded-md border bg-background px-1 text-sm"
                        value={piece.standing ?? ""}
                        disabled={action.busy}
                        onChange={(event) =>
                          void action.run(() =>
                            record({
                              data: {
                                pieceId: piece.id,
                                standing: event.target.value as TenderStanding,
                              },
                            }),
                          )
                        }
                      >
                        {TENDER_STANDINGS.map((s) => (
                          <option key={s} value={s}>
                            {t(`tender.standings.${s}`)}
                          </option>
                        ))}
                      </select>
                    ) : (
                      piece.standing && t(`tender.standings.${piece.standing}`)
                    )}
                  </td>
                  <td className="px-3 py-2">
                    <div className="flex flex-col gap-0.5">
                      {piece.rows !== null ? (
                        <span>
                          {t("tender.pieces.rows", {
                            read: piece.fragments,
                            rows: piece.rows,
                            skipped: piece.skipped,
                          })}
                        </span>
                      ) : piece.fragments > 0 ? (
                        <span>{t.plural("tender.pieces.passages", piece.fragments)}</span>
                      ) : (
                        <span>{t("tender.pieces.nothingRead")}</span>
                      )}
                      {piece.pages !== null && piece.pagesWithoutText.length > 0 && (
                        <span>
                          {t.plural(
                            "tender.pieces.pagesWithoutText",
                            piece.pagesWithoutText.length,
                            { pages: piece.pages },
                          )}
                        </span>
                      )}
                      {piece.prices && (
                        <span className="text-xs text-muted-foreground">
                          {t("tender.pieces.prices", piece.prices)}
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap">
                    {date.format(new Date(piece.importedAt))}
                  </td>
                  <td className="px-3 py-2 text-right">
                    <Button
                      size="sm"
                      variant="outline"
                      aria-label={t("tender.pieces.downloadOf", { file: piece.fileName })}
                      onClick={() => void save(piece.id)}
                    >
                      {t("tender.pieces.download")}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function TenderFile() {
  const t = useT();
  const { projectId } = Route.useParams();
  const { tender, comparison, coverage, uploads } = Route.useLoaderData();
  const navigate = Route.useNavigate();
  return (
    <section className="flex max-w-6xl flex-col gap-8 px-5 pt-2 pb-10">
      <div className="flex flex-col gap-2">
        <h1 className="text-[1.75rem] leading-tight font-bold tracking-tight">
          {t("tender.title")}
        </h1>
        <p className="font-medium">{t("tender.statement")}</p>
        <p className="text-sm text-muted-foreground">{t("tender.intro")}</p>
        <p className="flex flex-wrap gap-4 text-sm">
          <Link
            to="/projects/$projectId/tender-register"
            params={{ projectId }}
            className="text-link hover:underline"
          >
            {t("tender.register.open")}
          </Link>
          <Link
            to="/projects/$projectId/tender-handover"
            params={{ projectId }}
            className="text-link hover:underline"
          >
            {t("tender.handover.open")}
          </Link>
        </p>
      </div>
      <Readers projectId={projectId} readers={tender.readers} />
      <section className="flex flex-col gap-3" aria-labelledby="tender-drop">
        <h2 id="tender-drop" className="text-lg font-semibold">
          {t("tender.drop.title")}
        </h2>
        {tender.canWrite ? (
          <>
            <p className="text-sm text-muted-foreground">{t("tender.drop.intro")}</p>
            <TenderDrop
              projectId={projectId}
              workPackages={tender.workPackages}
              uploads={uploads ?? []}
            />
          </>
        ) : (
          <p className="text-sm text-muted-foreground">{t("tender.drop.forbidden")}</p>
        )}
      </section>
      <Pieces tender={tender} />
      <TenderComparison
        projectId={projectId}
        comparison={comparison}
        canWrite={tender.canWrite}
        showDay={(day) => void navigate({ search: { day }, replace: true })}
      />
      <TenderCoverage
        projectId={projectId}
        coverage={coverage}
        canWrite={tender.canWrite}
        effectiveOn={comparison.effectiveOn}
      />
    </section>
  );
}
