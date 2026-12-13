import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useId, useState } from "react";
import { FeedbackButton } from "@/components/feedback/FeedbackButton";
import { AgainOrigin, ProposeAgain } from "@/components/project/ProposeAgain";
import { SourceButton } from "@/components/source/SourceViewer";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { type MessageKey, useT } from "@/i18n";
import { type PieceKind as Kind, PIECE_KINDS } from "@/lib/contract/kinds";
import { planIntake, type RowState } from "@/lib/intake/classify";
import { confirmIntakeFn, type getIntake } from "@/lib/intake/intake";
import { isJunk } from "@/lib/intake/junk";
import { type BatchReport, DROP_LIMITS } from "@/lib/upload/limits";
import { cleanPath } from "@/lib/upload/paths";
import { type Progress, sendBatch, sha256Hex, type Transport } from "@/lib/upload/sender";
import { advanceUploadFn, closeFileFn, openDropFn, putPartFn } from "@/lib/upload/upload";
import { COLUMNS } from "./SpecificationPanel";

type Intake = NonNullable<Awaited<ReturnType<typeof getIntake>>["batch"]>;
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
  /** The proposal made again (R134) this draft took its kind from, if any. */
  from: string | null;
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
/** Each row's proposal as a draft, kept when it is confirmable as proposed. */
function draftsFor(rows: Row[]) {
  const initial = new Map<string, Draft>(
    rows.map((r) => [
      r.id,
      {
        keep: false,
        kind: (r.kind ?? "") as Kind | "",
        kindLabel: r.kindLabel ?? "",
        workPackageIds: r.workPackageIds,
        ...workbookDefaults(r),
        from: null,
      },
    ]),
  );
  const states = plan(rows, initial);
  for (const r of rows) {
    const draft = initial.get(r.id) as Draft;
    draft.keep = confirmable(r, draft, states.get(r.id));
  }
  return initial;
}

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

/** Rows of the confirmation table shown at once; a batch of thousands is read in pages. */
const PAGE_ROWS = 100;
/** Files confirmed per call (R8's confirmation takes 300 at most). */
const CONFIRM_CHUNK = 300;

class Refused extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

/** Unwraps a server function's answer, turning a refusal into an error the panel names. */
function ok<T extends { ok: boolean }>(answer: T): Extract<T, { ok: true }> {
  if (!answer.ok) throw new Refused((answer as unknown as { error: string }).error);
  return answer as Extract<T, { ok: true }>;
}

const megabytes = (bytes: number) => Math.round(bytes / (1024 * 1024));

/** The message of a refused or stopped drop. */
function dropError(error: unknown): MessageKey {
  if (error instanceof Refused) {
    if (error.code === "overLimits") return "import.errors.dropTooLarge";
    if (error.code === "forbidden") return "import.errors.forbidden";
    if (error.code === "closed") return "intake.upload.closed";
  }
  return "intake.upload.stopped";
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
  const open = useServerFn(openDropFn);
  const put = useServerFn(putPartFn);
  const close = useServerFn(closeFileFn);
  const advance = useServerFn(advanceUploadFn);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<MessageKey | null>(null);
  const [progress, setProgress] = useState<
    Progress | { stage: "reading"; done: number; files: number } | null
  >(null);
  const [report, setReport] = useState<BatchReport | null>(null);

  // R125: the drop is declared, then sent file by file in parts of 8 MiB, under the proxy's
  // request limit; the server classifies it in slices.
  const transport: Transport = {
    open: async (files) => ok(await open({ data: { projectId, files } })),
    put: async (batchId, ordinal, partNo, bytes) => {
      const data = new FormData();
      data.set("batchId", batchId);
      data.set("ordinal", String(ordinal));
      data.set("partNo", String(partNo));
      data.set(
        "part",
        bytes instanceof Blob ? bytes : new Blob([bytes as Uint8Array<ArrayBuffer>]),
      );
      ok(await put({ data }));
    },
    close: async (batchId, ordinal) => ok(await close({ data: { batchId, ordinal } })).refusal,
    advance: async (batchId) => ok(await advance({ data: { batchId } })).report,
  };

  const run = async (work: () => Promise<BatchReport>) => {
    setPending(true);
    setError(null);
    setReport(null);
    try {
      setReport(await work());
    } catch (failure) {
      setError(dropError(failure));
    } finally {
      setProgress(null);
      setPending(false);
      await router.invalidate();
    }
  };

  const drop = async (files: File[]) => {
    if (files.length === 0) return;
    // R8's limits from the files' sizes, before a byte is read: a drop above them is refused at
    // once instead of being hashed whole in the browser.
    const kept = files.filter((f) => !isJunk(cleanPath(f.webkitRelativePath || f.name)));
    if (
      kept.length > DROP_LIMITS.maxFiles ||
      kept.reduce((n, f) => n + f.size, 0) > DROP_LIMITS.maxTotalBytes
    ) {
      setReport(null);
      setError("import.errors.dropTooLarge");
      return;
    }
    await run(async () => {
      const sources = [];
      for (const [i, file] of files.entries()) {
        setProgress({ stage: "reading", done: i, files: files.length });
        sources.push({
          path: file.webkitRelativePath || file.name,
          size: file.size,
          sha256: await sha256Hex(await file.arrayBuffer()),
          read: async (start: number, end: number) => file.slice(start, end),
        });
      }
      return sendBatch(sources, transport, setProgress);
    });
  };

  /** Every file of an open drop is received: only its classification is left. */
  const resume = async (batchId: string) => {
    await run(async () => {
      let last = await transport.advance(batchId);
      setProgress({ stage: "classifying", staged: last.staged, files: last.declaredFiles });
      while (!last.complete) {
        const next = await transport.advance(batchId);
        setProgress({ stage: "classifying", staged: next.staged, files: next.declaredFiles });
        if (next.staged === last.staged) break;
        last = next;
      }
      return last;
    });
  };

  const openDrop = intake.openDrop;
  // The gaps of the drop just sent, else those the server holds for the batch shown.
  const gaps = report?.gaps ?? intake.upload?.gaps ?? [];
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
          <span
            role="status"
            className="h-9 text-sm text-muted-foreground"
            data-testid="intake-progress"
          >
            {progress?.stage === "sending"
              ? t("intake.upload.sending", {
                  sent: megabytes(progress.sentBytes),
                  total: megabytes(progress.totalBytes),
                })
              : progress?.stage === "classifying"
                ? t("intake.upload.classifying", { staged: progress.staged, files: progress.files })
                : progress?.stage === "reading"
                  ? t("intake.upload.reading", { done: progress.done, files: progress.files })
                  : t("intake.reading")}
          </span>
        )}
      </div>
      {error && (
        <Alert variant="destructive" role="status">
          <AlertDescription>{t(error)}</AlertDescription>
        </Alert>
      )}
      {openDrop && !pending && (
        <Alert role="status" data-testid="intake-open-drop">
          <AlertDescription className="flex flex-wrap items-center gap-3">
            <span>
              {t("intake.upload.unfinished", {
                received: openDrop.report.received + openDrop.report.known,
                files: openDrop.report.declaredFiles,
                staged: openDrop.report.staged,
              })}{" "}
              {openDrop.report.notReceived > 0 ? t("intake.upload.resumeHint") : null}
            </span>
            {openDrop.report.notReceived === 0 && (
              <Button type="button" size="sm" onClick={() => void resume(openDrop.report.batchId)}>
                {t("intake.upload.resume")}
              </Button>
            )}
          </AlertDescription>
        </Alert>
      )}
      {intake.upload && !intake.upload.complete && !intake.upload.purged && (
        <Alert role="status" data-testid="intake-sending">
          <AlertDescription>
            {t("intake.upload.fromProgram", {
              staged: intake.upload.staged,
              files: intake.upload.declaredFiles,
            })}
          </AlertDescription>
        </Alert>
      )}
      {intake.upload?.tokenName && (
        <p className="text-sm text-muted-foreground" data-testid="intake-api-origin">
          {t("intake.upload.throughApi", { token: intake.upload.tokenName })}
        </p>
      )}
      {gaps.length > 0 && (
        <Alert variant="destructive" role="status" data-testid="intake-gaps">
          <AlertDescription className="flex flex-col gap-1">
            <span>{t.plural("intake.upload.gaps", gaps.length)}</span>
            <ul className="list-disc pl-5">
              {gaps.map((gap) => (
                <li key={gap.ordinal} className="break-all">
                  {gap.path} — {t(`intake.upload.gap.${gap.reason}`)}
                </li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      )}
      {intake.batch && (
        <Confirmation
          key={intake.batch.batchId}
          projectId={projectId}
          intake={intake.batch}
          workPackages={workPackages}
        />
      )}
    </div>
  );
}

/** The confirmation table of R8, in pages, confirmed in chunks. */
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
  const [stored, setDrafts] = useState(() => draftsFor(rows));
  // R127: a batch sent by a program stages more rows while this table is shown; each new row
  // gets its proposal as a draft, the person's edits of the others kept.
  const missing = rows.filter((r) => !stored.has(r.id));
  let drafts = missing.length > 0 ? new Map([...stored, ...draftsFor(missing)]) : stored;
  // R134: a file nothing classified takes the kind proposed again as its draft, left unticked: a
  // person ticks it to confirm it. A later proposal replaces a draft taken from an earlier one
  // that nobody ticked or edited; a kind the person chose or ticked stays.
  const proposedAgain = rows.filter((r) => {
    const d = drafts.get(r.id);
    return (
      r.again?.kind && d && d.from !== r.again.id && (d.kind === "" || (d.from !== null && !d.keep))
    );
  });
  if (proposedAgain.length > 0) {
    drafts = new Map(drafts);
    for (const r of proposedAgain) {
      const again = r.again as NonNullable<Row["again"]>;
      drafts.set(r.id, {
        ...(drafts.get(r.id) as Draft),
        kind: again.kind as Kind,
        kindLabel: again.kindLabel ?? "",
        from: again.id,
        keep: false,
      });
    }
  }
  if (drafts !== stored) setDrafts(drafts);
  const [effectiveOn, setEffectiveOn] = useState("");
  const [outcomes, setOutcomes] = useState<Outcomes | null>(null);
  const [pending, setPending] = useState(false);
  const [page, setPage] = useState(0);
  const states = plan(rows, drafts);
  const draftOf = (row: Row) => drafts.get(row.id) as Draft;
  // A kind or label a person edits is theirs: it no longer comes from a proposal made again.
  const update = (row: Row, change: Partial<Draft>) =>
    setDrafts(
      new Map(drafts).set(row.id, {
        ...draftOf(row),
        ...change,
        ...("kind" in change || "kindLabel" in change ? { from: null } : {}),
      }),
    );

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

  const pages = Math.max(1, Math.ceil(ordered.length / PAGE_ROWS));
  // Rows confirmed or filtered away may leave fewer pages than the one shown: the last one stands.
  const current = Math.min(page, pages - 1);
  const shown = ordered.slice(current * PAGE_ROWS, (current + 1) * PAGE_ROWS);

  const submit = async () => {
    const sent = new Set(selected.map((r) => r.id));
    const items = selected.map((row) => {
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
    });
    // In pages of 300 (R126): the pieces in force first, so that an earlier index finds the later
    // one it is superseded by already imported.
    items.sort((a, b) => Number(Boolean(a.supersededBy)) - Number(Boolean(b.supersededBy)));
    setPending(true);
    try {
      const result: Outcomes = [];
      for (let i = 0; i < items.length; i += CONFIRM_CHUNK)
        result.push(
          ...(await confirm({
            data: {
              projectId,
              effectiveOn: effectiveOn || null,
              items: items.slice(i, i + CONFIRM_CHUNK),
            },
          })),
        );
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
      {count((s) => s.problem === "unclassified") > 0 && (
        <ProposeAgain
          projectId={projectId}
          target={{ kind: "staged", batchId: intake.batchId }}
          label={t("intake.again.staged")}
        />
      )}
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
            {shown.map((row) => {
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
                      {row.pattern && draft.kind === row.kind && (
                        <span
                          className="text-xs text-muted-foreground"
                          data-testid="intake-pattern"
                        >
                          {t("intake.patternOrigin", {
                            token: row.pattern.token,
                            position: row.pattern.position + 1,
                          })}
                        </span>
                      )}
                      {row.again && (!row.again.kind || draft.from === row.again.id) && (
                        <AgainOrigin again={row.again} />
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
      {pages > 1 && (
        <nav className="flex items-center gap-3 text-sm" aria-label={t("intake.upload.pages")}>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={current === 0}
            onClick={() => setPage(current - 1)}
          >
            {t("intake.upload.previousPage")}
          </Button>
          <span data-testid="intake-page">
            {t("intake.upload.page", { page: current + 1, pages })}
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={current >= pages - 1}
            onClick={() => setPage(current + 1)}
          >
            {t("intake.upload.nextPage")}
          </Button>
        </nav>
      )}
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
