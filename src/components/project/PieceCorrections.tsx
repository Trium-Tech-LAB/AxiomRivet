import { useServerFn } from "@tanstack/react-start";
import { type ReactNode, useState } from "react";
import { AgainOrigin } from "@/components/project/ProposeAgain";
import { PieceKind as PieceKindLabel } from "@/components/project/piece";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAction } from "@/components/use-action";
import { useT } from "@/i18n";
import { type getContract, TRADES, type Trade } from "@/lib/contract/contract";
import {
  CORRECTABLE_KINDS,
  type CorrectionError,
  correctPieceKindFn,
  correctTradeFn,
  replacePieceFn,
  returnPieceFn,
  unlinkWorkPackageFn,
  withdrawPieceFn,
} from "@/lib/contract/corrections";
import { selectClass } from "@/lib/utils";

type Contract = Awaited<ReturnType<typeof getContract>>;
type Piece = Contract["pieces"][number];
type Correctable = (typeof CORRECTABLE_KINDS)[number];

const today = () => new Date().toISOString().slice(0, 10);
const isCorrectable = (kind: Piece["kind"]): kind is Correctable =>
  (CORRECTABLE_KINDS as readonly string[]).includes(kind ?? "");

/** One correction: its title, its fields, the reason every correction is recorded with. */
function CorrectionForm({
  name,
  title,
  hint,
  submit,
  reasonRequired = true,
  disabled,
  onSubmit,
  children,
}: {
  name: string;
  title: string;
  hint?: string;
  submit: string;
  reasonRequired?: boolean;
  disabled: boolean;
  onSubmit: (reason: string) => void;
  children?: ReactNode;
}) {
  const t = useT();
  const [reason, setReason] = useState("");
  return (
    <form
      data-testid={`correction-${name}`}
      className="flex flex-col gap-2 rounded-lg border p-3"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit(reason);
      }}
    >
      <h4 className="font-medium">{title}</h4>
      {hint && <p className="text-muted-foreground">{hint}</p>}
      <div className="flex flex-wrap items-end gap-2">
        {children}
        <div className="flex flex-col gap-1">
          <Label htmlFor={`correction-${name}-reason`}>{t("contract.corrections.reason")}</Label>
          <Input
            id={`correction-${name}-reason`}
            className="h-9 w-72"
            maxLength={500}
            required={reasonRequired}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          />
        </div>
        <Button type="submit" size="sm" variant="outline" disabled={disabled}>
          {submit}
        </Button>
      </div>
    </form>
  );
}

/**
 * What was recorded wrongly about a contract piece, corrected by an administrator or a change
 * manager: out of the baseline or back into it, replaced by a later index, detached from a work
 * package, another kind. Each correction is kept with its reason.
 */
export function PieceCorrections({ piece, contract }: { piece: Piece; contract: Contract }) {
  const t = useT();
  const { act, busy, errorAlert } = useAction<CorrectionError>(
    (error) => `contract.corrections.errors.${error}`,
  );
  const withdraw = useServerFn(withdrawPieceFn);
  const putBack = useServerFn(returnPieceFn);
  const replace = useServerFn(replacePieceFn);
  const unlink = useServerFn(unlinkWorkPackageFn);
  const correctKind = useServerFn(correctPieceKindFn);

  const inBaseline = piece.effectiveOn !== null;
  const laterIndexes = contract.pieces.filter(
    (p) => p.id !== piece.id && p.kind === piece.kind && !p.changeOrder && p.effectiveOn !== null,
  );
  const linked = contract.workPackages.filter((wp) => piece.workPackageIds.includes(wp.id));
  const [by, setBy] = useState("");
  const [date, setDate] = useState(today());
  const [workPackageId, setWorkPackageId] = useState("");
  // Detaching the last work package makes the piece common: asked again, with the reason kept.
  const [common, setCommon] = useState<{ workPackageId: string; reason: string } | null>(null);
  const [kind, setKind] = useState<Correctable | "">("");
  const [kindLabel, setKindLabel] = useState("");
  // The external parties that would read the piece under its new kind, waiting for a confirmation.
  const [readers, setReaders] = useState<{
    kind: Correctable;
    kindLabel: string;
    reason: string;
    parties: { id: string; name: string }[];
  } | null>(null);

  const detach = async (target: string, reason: string, confirmCommon: boolean) => {
    setCommon(null);
    const done = await unlink({
      data: { documentId: piece.id, workPackageId: target, reason, confirmCommon },
    });
    if (!done.ok && done.error === "confirmCommon") setCommon({ workPackageId: target, reason });
    return done;
  };
  const changeKind = async (
    to: Correctable,
    label: string,
    reason: string,
    confirmed: { id: string; name: string }[] | null,
  ) => {
    setReaders(null);
    const done = await correctKind({
      data: {
        documentId: piece.id,
        kind: to,
        kindLabel: label,
        reason,
        confirmExternal: confirmed !== null,
        confirmedParties: confirmed?.map((p) => p.id) ?? [],
      },
    });
    if (done.ok && "readers" in done)
      setReaders({ kind: to, kindLabel: label, reason, parties: done.readers });
    return done;
  };

  return (
    <div className="flex flex-col gap-3 py-2 text-sm" data-testid="piece-corrections">
      {/* A confirmation asked for is no failure: its panel speaks, not an error. */}
      {common || readers ? null : errorAlert}
      {inBaseline && (
        <CorrectionForm
          name="withdraw"
          title={t("contract.corrections.withdraw")}
          hint={t("contract.corrections.withdrawHint")}
          submit={t("contract.corrections.withdrawSubmit")}
          disabled={busy}
          onSubmit={(reason) =>
            void act(() => withdraw({ data: { documentId: piece.id, reason } }))
          }
        />
      )}
      {inBaseline && (
        <CorrectionForm
          name="replace"
          title={t("contract.corrections.replace")}
          hint={
            laterIndexes.length === 0
              ? t("contract.corrections.noLaterIndex")
              : t("contract.corrections.replaceHint")
          }
          submit={t("contract.corrections.replaceSubmit")}
          reasonRequired={false}
          disabled={busy || !by}
          onSubmit={(reason) =>
            void act(() => replace({ data: { documentId: piece.id, byDocumentId: by, reason } }))
          }
        >
          <div className="flex flex-col gap-1">
            <Label htmlFor={`replace-by-${piece.id}`}>{t("contract.corrections.replaceBy")}</Label>
            <select
              id={`replace-by-${piece.id}`}
              className={selectClass}
              value={by}
              onChange={(event) => setBy(event.target.value)}
            >
              <option value="">–</option>
              {laterIndexes.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.fileName}
                </option>
              ))}
            </select>
          </div>
        </CorrectionForm>
      )}
      {piece.withdrawn && (
        <CorrectionForm
          name="put-back"
          title={t("contract.corrections.putBack")}
          submit={t("contract.corrections.putBackSubmit")}
          disabled={busy}
          onSubmit={(reason) =>
            void act(() => putBack({ data: { documentId: piece.id, effectiveOn: date, reason } }))
          }
        >
          <div className="flex flex-col gap-1">
            <Label htmlFor={`put-back-on-${piece.id}`}>{t("contract.effectiveOn")}</Label>
            <Input
              id={`put-back-on-${piece.id}`}
              type="date"
              required
              className="h-9 w-auto"
              value={date}
              onChange={(event) => setDate(event.target.value)}
            />
          </div>
        </CorrectionForm>
      )}
      {linked.length > 0 && (
        <CorrectionForm
          name="detach"
          title={t("contract.corrections.detach")}
          hint={t("contract.corrections.detachHint")}
          submit={t("contract.corrections.detachSubmit")}
          disabled={busy || !workPackageId}
          onSubmit={(reason) => void act(() => detach(workPackageId, reason, false))}
        >
          <div className="flex flex-col gap-1">
            <Label htmlFor={`detach-from-${piece.id}`}>
              {t("contract.corrections.detachFrom")}
            </Label>
            <select
              id={`detach-from-${piece.id}`}
              className={selectClass}
              value={workPackageId}
              onChange={(event) => setWorkPackageId(event.target.value)}
            >
              <option value="">–</option>
              {linked.map((wp) => (
                <option key={wp.id} value={wp.id}>
                  {wp.code}
                </option>
              ))}
            </select>
          </div>
        </CorrectionForm>
      )}
      {common && (
        <div role="status" className="flex flex-col gap-2 rounded-lg bg-muted p-2">
          <span>{t("contract.corrections.confirmCommon")}</span>
          <div className="flex gap-2">
            <Button
              size="sm"
              disabled={busy}
              onClick={() => void act(() => detach(common.workPackageId, common.reason, true))}
            >
              {t("contract.corrections.confirmCommonSubmit")}
            </Button>
            <Button size="sm" variant="outline" onClick={() => setCommon(null)}>
              {t("contract.cancel")}
            </Button>
          </div>
        </div>
      )}
      {isCorrectable(piece.kind) && (
        <CorrectionForm
          name="kind"
          title={t("contract.corrections.kind")}
          hint={t("contract.corrections.kindHint")}
          submit={t("contract.corrections.kindSubmit")}
          disabled={busy || !kind || (kind === "other" && !kindLabel.trim())}
          onSubmit={(reason) => {
            if (kind) void act(() => changeKind(kind, kindLabel, reason, null));
          }}
        >
          <div className="flex flex-col gap-1">
            <Label htmlFor={`kind-of-${piece.id}`}>{t("contract.kind")}</Label>
            <select
              id={`kind-of-${piece.id}`}
              className={selectClass}
              value={kind}
              onChange={(event) => setKind(event.target.value as Correctable | "")}
            >
              <option value="">–</option>
              {CORRECTABLE_KINDS.filter((k) => k !== piece.kind || k === "other").map((k) => (
                <option key={k} value={k}>
                  {t(`pieceKinds.${k}`)}
                </option>
              ))}
            </select>
          </div>
          {piece.again && (
            // R134: the kind proposed again, taken into the form only when the person asks; the
            // correction still needs its reason and the person's submit.
            <div className="flex flex-col gap-1" data-testid="piece-again">
              <span>
                {piece.again.kind && (
                  <span className="font-medium">
                    <PieceKindLabel kind={piece.again.kind} label={piece.again.kindLabel} /> ·{" "}
                  </span>
                )}
                <AgainOrigin again={piece.again} />
              </span>
              {piece.again.kind &&
                isCorrectable(piece.again.kind) &&
                piece.again.kind !== "other" && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => setKind(piece.again?.kind as Correctable)}
                  >
                    {t("contract.corrections.againUse")}
                  </Button>
                )}
            </div>
          )}
          {kind === "other" && (
            <div className="flex flex-col gap-1">
              <Label htmlFor={`kind-label-${piece.id}`}>
                {t("contract.corrections.kindLabel")}
              </Label>
              <Input
                id={`kind-label-${piece.id}`}
                className="h-9 w-44"
                maxLength={100}
                required
                value={kindLabel}
                onChange={(event) => setKindLabel(event.target.value)}
              />
            </div>
          )}
        </CorrectionForm>
      )}
      {readers && (
        <div role="status" className="flex flex-col gap-2 rounded-lg bg-muted p-2">
          <span>
            {t("contract.corrections.kindExposure", {
              parties: readers.parties.map((p) => p.name).join(", "),
            })}{" "}
            <span className="font-medium">
              <PieceKindLabel
                kind={readers.kind}
                label={readers.kindLabel}
                fileName={piece.fileName}
              />{" "}
              {piece.fileName}
            </span>
          </span>
          <div className="flex gap-2">
            <Button
              size="sm"
              disabled={busy}
              onClick={() =>
                void act(() =>
                  changeKind(readers.kind, readers.kindLabel, readers.reason, readers.parties),
                )
              }
            >
              {t("contract.corrections.kindExposureConfirm")}
            </Button>
            <Button size="sm" variant="outline" onClick={() => setReaders(null)}>
              {t("contract.cancel")}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

/** The trade of a work package, corrected with its reason by an administrator or change manager. */
export function TradeCorrection({
  workPackage,
  onDone,
}: {
  workPackage: Contract["workPackages"][number];
  onDone: () => void;
}) {
  const t = useT();
  const { run, busy, errorAlert } = useAction<CorrectionError>(
    (error) => `contract.corrections.errors.${error}`,
  );
  const correct = useServerFn(correctTradeFn);
  const [trade, setTrade] = useState<Trade | "">("");
  // Accounts limited to the domain of the new trade would read the work package: asked again,
  // with the trade and the reason kept.
  const [readers, setReaders] = useState<{ trade: Trade; reason: string } | null>(null);
  const change = async (to: Trade, reason: string, confirmReaders: boolean) => {
    setReaders(null);
    const done = await correct({
      data: { workPackageId: workPackage.id, trade: to, reason, confirmReaders },
    });
    if (!done.ok && done.error === "confirmReaders") setReaders({ trade: to, reason });
    return done;
  };
  return (
    <div className="flex flex-col gap-2 text-sm">
      {readers ? null : errorAlert}
      {readers && (
        <div
          role="status"
          className="flex flex-col gap-2 rounded-lg bg-muted p-2"
          data-testid="confirm-trade-readers"
        >
          <span>
            {t("contract.corrections.confirmReaders", { trade: t(`trades.${readers.trade}`) })}
          </span>
          <div className="flex gap-2">
            <Button
              size="sm"
              disabled={busy}
              onClick={async () => {
                if (await run(() => change(readers.trade, readers.reason, true))) onDone();
              }}
            >
              {t("contract.corrections.confirmReadersSubmit")}
            </Button>
            <Button size="sm" variant="outline" onClick={() => setReaders(null)}>
              {t("contract.cancel")}
            </Button>
          </div>
        </div>
      )}
      <CorrectionForm
        name="trade"
        title={t("contract.corrections.trade", { code: workPackage.code })}
        hint={t("contract.corrections.tradeHint")}
        submit={t("contract.corrections.tradeSubmit")}
        disabled={busy || !trade}
        onSubmit={async (reason) => {
          if (trade && (await run(() => change(trade, reason, false)))) onDone();
        }}
      >
        <div className="flex flex-col gap-1">
          <Label htmlFor={`trade-of-${workPackage.id}`}>{t("contract.trade")}</Label>
          <select
            id={`trade-of-${workPackage.id}`}
            className={selectClass}
            value={trade}
            onChange={(event) => setTrade(event.target.value as Trade | "")}
          >
            <option value="">–</option>
            {TRADES.filter((x) => x !== workPackage.trade).map((x) => (
              <option key={x} value={x}>
                {t(`trades.${x}`)}
              </option>
            ))}
          </select>
        </div>
        <Button type="button" size="sm" variant="ghost" onClick={onDone}>
          {t("contract.cancel")}
        </Button>
      </CorrectionForm>
    </div>
  );
}
