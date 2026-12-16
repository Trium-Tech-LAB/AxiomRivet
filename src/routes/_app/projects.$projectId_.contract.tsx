import { createFileRoute, useHydrated, useNavigate, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { ArrowUp } from "lucide-react";
import { useState } from "react";
import { PieceCorrections, TradeCorrection } from "@/components/project/PieceCorrections";
import { ProposeAgain } from "@/components/project/ProposeAgain";
import { PieceKind as PieceKindLabel } from "@/components/project/piece";
import { SourceButton } from "@/components/source/SourceViewer";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useT } from "@/i18n";
import {
  createWorkPackageFn,
  getContract,
  linkWorkPackageFn,
  type PieceKind,
  recordPieceReferenceFn,
  recordPrecedenceFn,
  renameWorkPackageFn,
  setDocumentLanguageFn,
  setEffectiveDateFn,
  TRADES,
  type Trade,
} from "@/lib/contract/contract";
import { getProject } from "@/lib/projects";
import { DOCUMENT_LANGUAGES, type DocumentLanguage } from "@/lib/specification/language";
import { selectClass } from "@/lib/utils";

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const today = () => new Date().toISOString().slice(0, 10);
// The recording time T is entered and shown in UTC, the same on the server and in the browser.
const utcInput = (iso: string) => iso.slice(0, 16);

type Search = { on?: string; at?: string };

export const Route = createFileRoute("/_app/projects/$projectId_/contract")({
  // `on` is the effective date X, `at` the recording time T (R35); both default to now.
  validateSearch: (search: Record<string, unknown>): Search => ({
    ...(typeof search.on === "string" && DATE.test(search.on) && { on: search.on }),
    ...(typeof search.at === "string" &&
      !Number.isNaN(Date.parse(search.at)) && { at: new Date(search.at).toISOString() }),
  }),
  loaderDeps: ({ search }) => ({ on: search.on, at: search.at }),
  loader: async ({ params, deps }) => {
    const data = { projectId: params.projectId };
    const [project, contract] = await Promise.all([
      getProject({ data }),
      getContract({ data: { ...data, on: deps.on ?? today(), recordedAt: deps.at } }),
    ]);
    return { project, contract };
  },
  component: ContractPage,
});

type Contract = Awaited<ReturnType<typeof getContract>>;
type Outcome = Awaited<ReturnType<typeof createWorkPackageFn>>;

function ContractPage() {
  const t = useT();
  const { project, contract } = Route.useLoaderData();
  const { on, at } = Route.useSearch();
  const go = (search: Search) =>
    navigate({
      to: "/projects/$projectId/contract",
      params: { projectId: project.id },
      search: { on, at, ...search },
    });
  const navigate = useNavigate();
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  return (
    <section className="flex max-w-7xl flex-col gap-8 px-5 pt-2 pb-10">
      <div>
        <h1 className="text-[1.75rem] leading-tight font-bold tracking-tight">
          {t("contract.title")}
        </h1>
      </div>
      {outcome && !outcome.ok && (
        <Alert variant="destructive" role="status">
          <AlertDescription>{t(`contract.errors.${outcome.error}`)}</AlertDescription>
        </Alert>
      )}
      <WorkPackages projectId={project.id} contract={contract} onOutcome={setOutcome} />
      <section aria-labelledby="pieces-title" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h2 id="pieces-title" className="text-lg font-semibold">
            {t("contract.pieces")}
          </h2>
          {contract.datesWithheld ? (
            <p className="text-sm text-muted-foreground" data-testid="dates-withheld">
              {t("contract.datesWithheld")}
            </p>
          ) : (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <Label htmlFor="contract-on">{t("contract.inForceOn")}</Label>
              <Input
                id="contract-on"
                type="date"
                className="w-auto"
                value={on ?? today()}
                onChange={(event) =>
                  DATE.test(event.target.value) && go({ on: event.target.value })
                }
              />
              <Label htmlFor="contract-at">{t("contract.asRecordedAt")}</Label>
              <Input
                id="contract-at"
                type="datetime-local"
                className="w-auto"
                value={at ? utcInput(at) : ""}
                onChange={(event) =>
                  go({
                    at: event.target.value
                      ? new Date(`${event.target.value}Z`).toISOString()
                      : undefined,
                  })
                }
              />
            </div>
          )}
        </div>
        {at && (
          <p role="status" className="text-sm text-muted-foreground">
            {t("contract.readingAt", { at: utcInput(at).replace("T", " ") })}
          </p>
        )}
        {contract.canEdit && !at && contract.pieces.some((p) => p.kind === "other") && (
          <ProposeAgain
            projectId={project.id}
            target={{ kind: "other" }}
            label={t("intake.again.other")}
          />
        )}
        {contract.pieces.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("contract.noPiece")}</p>
        ) : (
          // The table scrolls inside its own box when its columns cannot fit, never the page.
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-muted-foreground">
                <tr>
                  <th className="py-2 pr-4 font-medium">{t("contract.file")}</th>
                  <th className="py-2 pr-4 font-medium">{t("contract.kind")}</th>
                  <th className="py-2 pr-4 font-medium">{t("contract.reference")}</th>
                  <th className="py-2 pr-4 font-medium">{t("contract.language")}</th>
                  <th className="py-2 pr-4 font-medium">{t("contract.effectiveOn")}</th>
                  <th className="py-2 pr-4 font-medium">{t("contract.inForce")}</th>
                  <th className="py-2 font-medium">{t("contract.workPackages")}</th>
                </tr>
              </thead>
              <tbody>
                {contract.pieces.map((piece) => (
                  <PieceRow
                    key={piece.id}
                    piece={piece}
                    contract={contract}
                    onOutcome={setOutcome}
                  />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <Precedence projectId={project.id} contract={contract} onOutcome={setOutcome} />
    </section>
  );
}

/** The order of precedence between piece kinds, recorded by a person: a new row each time. */
function Precedence({
  projectId,
  contract,
  onOutcome,
}: {
  projectId: string;
  contract: Contract;
  onOutcome: (o: Outcome) => void;
}) {
  const t = useT();
  const router = useRouter();
  const record = useServerFn(recordPrecedenceFn);
  const current = contract.precedence ?? [];
  // Change orders take no rank here: their side of the precedence comes with R36.
  const present = contract.pieces.flatMap((p) =>
    p.kind && !p.changeOrder ? [p.kind as PieceKind] : [],
  );
  const initial = [...new Set([...current, ...present])] as PieceKind[];
  const [order, setOrder] = useState(initial);
  const changed = contract.precedence === null || order.join() !== current.join();
  const up = (i: number) =>
    setOrder(
      order.map((k, j) => (j === i - 1 ? order[i] : j === i ? order[i - 1] : k) as PieceKind),
    );
  return (
    <section aria-labelledby="precedence-title" className="flex flex-col gap-3">
      <h2 id="precedence-title" className="text-lg font-semibold">
        {t("contract.precedence")}
      </h2>
      {order.length === 0 || (!contract.canEdit && contract.precedence === null) ? (
        <p className="text-sm text-muted-foreground">{t("contract.precedenceNone")}</p>
      ) : (
        <ol className="flex flex-col gap-1 text-sm">
          {order.map((kind, i) => (
            <li key={kind} className="flex items-center gap-2">
              <span className="w-5 tabular-nums text-muted-foreground">{i + 1}</span>
              {t(`pieceKinds.${kind}`)}
              {contract.canEdit && i > 0 && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  aria-label={t("contract.moveUp", { kind: t(`pieceKinds.${kind}`) })}
                  onClick={() => up(i)}
                >
                  <ArrowUp aria-hidden="true" />
                </Button>
              )}
            </li>
          ))}
        </ol>
      )}
      {contract.canEdit && order.length > 0 && changed && (
        <Button
          type="button"
          variant="outline"
          className="self-start"
          onClick={async () => {
            const done = await record({ data: { projectId, kinds: order } });
            onOutcome(done);
            if (done.ok) await router.invalidate();
          }}
        >
          {t("contract.recordPrecedence")}
        </Button>
      )}
    </section>
  );
}

function WorkPackages({
  projectId,
  contract,
  onOutcome,
}: {
  projectId: string;
  contract: Contract;
  onOutcome: (o: Outcome) => void;
}) {
  const t = useT();
  const router = useRouter();
  const create = useServerFn(createWorkPackageFn);
  const [pending, setPending] = useState(false);
  return (
    <section aria-labelledby="wp-title" className="flex flex-col gap-3">
      <h2 id="wp-title" className="text-lg font-semibold">
        {t("contract.workPackages")}
      </h2>
      {contract.workPackages.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("contract.noWorkPackage")}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-muted-foreground">
              <tr>
                <th className="py-2 pr-4 font-medium">{t("contract.code")}</th>
                <th className="py-2 pr-4 font-medium">{t("contract.name")}</th>
                <th className="py-2 pr-4 font-medium">{t("contract.trade")}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {contract.workPackages.map((wp) => (
                <WorkPackageRow
                  key={wp.id}
                  workPackage={wp}
                  canEdit={contract.canEdit}
                  onOutcome={onOutcome}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}
      {contract.canEdit && (
        <form
          aria-label={t("contract.addWorkPackage")}
          className="flex flex-wrap items-end gap-3"
          onSubmit={async (event) => {
            event.preventDefault();
            const form = event.currentTarget;
            const values = new FormData(form);
            setPending(true);
            try {
              const result = await create({
                data: {
                  projectId,
                  code: String(values.get("code")),
                  name: String(values.get("name")),
                  trade: String(values.get("trade")) as Trade,
                },
              });
              onOutcome(result);
              if (result.ok) {
                form.reset();
                await router.invalidate();
              }
            } finally {
              setPending(false);
            }
          }}
        >
          <div className="flex flex-col gap-2">
            <Label htmlFor="wp-code">{t("contract.code")}</Label>
            <Input id="wp-code" name="code" required maxLength={50} className="w-32" />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="wp-name">{t("contract.name")}</Label>
            <Input id="wp-name" name="name" required maxLength={200} />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="wp-trade">{t("contract.trade")}</Label>
            <select id="wp-trade" name="trade" className={selectClass} defaultValue="hvac">
              {TRADES.map((trade) => (
                <option key={trade} value={trade}>
                  {t(`trades.${trade}`)}
                </option>
              ))}
            </select>
          </div>
          <Button type="submit" disabled={pending}>
            {t("contract.add")}
          </Button>
        </form>
      )}
    </section>
  );
}

/** A work package, its name renamed in place; its code, which documents and accounts use, stays. */
function WorkPackageRow({
  workPackage,
  canEdit,
  onOutcome,
}: {
  workPackage: Contract["workPackages"][number];
  canEdit: boolean;
  onOutcome: (o: Outcome) => void;
}) {
  const t = useT();
  const router = useRouter();
  const rename = useServerFn(renameWorkPackageFn);
  const hydrated = useHydrated();
  const [editing, setEditing] = useState(false);
  const [correcting, setCorrecting] = useState(false);
  const [pending, setPending] = useState(false);
  const label = t("contract.renameWorkPackage", { code: workPackage.code });
  return (
    <tr className="border-t">
      <td className="py-2 pr-4 font-medium">{workPackage.code}</td>
      <td className="py-2 pr-4">
        {editing ? (
          <form
            className="flex items-center gap-2"
            onSubmit={async (event) => {
              event.preventDefault();
              const name = String(new FormData(event.currentTarget).get("name") ?? "");
              setPending(true);
              try {
                const result = await rename({ data: { workPackageId: workPackage.id, name } });
                onOutcome(result);
                if (result.ok) {
                  setEditing(false);
                  await router.invalidate();
                }
              } finally {
                setPending(false);
              }
            }}
          >
            <Input
              name="name"
              required
              maxLength={200}
              defaultValue={workPackage.name}
              aria-label={label}
              className="h-8 w-56"
            />
            <Button type="submit" size="sm" disabled={pending}>
              {t("contract.save")}
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={() => setEditing(false)}>
              {t("contract.cancel")}
            </Button>
          </form>
        ) : (
          workPackage.name
        )}
      </td>
      <td className="py-2 pr-4">
        {t(`trades.${workPackage.trade}`)}
        {correcting && (
          <TradeCorrection workPackage={workPackage} onDone={() => setCorrecting(false)} />
        )}
      </td>
      <td className="py-2 align-top">
        {canEdit && !editing && !correcting && (
          <>
            <Button
              size="sm"
              variant="ghost"
              className="h-7 px-2"
              disabled={!hydrated}
              onClick={() => setEditing(true)}
              aria-label={label}
            >
              {t("contract.rename")}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="h-7 px-2"
              disabled={!hydrated}
              onClick={() => setCorrecting(true)}
              aria-label={t("contract.corrections.trade", { code: workPackage.code })}
            >
              {t("contract.corrections.tradeOpen")}
            </Button>
          </>
        )}
      </td>
    </tr>
  );
}

function PieceRow({
  piece,
  contract,
  onOutcome,
}: {
  piece: Contract["pieces"][number];
  contract: Contract;
  onOutcome: (o: Outcome) => void;
}) {
  const t = useT();
  const router = useRouter();
  const link = useServerFn(linkWorkPackageFn);
  const setDate = useServerFn(setEffectiveDateFn);
  const setLanguage = useServerFn(setDocumentLanguageFn);
  const [date, setDraft] = useState(piece.effectiveOn ?? "");
  const [language, setLanguageDraft] = useState(piece.language);
  // A link gives a reading, so choosing a package asks for a second click.
  const [chosen, setChosen] = useState("");
  const hydrated = useHydrated();
  const [correcting, setCorrecting] = useState(false);
  // The external parties that would read the piece once linked, waiting for a confirmation.
  const [readers, setReaders] = useState<{
    workPackageId: string;
    parties: { id: string; name: string }[];
  } | null>(null);
  const linkTo = async (workPackageId: string, confirmExternal: boolean) => {
    const confirmedParties = confirmExternal ? (readers?.parties.map((p) => p.id) ?? []) : [];
    setReaders(null);
    const done = await link({
      data: { documentId: piece.id, workPackageId, confirmExternal, confirmedParties },
    });
    // Shown, or shown again when the parties changed since: confirmed by a second click.
    if (done.ok && "readers" in done) setReaders({ workPackageId, parties: done.readers });
    else await run(Promise.resolve(done));
  };
  const run = async (result: Promise<Outcome>) => {
    const done = await result;
    onOutcome(done);
    if (done.ok) await router.invalidate();
  };
  const linked = contract.workPackages.filter((wp) => piece.workPackageIds.includes(wp.id));
  const unlinked = contract.workPackages.filter((wp) => !piece.workPackageIds.includes(wp.id));
  return (
    <>
      <tr className="border-t align-middle">
        <td className="min-w-48 py-2 pr-4">
          {/* A file name with no space (underscores only) still wraps rather than widening the table. */}
          <span className="flex items-center gap-2 [overflow-wrap:anywhere]">
            {piece.fileName}
            <SourceButton source={{ documentId: piece.id }} />
          </span>
          {piece.withdrawn && (
            <span className="block text-muted-foreground" data-testid="piece-withdrawn">
              {piece.withdrawn.replaced
                ? t("contract.corrections.replacedBy", { file: piece.withdrawn.replacedBy ?? "–" })
                : t("contract.corrections.outOfBaseline")}
              {piece.withdrawn.reason &&
                ` ${t("contract.corrections.because", { reason: piece.withdrawn.reason })}`}
            </span>
          )}
        </td>
        <td className="py-2 pr-4">
          <PieceKindLabel kind={piece.kind} label={piece.kindLabel} fileName={piece.fileName} />
        </td>
        <td className="py-2 pr-4">
          <PieceReference piece={piece} canEdit={contract.canEdit} onOutcome={onOutcome} />
        </td>
        <td className="py-2 pr-4">
          {piece.kind === "drawing" ? (
            "–"
          ) : contract.canEdit ? (
            <form
              className="flex items-center gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                void run(setLanguage({ data: { documentId: piece.id, language } }));
              }}
            >
              <select
                aria-label={t("contract.languageOf", { file: piece.fileName })}
                className={selectClass}
                value={language}
                onChange={(event) => setLanguageDraft(event.target.value as DocumentLanguage)}
              >
                {DOCUMENT_LANGUAGES.map((l) => (
                  <option key={l} value={l}>
                    {t(`documentLanguages.${l}`)}
                  </option>
                ))}
              </select>
              {language !== piece.language && (
                <Button type="submit" size="sm" variant="outline">
                  {t("contract.save")}
                </Button>
              )}
            </form>
          ) : (
            t(`documentLanguages.${piece.language}`)
          )}
        </td>
        <td className="py-2 pr-4">
          {contract.canEdit && piece.effectiveOn && !piece.changeOrder ? (
            <form
              className="flex items-center gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                if (DATE.test(date))
                  void run(setDate({ data: { documentId: piece.id, effectiveOn: date } }));
              }}
            >
              <Input
                type="date"
                aria-label={`${t("contract.effectiveOn")} ${piece.fileName}`}
                className="w-auto"
                value={date}
                onChange={(event) => setDraft(event.target.value)}
              />
              {date !== (piece.effectiveOn ?? "") && (
                <Button type="submit" size="sm" variant="outline">
                  {t("contract.save")}
                </Button>
              )}
            </form>
          ) : (
            (piece.effectiveOn ?? "–")
          )}
        </td>
        <td className="py-2 pr-4">{piece.inForce ? t("contract.yes") : t("contract.no")}</td>
        <td className="py-2">
          <div className="flex flex-wrap items-center gap-1">
            {linked.length === 0 ? (
              <span className="text-muted-foreground">{t("contract.common")}</span>
            ) : (
              linked.map((wp) => (
                <Badge key={wp.id} variant="secondary">
                  {wp.code}
                </Badge>
              ))
            )}
            {contract.canEdit && unlinked.length > 0 && (
              <select
                aria-label={`${t("contract.link")} ${piece.fileName}`}
                className={selectClass}
                value={chosen}
                onChange={(event) => setChosen(event.target.value)}
              >
                <option value="">{t("contract.link")}</option>
                {unlinked.map((wp) => (
                  <option key={wp.id} value={wp.id}>
                    {wp.code}
                  </option>
                ))}
              </select>
            )}
            {chosen && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setChosen("");
                  void linkTo(chosen, false);
                }}
              >
                {t("contract.linkConfirm")}
              </Button>
            )}
            {contract.canEdit && !piece.changeOrder && (
              <Button
                size="sm"
                variant="ghost"
                className="h-7 px-2"
                disabled={!hydrated}
                aria-expanded={correcting}
                aria-label={t("contract.corrections.openFor", { file: piece.fileName })}
                onClick={() => setCorrecting(!correcting)}
              >
                {t("contract.corrections.open")}
              </Button>
            )}
          </div>
          {readers && (
            <div role="status" className="mt-2 flex flex-col gap-2 rounded-lg bg-muted p-2 text-sm">
              <span>
                {t("contract.exposure", { parties: readers.parties.map((p) => p.name).join(", ") })}{" "}
                <span className="font-medium">
                  <PieceKindLabel
                    kind={piece.kind}
                    label={piece.kindLabel}
                    fileName={piece.fileName}
                  />{" "}
                  {piece.fileName}
                </span>
              </span>
              <div className="flex gap-2">
                <Button size="sm" onClick={() => void linkTo(readers.workPackageId, true)}>
                  {t("contract.exposureConfirm")}
                </Button>
                <Button size="sm" variant="outline" onClick={() => setReaders(null)}>
                  {t("contract.exposureCancel")}
                </Button>
              </div>
            </div>
          )}
        </td>
      </tr>
      {correcting && (
        <tr>
          <td colSpan={7}>
            <PieceCorrections piece={piece} contract={contract} />
          </td>
        </tr>
      )}
    </>
  );
}

/**
 * The number and index printed on a contract piece (R43: shown beside the assistant's citations).
 * A change order's number is recorded at its import.
 */
function PieceReference({
  piece,
  canEdit,
  onOutcome,
}: {
  piece: Contract["pieces"][number];
  canEdit: boolean;
  onOutcome: (o: Outcome) => void;
}) {
  const t = useT();
  const router = useRouter();
  const record = useServerFn(recordPieceReferenceFn);
  const [number, setNumber] = useState(piece.reference?.number ?? "");
  const [index, setIndex] = useState(piece.reference?.index ?? "");
  const shown = piece.reference
    ? [piece.reference.number, piece.reference.index].filter(Boolean).join(" · ")
    : "–";
  if (piece.changeOrder || !canEdit) return <>{piece.changeOrder ? piece.kindLabel : shown}</>;
  const changed =
    number.trim() !== (piece.reference?.number ?? "") ||
    index.trim() !== (piece.reference?.index ?? "");
  return (
    <form
      className="flex items-center gap-2"
      onSubmit={async (event) => {
        event.preventDefault();
        if (!number.trim()) return;
        const done = await record({
          data: { documentId: piece.id, number, index: index.trim() || null },
        });
        onOutcome(done);
        if (done.ok) await router.invalidate();
      }}
    >
      <Input
        aria-label={t("contract.referenceNumber", { file: piece.fileName })}
        className="h-8 w-28"
        maxLength={100}
        value={number}
        onChange={(event) => setNumber(event.target.value)}
      />
      <Input
        aria-label={t("contract.referenceIndex", { file: piece.fileName })}
        className="h-8 w-14"
        maxLength={50}
        value={index}
        onChange={(event) => setIndex(event.target.value)}
      />
      {changed && number.trim() && (
        <Button type="submit" size="sm" variant="outline">
          {t("contract.save")}
        </Button>
      )}
    </form>
  );
}
