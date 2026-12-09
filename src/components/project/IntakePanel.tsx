import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useId, useState } from "react";
import { FeedbackButton } from "@/components/feedback/FeedbackButton";
import { SourceButton } from "@/components/source/SourceViewer";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { type MessageKey, useT } from "@/i18n";
import { type PieceKind as Kind, PIECE_KINDS } from "@/lib/contract/kinds";
import { planIntake, type RowState } from "@/lib/intake/classify";
import { confirmIntakeFn, type getIntake, stageIntake } from "@/lib/intake/intake";
import { COLUMNS } from "./SpecificationPanel";

type Intake = NonNullable<Awaited<ReturnType<typeof getIntake>>>;
type Row = Intake["rows"][number];
type Outcomes = Awaited<ReturnType<typeof confirmIntakeFn>>;
type Draft = {
  keep: boolean;
  kind: Kind | "";
  kindLabel: string;
  workPackageIds: string[];
  sheet: string;
  headerRow: number;
  designation: string;
};

const selectClass = "h-8 rounded-md border bg-background px-1 text-sm";
const letter = (column: number) => String.fromCharCode(65 + column);

/** Proposed sheet, header row and designation column of a workbook, from its first rows. */
function workbookDefaults(row: Row, sheetName?: string) {
  const sheets = row.sheets ?? [];
  const designationAt = (rows: string[][]) =>
    rows.findIndex((cells) => cells.some((c) => COLUMNS.designation.test(c)));
  const sheet =
    sheets.find((s) => s.name === sheetName) ??
    sheets.find((s) => designationAt(s.rows) >= 0) ??
    sheets[0];
  const rows = sheet?.rows ?? [];
  const found = designationAt(rows);
  const header =
    found >= 0
      ? found
      : Math.max(
          0,
          rows.findIndex((cells) => cells.some(Boolean)),
        );
  const column = (rows[header] ?? []).findIndex((c) => COLUMNS.designation.test(c));
  return {
    sheet: sheet?.name ?? "",
    headerRow: header + 1,
    designation: column >= 0 ? letter(column) : "",
  };
}

/** Rows to plan: a piece already in the project counts as a duplicate, never imported again. */
function plan(rows: Row[], drafts: Map<string, Draft>) {
  return planIntake(
    rows.map((r) => ({
      id: r.id,
      path: r.path,
      sha256: r.imported === "before" ? `imported:${r.sha256}` : r.sha256,
      readError: r.readError,
      kind: (drafts.get(r.id)?.kind || null) as Kind | null,
      index: r.index,
      datedOn: r.datedOn,
    })),
  );
}

function confirmable(row: Row, draft: Draft, state: RowState | undefined) {
  return Boolean(
    draft.kind &&
      !row.imported &&
      !state?.duplicateOf &&
      !state?.problem &&
      (draft.kind !== "other" || draft.kindLabel.trim()) &&
      (draft.kind !== "dpgf" || !row.sheets || draft.designation),
  );
}

/** The drop zone: several files, a folder or a .zip, staged as soon as they are chosen. */
export function IntakePanel({
  projectId,
  intake,
  workPackages,
}: {
  projectId: string;
  intake: Awaited<ReturnType<typeof getIntake>>;
  workPackages: { id: string; code: string }[];
}) {
  const t = useT();
  const id = useId();
  const router = useRouter();
  const stage = useServerFn(stageIntake);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<MessageKey | null>(null);

  const drop = async (files: File[]) => {
    if (files.length === 0) return;
    const data = new FormData();
    data.set("projectId", projectId);
    for (const file of files) {
      data.append("file", file);
      data.append("path", file.webkitRelativePath || file.name);
    }
    setPending(true);
    setError(null);
    try {
      const result = await stage({ data });
      if (!result.ok) setError(`import.errors.${result.error}`);
      await router.invalidate();
    } finally {
      setPending(false);
    }
  };

  return (
    <div className="flex flex-col gap-3">
      {/* biome-ignore lint/a11y/noStaticElementInteractions: the inputs inside are the accessible path; dropping is a shortcut. */}
      <div
        className="flex flex-wrap items-end gap-3 rounded-md border border-dashed p-4"
        onDragOver={(event) => event.preventDefault()}
        onDrop={(event) => {
          event.preventDefault();
          void drop([...event.dataTransfer.files]);
        }}
      >
        <div className="flex flex-col gap-2">
          <Label htmlFor={`${id}-files`}>{t("intake.files")}</Label>
          <Input
            id={`${id}-files`}
            type="file"
            multiple
            accept=".pdf,.docx,.xlsx,.zip"
            disabled={pending}
            onChange={(event) => void drop([...(event.target.files ?? [])])}
          />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor={`${id}-folder`}>{t("intake.folder")}</Label>
          <Input
            id={`${id}-folder`}
            type="file"
            disabled={pending}
            ref={(input) => input?.setAttribute("webkitdirectory", "")}
            onChange={(event) => void drop([...(event.target.files ?? [])])}
          />
        </div>
        {pending && (
          <span role="status" className="h-9 text-sm text-muted-foreground">
            {t("intake.reading")}
          </span>
        )}
      </div>
      {error && (
        <Alert variant="destructive" role="status">
          <AlertDescription>{t(error)}</AlertDescription>
        </Alert>
      )}
      {intake && (
        <Confirmation
          key={intake.batchId}
          projectId={projectId}
          intake={intake}
          workPackages={workPackages}
        />
      )}
    </div>
  );
}

function Confirmation({
  projectId,
  intake,
  workPackages,
}: {
  projectId: string;
  intake: Intake;
  workPackages: { id: string; code: string }[];
}) {
  const t = useT();
  const router = useRouter();
  const confirm = useServerFn(confirmIntakeFn);
  // Files confirmed from this drop are in the contract documents below; the rest stays listed.
  const rows = intake.rows.filter((r) => r.imported !== "confirmed");
  const [drafts, setDrafts] = useState(() => {
    const initial = new Map<string, Draft>(
      rows.map((r) => [
        r.id,
        {
          keep: false,
          kind: (r.kind ?? "") as Kind | "",
          kindLabel: r.kindLabel ?? "",
          workPackageIds: r.workPackageIds,
          ...workbookDefaults(r),
        },
      ]),
    );
    const states = plan(rows, initial);
    for (const r of rows) {
      const draft = initial.get(r.id) as Draft;
      draft.keep = confirmable(r, draft, states.get(r.id));
    }
    return initial;
  });
  const [effectiveOn, setEffectiveOn] = useState("");
  const [outcomes, setOutcomes] = useState<Outcomes | null>(null);
  const [pending, setPending] = useState(false);
  const states = plan(rows, drafts);
  const draftOf = (row: Row) => drafts.get(row.id) as Draft;
  const update = (row: Row, change: Partial<Draft>) =>
    setDrafts(new Map(drafts).set(row.id, { ...draftOf(row), ...change }));

  // Two indices of one piece are shown together: the earlier ones right after the latest.
  const ordered = rows.flatMap((row) =>
    states.get(row.id)?.supersededBy
      ? []
      : [row, ...rows.filter((r) => states.get(r.id)?.supersededBy === row.id)],
  );
  const count = (test: (s: RowState, r: Row) => boolean) =>
    rows.filter((r) => test(states.get(r.id) as RowState, r)).length;
  const selected = rows.filter(
    (r) => draftOf(r).keep && confirmable(r, draftOf(r), states.get(r.id)),
  );
  const outcomeOf = new Map((outcomes ?? []).map((o) => [o.id, o]));

  const submit = async () => {
    const sent = new Set(selected.map((r) => r.id));
    setPending(true);
    try {
      const result = await confirm({
        data: {
          projectId,
          effectiveOn: effectiveOn || null,
          items: selected.map((row) => {
            const draft = draftOf(row);
            const header =
              row.sheets?.find((s) => s.name === draft.sheet)?.rows[draft.headerRow - 1] ?? [];
            const find = (column: "unit" | "quantity") => {
              const at = header.findIndex((c) => COLUMNS[column].test(c));
              return at >= 0 ? letter(at) : null;
            };
            const later = states.get(row.id)?.supersededBy;
            return {
              id: row.id,
              kind: draft.kind as Kind,
              kindLabel: draft.kind === "other" ? draft.kindLabel : null,
              workPackageIds: draft.workPackageIds,
              supersededBy: later && sent.has(later) ? later : null,
              dpgf:
                draft.kind === "dpgf" && row.sheets
                  ? {
                      sheet: draft.sheet,
                      headerRow: draft.headerRow,
                      mapping: {
                        designation: draft.designation,
                        unit: find("unit"),
                        quantity: find("quantity"),
                      },
                    }
                  : null,
            };
          }),
        },
      });
      setOutcomes(result);
      await router.invalidate();
    } finally {
      setPending(false);
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-muted-foreground" data-testid="intake-counts">
        {t("intake.counts", {
          files: rows.length,
          duplicates: count((s, r) => Boolean(s.duplicateOf || r.imported)),
          superseded: count((s) => Boolean(s.supersededBy)),
          unreadable: count((s) => s.problem === "unreadable"),
          unclassified: count((s) => s.problem === "unclassified"),
        })}
      </p>
      <div className="overflow-x-auto rounded-md border">
        <table className="w-full text-sm" aria-label={t("intake.table")}>
          <thead className="border-b bg-muted/40 text-left">
            <tr>
              <th className="px-2 py-2 font-medium">
                <span className="sr-only">{t("intake.columns.keep")}</span>
              </th>
              <th className="px-2 py-2 font-medium">{t("intake.columns.file")}</th>
              <th className="px-2 py-2 font-medium">{t("intake.columns.kind")}</th>
              {workPackages.length > 0 && (
                <th className="px-2 py-2 font-medium">{t("intake.columns.workPackages")}</th>
              )}
              <th className="px-2 py-2 font-medium">{t("intake.columns.index")}</th>
              <th className="px-2 py-2 font-medium">{t("intake.columns.date")}</th>
              <th className="px-2 py-2 font-medium">{t("intake.columns.status")}</th>
            </tr>
          </thead>
          <tbody>
            {ordered.map((row) => {
              const draft = draftOf(row);
              const state = states.get(row.id) as RowState;
              const ok = confirmable(row, draft, state);
              const outcome = outcomeOf.get(row.id);
              const later = state.supersededBy
                ? rows.find((r) => r.id === state.supersededBy)
                : null;
              const sheet = row.sheets?.find((s) => s.name === draft.sheet);
              return (
                <tr key={row.id} className="border-t align-top">
                  <td className="px-2 py-2">
                    <input
                      type="checkbox"
                      aria-label={t("intake.keep", { file: row.path })}
                      checked={draft.keep && ok}
                      disabled={!ok}
                      onChange={(event) => update(row, { keep: event.target.checked })}
                    />
                  </td>
                  <td className="px-2 py-2 break-all">
                    <span className="flex items-start gap-2">
                      {row.path}
                      {!row.readError && <SourceButton source={{ intakeFileId: row.id }} />}
                    </span>
                  </td>
                  <td className="px-2 py-2">
                    <div className="flex flex-col gap-1">
                      <select
                        aria-label={t("intake.kindOf", { file: row.path })}
                        className={selectClass}
                        value={draft.kind}
                        onChange={(event) =>
                          update(row, { kind: event.target.value as Kind | "", keep: true })
                        }
                      >
                        <option value="">{t("intake.status.unclassified")}</option>
                        {PIECE_KINDS.map((k) => (
                          <option key={k} value={k}>
                            {t(`pieceKinds.${k}`)}
                          </option>
                        ))}
                      </select>
                      {draft.kind === "other" && (
                        <Input
                          aria-label={t("intake.labelOf", { file: row.path })}
                          className="h-8"
                          maxLength={200}
                          value={draft.kindLabel}
                          onChange={(event) => update(row, { kindLabel: event.target.value })}
                        />
                      )}
                      {draft.kind === "dpgf" && row.sheets && (
                        <div className="flex flex-wrap gap-1">
                          <select
                            aria-label={t("intake.sheet")}
                            className={selectClass}
                            value={draft.sheet}
                            onChange={(event) =>
                              update(row, workbookDefaults(row, event.target.value))
                            }
                          >
                            {row.sheets.map((s) => (
                              <option key={s.name} value={s.name}>
                                {s.name}
                              </option>
                            ))}
                          </select>
                          <select
                            aria-label={t("intake.headerRow")}
                            className={selectClass}
                            value={draft.headerRow}
                            onChange={(event) =>
                              update(row, { headerRow: Number(event.target.value) })
                            }
                          >
                            {(sheet?.rows ?? []).map((cells, i) => (
                              // biome-ignore lint/suspicious/noArrayIndexKey: the row number is the identity of a row of a fixed preview.
                              <option key={i} value={i + 1}>
                                {i + 1} — {cells.filter(Boolean).join(" · ").slice(0, 40)}
                              </option>
                            ))}
                          </select>
                          <select
                            aria-label={t("intake.designation")}
                            className={selectClass}
                            value={draft.designation}
                            onChange={(event) => update(row, { designation: event.target.value })}
                          >
                            <option value="">{t("specification.columns.none")}</option>
                            {(sheet?.rows[draft.headerRow - 1] ?? []).map((cell, i) =>
                              cell ? (
                                <option key={letter(i)} value={letter(i)}>
                                  {letter(i)} — {cell}
                                </option>
                              ) : null,
                            )}
                          </select>
                        </div>
                      )}
                    </div>
                  </td>
                  {workPackages.length > 0 && (
                    <td className="px-2 py-2">
                      <div className="flex flex-wrap gap-2">
                        {workPackages.map((wp) => (
                          <label key={wp.id} className="flex items-center gap-1">
                            <input
                              type="checkbox"
                              checked={draft.workPackageIds.includes(wp.id)}
                              onChange={(event) =>
                                update(row, {
                                  workPackageIds: event.target.checked
                                    ? [...draft.workPackageIds, wp.id]
                                    : draft.workPackageIds.filter((w) => w !== wp.id),
                                })
                              }
                            />
                            {wp.code}
                          </label>
                        ))}
                      </div>
                    </td>
                  )}
                  <td className="px-2 py-2">{row.index ?? "–"}</td>
                  <td className="px-2 py-2 whitespace-nowrap">{row.datedOn ?? "–"}</td>
                  <td className="px-2 py-2" data-testid="intake-status">
                    <div className="flex flex-col items-start gap-1">
                      {row.imported === "before" && (
                        <Badge variant="secondary">{t("intake.status.imported")}</Badge>
                      )}
                      {state.duplicateOf && (
                        <Badge variant="secondary">{t("intake.status.duplicate")}</Badge>
                      )}
                      {later && (
                        <Badge variant="secondary">
                          {t("intake.status.superseded", { index: later.index ?? "" })}
                        </Badge>
                      )}
                      {state.mayBeUnread && !state.problem && (
                        <Badge variant="outline" title={t("intake.mayBeUnreadHint")}>
                          {t("intake.status.mayBeUnread")}
                        </Badge>
                      )}
                      {outcome?.ok && outcome.unread && (
                        <Badge variant="outline" data-testid="intake-unread">
                          {t("intake.status.unread")}
                        </Badge>
                      )}
                      {state.problem && (
                        <Badge
                          variant="destructive"
                          title={
                            row.readError
                              ? t(`import.errors.${row.readError}` as MessageKey)
                              : undefined
                          }
                        >
                          {t(`intake.status.${state.problem}`)}
                        </Badge>
                      )}
                      {row.indicative && draft.kind === row.kind && (
                        <>
                          <span className="text-xs text-muted-foreground">
                            {t("validation.featureIndicative")}
                          </span>
                          <FeedbackButton kind="intake_file" subjectId={row.id} />
                        </>
                      )}
                      {outcome && !outcome.ok && (
                        <span role="alert" className="text-xs text-destructive">
                          {outcome.error === "expired" ||
                          outcome.error === "laterIndexMissing" ||
                          outcome.error === "interrupted"
                            ? t(`intake.${outcome.error}`)
                            : t(`import.errors.${outcome.error ?? "unsupportedFormat"}`)}
                        </span>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex flex-col gap-2">
          <Label htmlFor="intake-on">{t("specification.effectiveOn")}</Label>
          <Input
            id="intake-on"
            type="date"
            className="w-auto"
            value={effectiveOn}
            onChange={(event) => setEffectiveOn(event.target.value)}
          />
        </div>
        <Button
          type="button"
          disabled={pending || selected.length === 0}
          onClick={() => void submit()}
        >
          {t.plural("intake.confirm", selected.length)}
        </Button>
        {outcomes && (
          <span role="status" className="h-9 text-sm text-muted-foreground">
            {t("intake.result", {
              imported: outcomes.filter((o) => o.ok).length,
              failed: outcomes.filter((o) => !o.ok).length,
            })}
          </span>
        )}
      </div>
      {/* A file interrupted after it was stored leaves the list on reload: named here. */}
      {outcomes
        ?.filter((o) => o.error === "interrupted")
        .map((o) => (
          <span key={o.id} role="alert" className="text-sm text-destructive">
            {t("intake.interruptedFile", { file: o.fileName ?? "" })}
          </span>
        ))}
    </div>
  );
}
