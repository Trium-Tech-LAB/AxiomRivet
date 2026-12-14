import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useId, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { type MessageKey, useDateFormat, useT } from "@/i18n";
import type {
  ExaminedFile,
  PickedUpload,
  TenderDecision,
  TenderOutcome,
  TenderUpload,
} from "@/lib/tender/import.server";
import {
  TENDER_KINDS,
  TENDER_PIECE_KINDS,
  TENDER_STANDINGS,
  type TenderKind,
  type TenderPieceKind,
  type TenderStanding,
} from "@/lib/tender/kinds";
import {
  examineTenderDropFn,
  examineTenderUploadsFn,
  importTenderDropFn,
  importTenderUploadsFn,
} from "@/lib/tender/tender";

/** R137: files sent through the API are examined this many at a time (the server's own cap). */
const UPLOADS_AT_ONCE = 20;
/** And this many bytes at a time: R8's volume of a drop, which the server checks again. */
const UPLOAD_BYTES_AT_ONCE = 250 * 1024 * 1024;

const keyOf = (u: { batchId: string; ordinal: number }) => `${u.batchId}/${u.ordinal}`;

/**
 * The first files of the list that fit together in one examination. Decisions are keyed by path,
 * so two files of the same path (two versions sent in two batches) are never examined together.
 */
function firstThatFit(uploads: TenderUpload[]) {
  const chosen = new Set<string>();
  const paths = new Set<string>();
  let bytes = 0;
  for (const u of uploads) {
    if (chosen.size >= UPLOADS_AT_ONCE) break;
    if (bytes + u.size > UPLOAD_BYTES_AT_ONCE || paths.has(u.path)) continue;
    bytes += u.size;
    chosen.add(keyOf(u));
    paths.add(u.path);
  }
  return chosen;
}

const COLUMN_NAMES = ["designation", "article", "unit", "quantity", "price"] as const;
type ColumnName = (typeof COLUMN_NAMES)[number];
/** Titles a header cell is recognised by; the person corrects any of them. */
const TITLES: Record<ColumnName, RegExp> = {
  designation: /d[ée]signation|libell[ée]|description/i,
  article: /^n°|^art|^item|^poste|^r[ée]f/i,
  unit: /^unit[ée]?$|^u$/i,
  quantity: /quantit[éey]|qt[éey]/i,
  price: /prix|^p\.?\s?u\.?|price|rate|d[ée]bours/i,
};

type Draft = {
  keep: boolean;
  kind: TenderKind | "";
  kindLabel: string;
  pieceKind: TenderPieceKind | "";
  standing: TenderStanding | "";
  workPackageIds: string[];
  sheet: string;
  headerRow: number;
} & Record<ColumnName, string>;

const selectClass = "h-8 max-w-56 rounded-md border bg-background px-1 text-sm";
const letter = (column: number) => String.fromCharCode(65 + column);
const TENDER_ERRORS = new Set([
  "forbidden",
  "mappingRequired",
  "alreadyInTender",
  "notStored",
  "notInDrop",
  "samePathTwice",
]);
const errorKey = (code: string) =>
  (TENDER_ERRORS.has(code) ? `tender.errors.${code}` : `import.errors.${code}`) as MessageKey;

/** Proposed sheet, header row and columns of a workbook, from its first rows. */
function workbookDefaults(file: ExaminedFile, sheetName?: string) {
  const sheets = file.sheets ?? [];
  const designationAt = (rows: string[][]) =>
    rows.findIndex((cells) => cells.some((c) => TITLES.designation.test(c)));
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
  return { sheet: sheet?.name ?? "", headerRow: header + 1, ...columnsOf(rows[header] ?? []) };
}

function columnsOf(header: string[]) {
  const taken = new Set<number>();
  const columns = {} as Record<ColumnName, string>;
  for (const name of COLUMN_NAMES) {
    const at = header.findIndex((c, i) => !taken.has(i) && TITLES[name].test(c.trim()));
    if (at >= 0) taken.add(at);
    columns[name] = at >= 0 ? letter(at) : "";
  }
  return columns;
}

function confirmable(file: ExaminedFile, draft: Draft) {
  return Boolean(
    !file.blocked &&
      !file.inTender &&
      !file.duplicateOf &&
      draft.kind &&
      draft.standing &&
      (draft.kind !== "other" || draft.kindLabel.trim()) &&
      (draft.kind !== "tender_document" || draft.pieceKind) &&
      (!file.sheets || draft.designation),
  );
}

/**
 * The drop zone of the tender file. The files stay in this page's memory between the two
 * requests: the first examines them and stores nothing, the second sends the kept ones again
 * with the person's decisions. R137: files the person sent through the API wait on the server;
 * they are examined and imported the same way, named instead of sent again.
 */
export function TenderDrop({
  projectId,
  workPackages,
  uploads,
}: {
  projectId: string;
  workPackages: { id: string; code: string }[];
  uploads: TenderUpload[];
}) {
  const t = useT();
  const date = useDateFormat({ dateStyle: "short", timeStyle: "short" });
  const id = useId();
  const router = useRouter();
  const examine = useServerFn(examineTenderDropFn);
  const importDrop = useServerFn(importTenderDropFn);
  const examineUploads = useServerFn(examineTenderUploadsFn);
  const importUploads = useServerFn(importTenderUploadsFn);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dropped, setDropped] = useState<File[]>([]);
  // R137: the files of the API under examination, when they are what the table shows.
  const [picked, setPicked] = useState<PickedUpload[] | null>(null);
  const [files, setFiles] = useState<ExaminedFile[] | null>(null);
  const [drafts, setDrafts] = useState(new Map<string, Draft>());
  const [outcomes, setOutcomes] = useState<TenderOutcome[] | null>(null);

  const formOf = (list: File[]) => {
    const data = new FormData();
    data.set("projectId", projectId);
    for (const file of list) {
      data.append("file", file);
      data.append("path", file.webkitRelativePath || file.name);
    }
    return data;
  };

  const shown = (
    result: Awaited<ReturnType<typeof examine>>,
    source: { list: File[]; picked: PickedUpload[] | null },
  ) => {
    if (!result.ok) {
      setError(result.error);
      setFiles(null);
      return;
    }
    setDropped(source.list);
    setPicked(source.picked);
    setFiles(result.files);
    setDrafts(
      new Map(
        result.files.map((file) => [
          file.path,
          {
            // The standing is a person's to record: nothing is kept before it is.
            keep: false,
            kind: file.proposal.kind ?? "",
            kindLabel: "",
            pieceKind: file.proposal.pieceKind ?? "",
            standing: "",
            workPackageIds: file.proposal.workPackageIds,
            ...workbookDefaults(file),
          },
        ]),
      ),
    );
  };

  const drop = async (list: File[]) => {
    if (list.length === 0) return;
    setPending(true);
    setError(null);
    setOutcomes(null);
    try {
      shown(await examine({ data: formOf(list) }), { list, picked: null });
    } finally {
      setPending(false);
    }
  };

  // R137: the files sent through the API the person ticks, examined on the server where they
  // wait; the first that fit are ticked, and any other may be ticked instead.
  const [chosen, setChosen] = useState(() => firstThatFit(uploads));
  // Once files are imported or expire, the list changes: the first that fit are ticked again.
  const uploadKeys = uploads.map(keyOf).join(",");
  const [listed, setListed] = useState(uploadKeys);
  if (listed !== uploadKeys) {
    setListed(uploadKeys);
    setChosen(firstThatFit(uploads));
  }
  const chosenUploads = uploads.filter((u) => chosen.has(keyOf(u)));
  const chosenBytes = chosenUploads.reduce((n, u) => n + u.size, 0);
  const nextUploads = chosenUploads.map((u) => ({ batchId: u.batchId, ordinal: u.ordinal }));
  const fits =
    nextUploads.length > 0 &&
    nextUploads.length <= UPLOADS_AT_ONCE &&
    chosenBytes <= UPLOAD_BYTES_AT_ONCE;
  const examineSent = async () => {
    setPending(true);
    setError(null);
    setOutcomes(null);
    try {
      shown(await examineUploads({ data: { projectId, picked: nextUploads } }), {
        list: [],
        picked: nextUploads,
      });
    } finally {
      setPending(false);
    }
  };

  const draftOf = (file: ExaminedFile) => drafts.get(file.path) as Draft;
  const update = (file: ExaminedFile, change: Partial<Draft>) => {
    const next = { ...draftOf(file), ...change };
    // A file takes its place in the selection as soon as it can be confirmed.
    if (!("keep" in change)) next.keep = confirmable(file, next);
    setDrafts(new Map(drafts).set(file.path, next));
  };
  const selected = (files ?? []).filter((f) => draftOf(f).keep && confirmable(f, draftOf(f)));
  const outcomeOf = new Map((outcomes ?? []).map((o) => [o.sha256, o]));

  const submit = async () => {
    const decisions: TenderDecision[] = selected.map((file) => {
      const draft = draftOf(file);
      return {
        sha256: file.sha256,
        kind: draft.kind as TenderKind,
        kindLabel: draft.kind === "other" ? draft.kindLabel : null,
        standing: draft.standing as TenderStanding,
        pieceKind: draft.kind === "tender_document" ? (draft.pieceKind as TenderPieceKind) : null,
        index: draft.kind === "tender_document" ? file.proposal.index : null,
        datedOn: file.proposal.datedOn,
        workPackageIds: draft.workPackageIds,
        rows: file.sheets
          ? {
              sheet: draft.sheet,
              headerRow: draft.headerRow,
              mapping: {
                designation: draft.designation,
                article: draft.article || null,
                unit: draft.unit || null,
                quantity: draft.quantity || null,
                price: draft.price || null,
              },
            }
          : null,
      };
    });
    setPending(true);
    setError(null);
    try {
      let result: Awaited<ReturnType<typeof importDrop>>;
      if (picked) result = await importUploads({ data: { projectId, picked, decisions } });
      else {
        const data = formOf(dropped);
        data.set("decisions", JSON.stringify(decisions));
        result = await importDrop({ data });
      }
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setOutcomes(result.outcomes);
      const done = new Set(result.outcomes.filter((o) => o.ok).map((o) => o.sha256));
      setFiles((files ?? []).map((f) => (done.has(f.sha256) ? { ...f, inTender: true } : f)));
      await router.invalidate();
    } finally {
      setPending(false);
    }
  };

  const count = (test: (file: ExaminedFile) => boolean) => (files ?? []).filter(test).length;

  return (
    <div className="flex flex-col gap-3">
      {uploads.length > 0 && (
        <section
          className="flex flex-col gap-2 rounded-md border p-4"
          aria-labelledby={`${id}-sent`}
          data-testid="tender-uploads"
        >
          <h3 id={`${id}-sent`} className="font-medium">
            {t("tender.uploads.title")}
          </h3>
          <p className="text-sm text-muted-foreground">
            {t.plural("tender.uploads.intro", uploads.length)}
          </p>
          {uploads.length > 1 && (
            <p className="text-sm text-muted-foreground">
              {t("tender.uploads.limit", {
                count: UPLOADS_AT_ONCE,
                size: UPLOAD_BYTES_AT_ONCE / (1024 * 1024),
              })}
            </p>
          )}
          <ul className="flex max-h-48 flex-col gap-1 overflow-y-auto text-sm">
            {uploads.map((u) => (
              <li key={keyOf(u)} className="flex items-start gap-2 wrap-anywhere">
                <input
                  type="checkbox"
                  className="mt-1"
                  aria-label={t("tender.uploads.pick", { file: u.path })}
                  checked={chosen.has(keyOf(u))}
                  onChange={(event) => {
                    const next = new Set(chosen);
                    if (event.target.checked) {
                      // Another file of the same path is unticked: they go one at a time.
                      for (const other of uploads) {
                        if (other.path === u.path) next.delete(keyOf(other));
                      }
                      next.add(keyOf(u));
                    } else next.delete(keyOf(u));
                    setChosen(next);
                  }}
                />
                <span>
                  {u.path}{" "}
                  <span className="text-muted-foreground">
                    {t("tender.uploads.sent", {
                      token: u.tokenName ?? "—",
                      until: date.format(new Date(u.expiresAt)),
                    })}
                  </span>
                </span>
              </li>
            ))}
          </ul>
          <div>
            <Button
              type="button"
              variant="outline"
              disabled={pending || !fits}
              onClick={() => void examineSent()}
            >
              {t.plural("tender.uploads.examine", nextUploads.length)}
            </Button>
          </div>
        </section>
      )}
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
          <AlertDescription>{t(errorKey(error))}</AlertDescription>
        </Alert>
      )}
      {files && (
        <>
          <p className="text-sm text-muted-foreground" data-testid="tender-drop-counts">
            {t("tender.drop.counts", {
              files: files.length,
              inTender: count((f) => f.inTender),
              duplicates: count((f) => Boolean(f.duplicateOf)),
              blocked: count((f) => f.blocked),
              unclassified: count((f) => !draftOf(f).kind && !f.blocked),
            })}
          </p>
          <div className="overflow-x-auto rounded-md border">
            <table className="w-full text-sm" aria-label={t("tender.drop.table")}>
              <thead className="border-b bg-muted/40 text-left">
                <tr>
                  <th className="px-2 py-2 font-medium">
                    <span className="sr-only">{t("tender.drop.columns.keep")}</span>
                  </th>
                  <th className="px-2 py-2 font-medium">{t("tender.drop.columns.file")}</th>
                  <th className="px-2 py-2 font-medium">{t("tender.drop.columns.kind")}</th>
                  <th className="px-2 py-2 font-medium">{t("tender.drop.columns.standing")}</th>
                  {workPackages.length > 0 && (
                    <th className="px-2 py-2 font-medium">
                      {t("tender.drop.columns.workPackages")}
                    </th>
                  )}
                  <th className="px-2 py-2 font-medium">{t("tender.drop.columns.status")}</th>
                </tr>
              </thead>
              <tbody>
                {files.map((file) => {
                  const draft = draftOf(file);
                  const ok = confirmable(file, draft);
                  const open = !file.blocked && !file.inTender && !file.duplicateOf;
                  const outcome = outcomeOf.get(file.sha256);
                  const sheet = file.sheets?.find((s) => s.name === draft.sheet);
                  const header = sheet?.rows[draft.headerRow - 1] ?? [];
                  return (
                    <tr key={file.path} className="border-t align-top">
                      <td className="px-2 py-2">
                        <input
                          type="checkbox"
                          aria-label={t("tender.drop.keep", { file: file.path })}
                          checked={draft.keep && ok}
                          disabled={!ok}
                          onChange={(event) => update(file, { keep: event.target.checked })}
                        />
                      </td>
                      <td className="px-2 py-2 wrap-anywhere">{file.path}</td>
                      <td className="px-2 py-2">
                        {open && (
                          <div className="flex flex-col gap-1">
                            <select
                              aria-label={t("tender.drop.kindOf", { file: file.path })}
                              className={selectClass}
                              value={draft.kind}
                              onChange={(event) =>
                                update(file, { kind: event.target.value as TenderKind | "" })
                              }
                            >
                              <option value="">{t("tender.drop.unclassified")}</option>
                              {TENDER_KINDS.map((k) => (
                                <option key={k} value={k}>
                                  {t(`tender.kinds.${k}`)}
                                </option>
                              ))}
                            </select>
                            {draft.kind === "other" && (
                              <Input
                                aria-label={t("tender.drop.labelOf", { file: file.path })}
                                className="h-8"
                                maxLength={200}
                                value={draft.kindLabel}
                                onChange={(event) =>
                                  update(file, { kindLabel: event.target.value })
                                }
                              />
                            )}
                            {draft.kind === "tender_document" && (
                              <select
                                aria-label={t("tender.drop.pieceKindOf", { file: file.path })}
                                className={selectClass}
                                value={draft.pieceKind}
                                onChange={(event) =>
                                  update(file, {
                                    pieceKind: event.target.value as TenderPieceKind | "",
                                  })
                                }
                              >
                                <option value="">{t("tender.drop.unclassified")}</option>
                                {TENDER_PIECE_KINDS.map((k) => (
                                  <option key={k} value={k}>
                                    {t(`pieceKinds.${k}`)}
                                  </option>
                                ))}
                              </select>
                            )}
                            {file.sheets && (
                              <div className="flex flex-col gap-1">
                                <select
                                  aria-label={t("tender.drop.sheet", { file: file.path })}
                                  className={selectClass}
                                  value={draft.sheet}
                                  onChange={(event) =>
                                    update(file, workbookDefaults(file, event.target.value))
                                  }
                                >
                                  {file.sheets.map((s) => (
                                    <option key={s.name} value={s.name}>
                                      {s.name}
                                    </option>
                                  ))}
                                </select>
                                <select
                                  aria-label={t("tender.drop.headerRow", { file: file.path })}
                                  className={selectClass}
                                  value={draft.headerRow}
                                  onChange={(event) => {
                                    const row = Number(event.target.value);
                                    update(file, {
                                      headerRow: row,
                                      ...columnsOf(sheet?.rows[row - 1] ?? []),
                                    });
                                  }}
                                >
                                  {(sheet?.rows ?? []).map((cells, i) => (
                                    // biome-ignore lint/suspicious/noArrayIndexKey: the row number is the identity of a row of a fixed preview.
                                    <option key={i} value={i + 1}>
                                      {i + 1} — {cells.filter(Boolean).join(" · ").slice(0, 40)}
                                    </option>
                                  ))}
                                </select>
                                {COLUMN_NAMES.map((name) => (
                                  <label key={name} className="flex items-center gap-1 text-xs">
                                    <span className="w-20 shrink-0 text-muted-foreground">
                                      {t(`tender.drop.columnsOf.${name}`)}
                                    </span>
                                    <select
                                      aria-label={t(`tender.drop.${name}`, { file: file.path })}
                                      className={selectClass}
                                      value={draft[name]}
                                      onChange={(event) =>
                                        update(file, { [name]: event.target.value })
                                      }
                                    >
                                      <option value="">{t("tender.drop.none")}</option>
                                      {header.map((cell, i) =>
                                        cell ? (
                                          <option key={letter(i)} value={letter(i)}>
                                            {letter(i)} — {cell}
                                          </option>
                                        ) : null,
                                      )}
                                    </select>
                                  </label>
                                ))}
                                <p className="max-w-64 text-xs text-muted-foreground">
                                  {t("tender.drop.priceNote")}
                                </p>
                              </div>
                            )}
                          </div>
                        )}
                      </td>
                      <td className="px-2 py-2">
                        {open && (
                          <select
                            aria-label={t("tender.drop.standingOf", { file: file.path })}
                            className={selectClass}
                            value={draft.standing}
                            onChange={(event) =>
                              update(file, {
                                standing: event.target.value as TenderStanding | "",
                              })
                            }
                          >
                            <option value="">{t("tender.drop.chooseStanding")}</option>
                            {TENDER_STANDINGS.map((s) => (
                              <option key={s} value={s}>
                                {t(`tender.standings.${s}`)}
                              </option>
                            ))}
                          </select>
                        )}
                      </td>
                      {workPackages.length > 0 && (
                        <td className="px-2 py-2">
                          {open && (
                            <div className="flex flex-wrap gap-2">
                              {workPackages.map((wp) => (
                                <label key={wp.id} className="flex items-center gap-1">
                                  <input
                                    type="checkbox"
                                    checked={draft.workPackageIds.includes(wp.id)}
                                    onChange={(event) =>
                                      update(file, {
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
                          )}
                        </td>
                      )}
                      <td className="px-2 py-2" data-testid="tender-drop-status">
                        <div className="flex flex-col items-start gap-1">
                          {file.inTender && (
                            <Badge variant="secondary">{t("tender.drop.status.inTender")}</Badge>
                          )}
                          {file.duplicateOf && (
                            <Badge variant="secondary" className="h-auto whitespace-normal">
                              {t("tender.drop.status.duplicate", { file: file.duplicateOf })}
                            </Badge>
                          )}
                          {file.inBaseline && (
                            <Badge variant="outline">{t("tender.drop.status.inBaseline")}</Badge>
                          )}
                          {file.blocked && (
                            <Badge
                              variant="destructive"
                              title={file.readError ? t(errorKey(file.readError)) : undefined}
                            >
                              {t("tender.drop.status.blocked")}
                            </Badge>
                          )}
                          {file.readError === "pdfWithoutText" && (
                            <span className="max-w-56 text-xs text-muted-foreground">
                              {t("tender.drop.status.firstPageWithoutText")}
                            </span>
                          )}
                          {outcome && !outcome.ok && (
                            <span role="alert" className="text-xs text-destructive">
                              {t(errorKey(outcome.error))}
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
          <div className="flex flex-wrap items-center gap-3">
            <Button
              type="button"
              disabled={pending || selected.length === 0}
              onClick={() => void submit()}
            >
              {t.plural("tender.drop.confirm", selected.length)}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={() => {
                setFiles(null);
                setDropped([]);
                setPicked(null);
                setOutcomes(null);
              }}
            >
              {t("tender.drop.discard")}
            </Button>
            {outcomes && (
              <span role="status" className="text-sm text-muted-foreground">
                {t("tender.drop.result", {
                  imported: outcomes.filter((o) => o.ok).length,
                  failed: outcomes.filter((o) => !o.ok).length,
                })}
              </span>
            )}
          </div>
        </>
      )}
    </div>
  );
}
