import { Link, useHydrated, useNavigate, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { createContext, useContext, useEffect, useId, useState } from "react";
import { FormCheckList } from "@/components/deposit-check/DepositCheck";
import { FeedbackButton } from "@/components/feedback/FeedbackButton";
import { LinksPanel } from "@/components/links/LinksPanel";
import {
  defaultMapping,
  initialMapping,
  SheetMapping,
  sheetSource,
} from "@/components/project/CommentsPanel";
import { HolderChip, Lanes, Timeline } from "@/components/register/Lifecycle";
import { SourceButton } from "@/components/source/SourceViewer";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useAction } from "@/components/use-action";
import { type MessageKey, useLocale, useT } from "@/i18n";
import { previewReviewSheet, type SavedMapping } from "@/lib/comments/import";
import type { SheetPreview } from "@/lib/comments/xlsx";
import { getFormCheck } from "@/lib/deposit-check/deposit-check";
import type { FormCheck } from "@/lib/deposit-check/deposit-check.server";
import { dictionaryOf } from "@/lib/dictionary/dictionary";
import { decideImpact, type EntryLinks } from "@/lib/links/links";
import { decideRemarkLink, readDepositFn, returnIndex, sendRework } from "@/lib/office/office";
import { markChecklistItemFn } from "@/lib/recurring/recurring";
import { CAUSES } from "@/lib/refusals/list";
import { refuseRemark } from "@/lib/refusals/refusals";
import { REGISTER_KINDS } from "@/lib/register/kinds";
import { NEEDS, nextIndexName, type RegisterRow, STATUSES } from "@/lib/register/rank";
import {
  assignEntry,
  createEntry,
  exportRegisterSheet,
  type getRegister,
  importList,
  importReturn,
  mapReviewCode,
  pinEntry,
  recordIndexEvent,
  recordIndexWithFileFn,
  recordReturnCode,
  recordStatus,
  sortRemarks,
} from "@/lib/register/register";
import type { NoteChecks as NoteChecksData } from "@/lib/register/register.server";
import { nameFileReviewer, startReviewerCodes } from "@/lib/reviewers/manage";
import { NOT_RECORDED, offeredReviewers, type Reviewer } from "@/lib/reviewers/reviewers";
import { selectClass } from "@/lib/utils";
import type { ProjectRole } from "@/lib/workflow/workflow";

type Register = Awaited<ReturnType<typeof getRegister>>;
type Entry = NonNullable<Register["entry"]>;
type Office = Register["offices"][string];
type Outcome = { ok: true } | { ok: false; error: string };

const KINDS = REGISTER_KINDS;
const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

export function Refusal({ error }: { error: string | null }) {
  const t = useT();
  if (!error) return null;
  const key = `register.errors.${error}` as MessageKey;
  const text = t(key) === key ? t(`import.errors.${error}` as MessageKey) : t(key);
  return (
    <Alert variant="destructive" role="status">
      <AlertDescription>{text}</AlertDescription>
    </Alert>
  );
}

export function ExportRegisterButton({ projectId }: { projectId: string }) {
  const t = useT();
  const run = useServerFn(exportRegisterSheet);
  return (
    <Button
      variant="outline"
      size="sm"
      onClick={async () => {
        const { fileName, base64 } = await run({ data: { projectId } });
        const url = URL.createObjectURL(
          new Blob([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))], { type: XLSX }),
        );
        const link = document.createElement("a");
        link.href = url;
        link.download = fileName;
        link.click();
        URL.revokeObjectURL(url);
      }}
    >
      {t("register.export.button")}
    </Button>
  );
}

export function AddEntryForm({
  projectId,
  workPackages,
}: {
  projectId: string;
  workPackages: Register["workPackages"];
}) {
  const t = useT();
  const id = useId();
  const create = useServerFn(createEntry);
  const { run, error, pending } = useAction();
  const [form, setForm] = useState({ code: "", title: "", kind: "drawing", wp: "", planned: "" });
  const hydrated = useHydrated();
  // R23: the deliverables usually expected of the chosen package's trade, as templates.
  const templates = dictionaryOf([
    workPackages.find((w) => w.id === form.wp)?.trade ?? null,
  ]).deliverables;
  const field = (name: string, label: MessageKey, input: React.ReactNode) => (
    <div className="flex flex-col gap-1">
      <Label htmlFor={`${id}-${name}`}>{t(label)}</Label>
      {input}
    </div>
  );
  return (
    <form
      className="flex flex-wrap items-end gap-3 rounded-md border p-4"
      onSubmit={async (event) => {
        event.preventDefault();
        const done = await run(() =>
          create({
            data: {
              projectId,
              code: form.code,
              title: form.title,
              kind: form.kind as (typeof KINDS)[number],
              workPackageId: form.wp || null,
              plannedOn: form.planned || null,
            },
          }),
        );
        if (done) setForm({ ...form, code: "", title: "" });
      }}
    >
      {field(
        "code",
        "register.columns.code",
        <Input
          id={`${id}-code`}
          required
          value={form.code}
          onChange={(e) => setForm({ ...form, code: e.target.value })}
        />,
      )}
      {field(
        "title",
        "register.columns.title",
        <Input
          id={`${id}-title`}
          required
          value={form.title}
          onChange={(e) => setForm({ ...form, title: e.target.value })}
        />,
      )}
      {field(
        "kind",
        "register.columns.kind",
        <select
          id={`${id}-kind`}
          className={selectClass}
          value={form.kind}
          onChange={(e) => setForm({ ...form, kind: e.target.value })}
        >
          {KINDS.map((k) => (
            <option key={k} value={k}>
              {t(`register.kinds.${k}`)}
            </option>
          ))}
        </select>,
      )}
      {field(
        "wp",
        "register.columns.workPackage",
        <select
          id={`${id}-wp`}
          className={selectClass}
          value={form.wp}
          onChange={(e) => setForm({ ...form, wp: e.target.value })}
        >
          <option value="">{t("register.common")}</option>
          {workPackages.map((w) => (
            <option key={w.id} value={w.id}>
              {w.code}
            </option>
          ))}
        </select>,
      )}
      {templates.length > 0 &&
        field(
          "template",
          "dictionary.template",
          <select
            id={`${id}-template`}
            key={form.wp}
            disabled={!hydrated}
            className={selectClass}
            defaultValue=""
            onChange={(e) => {
              const x = templates.find((y) => y.id === e.target.value);
              // A title the person typed is kept; an empty one or a template's is replaced.
              const label = (y: { id: (typeof templates)[number]["id"] }) =>
                t(`dictionary.deliverables.${y.id}`);
              const typed = form.title !== "" && !templates.some((y) => label(y) === form.title);
              if (x) setForm({ ...form, title: typed ? form.title : label(x), kind: x.kind });
            }}
          >
            <option value="">{t("dictionary.noTemplate")}</option>
            {templates.map((x) => (
              <option key={x.id} value={x.id}>
                {t(`dictionary.deliverables.${x.id}`)}
              </option>
            ))}
          </select>,
        )}
      {field(
        "planned",
        "register.columns.plannedOn",
        <Input
          id={`${id}-planned`}
          type="date"
          value={form.planned}
          onChange={(e) => setForm({ ...form, planned: e.target.value })}
        />,
      )}
      <Button type="submit" disabled={pending || !hydrated}>
        {t("register.add.submit")}
      </Button>
      <div className="basis-full">
        <Refusal error={error} />
      </div>
    </form>
  );
}

export function ListImport({ projectId }: { projectId: string }) {
  const t = useT();
  const id = useId();
  const router = useRouter();
  const [file, setFile] = useState<File | null>(null);
  const [sheets, setSheets] = useState<SheetPreview[] | null>(null);
  const [mapping, setMapping] = useState<Record<string, string>>({ kind: "drawing" });
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{
    sourceRows: number;
    created: number;
    skipped: { row: number; reason: string }[];
    prerequisites: {
      references: number;
      linked: number;
      skipped: { row: number; code: string; reason: string }[];
    };
  } | null>(null);
  const columns = sheets?.find((s) => s.name === mapping.sheet)?.columns ?? [];
  const form = () => {
    const data = new FormData();
    data.set("projectId", projectId);
    if (file) data.set("file", file);
    return data;
  };
  const select = (name: string, label: MessageKey, required: boolean) => (
    <div key={name} className="flex flex-col gap-1">
      <Label htmlFor={`${id}-${name}`}>{t(label)}</Label>
      <select
        id={`${id}-${name}`}
        className={selectClass}
        required={required}
        value={mapping[name] ?? ""}
        onChange={(e) => setMapping({ ...mapping, [name]: e.target.value })}
      >
        {!required && <option value="">{t("comments.columns.none")}</option>}
        {columns.map((c) => (
          <option key={c.letter} value={c.letter}>
            {c.letter} — {c.header}
          </option>
        ))}
      </select>
    </div>
  );
  return (
    <form
      className="flex flex-col gap-3 rounded-md border p-4"
      onSubmit={async (event) => {
        event.preventDefault();
        const data = form();
        data.set(
          "mapping",
          JSON.stringify({
            sheet: mapping.sheet,
            code: mapping.code,
            title: mapping.title,
            workPackage: mapping.workPackage || null,
            plannedOn: mapping.plannedOn || null,
            kind: mapping.kind,
            kindColumn: mapping.kindColumn || null,
            neededOn: mapping.neededOn || null,
            need: mapping.neededOn ? mapping.need || "site" : null,
            prerequisites: mapping.prerequisites || null,
          }),
        );
        const outcome = await importList({ data });
        if (!outcome.ok) return setError(outcome.error);
        setResult(outcome);
        setSheets(null);
        await router.invalidate();
      }}
    >
      <div className="flex flex-col gap-1">
        <Label htmlFor={`${id}-file`}>{t("register.list.file")}</Label>
        <Input
          id={`${id}-file`}
          type="file"
          accept=".xlsx"
          required
          onChange={async (event) => {
            const chosen = event.target.files?.[0] ?? null;
            setFile(chosen);
            setResult(null);
            setError(null);
            if (!chosen) return;
            const data = new FormData();
            data.set("projectId", projectId);
            data.set("file", chosen);
            const preview = await previewReviewSheet({ data });
            if (!preview.ok) return setError(preview.error);
            setSheets(preview.sheets);
            const first = preview.sheets[0];
            setMapping({
              kind: mapping.kind ?? "drawing",
              sheet: first?.name ?? "",
              code: first?.columns[0]?.letter ?? "",
              title: first?.columns[1]?.letter ?? "",
            });
          }}
        />
      </div>
      {sheets && (
        <div className="flex flex-wrap items-end gap-3">
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${id}-sheet`}>{t("comments.sheet")}</Label>
            <select
              id={`${id}-sheet`}
              className={selectClass}
              value={mapping.sheet}
              onChange={(e) => setMapping({ ...mapping, sheet: e.target.value })}
            >
              {sheets.map((s) => (
                <option key={s.name}>{s.name}</option>
              ))}
            </select>
          </div>
          {select("code", "register.list.code", true)}
          {select("title", "register.list.title", true)}
          {select("workPackage", "register.list.workPackage", false)}
          {select("plannedOn", "register.list.plannedOn", false)}
          {select("kindColumn", "register.list.kindColumn", false)}
          {select("neededOn", "register.list.neededOn", false)}
          {mapping.neededOn && (
            <div className="flex flex-col gap-1">
              <Label htmlFor={`${id}-need`}>{t("register.list.need")}</Label>
              <select
                id={`${id}-need`}
                className={selectClass}
                value={mapping.need ?? "site"}
                onChange={(e) => setMapping({ ...mapping, need: e.target.value })}
              >
                {NEEDS.map((n) => (
                  <option key={n} value={n}>
                    {t(`register.steering.needs.${n}`)}
                  </option>
                ))}
              </select>
            </div>
          )}
          {select("prerequisites", "register.list.prerequisites", false)}
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${id}-kind`}>{t("register.columns.kind")}</Label>
            <select
              id={`${id}-kind`}
              className={selectClass}
              disabled={Boolean(mapping.kindColumn)}
              value={mapping.kind}
              onChange={(e) => setMapping({ ...mapping, kind: e.target.value })}
            >
              {KINDS.map((k) => (
                <option key={k} value={k}>
                  {t(`register.kinds.${k}`)}
                </option>
              ))}
            </select>
          </div>
          <Button type="submit">{t("register.list.import")}</Button>
          <p className="basis-full text-xs text-muted-foreground">
            {t("register.list.kindColumnHelp")}
          </p>
        </div>
      )}
      <Refusal error={error} />
      {result && (
        <div className="text-sm">
          <dl className="flex gap-6">
            <div>
              <dt className="text-muted-foreground">{t("register.list.sourceRows")}</dt>
              <dd data-testid="list-source-rows">{result.sourceRows}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">{t("register.list.created")}</dt>
              <dd data-testid="list-created">{result.created}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">{t("register.list.skipped")}</dt>
              <dd data-testid="list-skipped">{result.skipped.length}</dd>
            </div>
          </dl>
          <ul>
            {result.skipped.map((s) => (
              <li key={s.row}>
                {t("register.list.skipLine", {
                  row: s.row,
                  reason: t(`register.list.skipReasons.${s.reason}` as MessageKey),
                })}
              </li>
            ))}
          </ul>
          {result.prerequisites.references > 0 && (
            <>
              <p data-testid="list-prerequisites">
                {t("register.list.prerequisitesResult", {
                  linked: result.prerequisites.linked,
                  references: result.prerequisites.references,
                })}
              </p>
              <ul>
                {result.prerequisites.skipped.map((s) => (
                  <li key={`${s.row}-${s.code}`}>
                    {t("register.list.prerequisiteSkipped", {
                      row: s.row,
                      code: s.code,
                      reason: t(`register.list.prerequisiteReasons.${s.reason}` as MessageKey),
                    })}
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
    </form>
  );
}

/** R99: the project's reviewers, for the import of a returned file and the entry screen. */
export const ReviewersContext = createContext<{ reviewers: Reviewer[]; keeps: boolean }>({
  reviewers: [],
  keeps: false,
});

/**
 * R102: the form check of the indices deposited from this screen. Kept above the rows: a row's
 * action is mounted again when its step changes, which the deposit does.
 */
/** The check of a deposited index; `check` null when it could not run. */
type KeptCheck = { index: string; check: FormCheck | null };
const FormChecksContext = createContext<{
  checks: Record<string, KeptCheck>;
  keep: (entryId: string, check: KeptCheck) => void;
}>({ checks: {}, keep: () => {} });

export function FormChecks({ children }: { children: React.ReactNode }) {
  const [checks, setChecks] = useState<Record<string, KeptCheck>>({});
  return (
    <FormChecksContext.Provider
      value={{ checks, keep: (entryId, check) => setChecks((c) => ({ ...c, [entryId]: check })) }}
    >
      {children}
    </FormChecksContext.Provider>
  );
}

/** The reviewer of a returned file; who keeps the reviewers changes it here. */
function FileReviewer({
  projectId,
  documentId,
  current,
}: {
  projectId: string;
  documentId: string;
  current: string | null;
}) {
  const t = useT();
  const { reviewers, keeps } = useContext(ReviewersContext);
  const name = useServerFn(nameFileReviewer);
  const { run, error } = useAction();
  const label = reviewers.find((r) => r.id === current)?.label;
  void projectId;
  return (
    <span className="ml-2 inline-flex items-center gap-1" data-testid="index-return-reviewer">
      {keeps && reviewers.length > 0 ? (
        <select
          aria-label={t("reviewers.ofFile")}
          className={selectClass}
          value={current ?? NOT_RECORDED}
          onChange={(e) =>
            run(() =>
              name({
                data: {
                  documentId,
                  reviewerId: e.target.value === NOT_RECORDED ? null : e.target.value,
                },
              }),
            )
          }
        >
          <option value={NOT_RECORDED}>{t("reviewers.notRecorded")}</option>
          {reviewers
            .filter((r) => !r.withdrawn || r.id === current)
            .map((r) => (
              <option key={r.id} value={r.id}>
                {r.label}
              </option>
            ))}
        </select>
      ) : (
        <span className="text-muted-foreground">{label ?? t("reviewers.notRecorded")}</span>
      )}
      <Refusal error={error} />
    </span>
  );
}

export function CodesPanel({
  projectId,
  codes,
  reviewers,
  keeps,
}: {
  projectId: string;
  codes: Register["codes"];
  reviewers: Register["reviewers"];
  /** Whether the person keeps the reviewers (and may start a reviewer's table). */
  keeps: boolean;
}) {
  const t = useT();
  const id = useId();
  const map = useServerFn(mapReviewCode);
  const start = useServerFn(startReviewerCodes);
  const { run, error } = useAction();
  const [added, setAdded] = useState("");
  // R99: the table shown, one per reviewer; "" is the project's own, for files whose reviewer is
  // not recorded.
  const [table, setTable] = useState("");
  const reviewerId = table || null;
  const shown = codes.filter((c) => (c.reviewerId ?? "") === table);
  const meanings = ["accepted", "resubmit", "refused"] as const;
  return (
    <div className="flex flex-col gap-3 rounded-md border p-4">
      {reviewers.length > 0 && (
        <div className="flex flex-wrap items-end gap-2">
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${id}-table`}>{t("reviewers.codesOf")}</Label>
            <select
              id={`${id}-table`}
              className={selectClass}
              value={table}
              onChange={(e) => setTable(e.target.value)}
            >
              <option value="">{t("reviewers.projectTable")}</option>
              {reviewers.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.label}
                </option>
              ))}
            </select>
          </div>
          {keeps && reviewerId && (
            <Button
              type="button"
              variant="outline"
              onClick={() => run(() => start({ data: { reviewerId } }))}
            >
              {t("reviewers.startFromProject")}
            </Button>
          )}
        </div>
      )}
      <table className="text-sm" aria-label={t("register.codes.open")}>
        <thead className="text-left text-muted-foreground">
          <tr>
            <th className="pr-6 font-medium">{t("register.codes.code")}</th>
            <th className="font-medium">{t("register.columns.meaning")}</th>
          </tr>
        </thead>
        <tbody>
          {shown.map((c) => (
            <tr key={c.code} className="border-t">
              <td className="py-1 pr-6 font-medium">{c.code}</td>
              <td className="py-1">
                <select
                  aria-label={c.code}
                  className={selectClass}
                  value={c.meaning ?? ""}
                  onChange={(e) =>
                    run(() =>
                      map({
                        data: {
                          projectId,
                          code: c.code,
                          meaning: e.target.value as (typeof meanings)[number],
                          reviewerId,
                        },
                      }),
                    )
                  }
                >
                  {!c.meaning && <option value="">{t("register.codes.notMapped")}</option>}
                  {meanings.map((m) => (
                    <option key={m} value={m}>
                      {t(`register.codes.meanings.${m}`)}
                    </option>
                  ))}
                </select>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <form
        className="flex items-end gap-2"
        onSubmit={async (event) => {
          event.preventDefault();
          if (
            await run(() =>
              map({ data: { projectId, code: added, meaning: "accepted", reviewerId } }),
            )
          )
            setAdded("");
        }}
      >
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-code`}>{t("register.codes.code")}</Label>
          <Input
            id={`${id}-code`}
            className="w-32"
            required
            maxLength={50}
            value={added}
            onChange={(e) => setAdded(e.target.value)}
          />
        </div>
        <Button type="submit" variant="outline">
          {t("register.codes.add")}
        </Button>
      </form>
      <Refusal error={error} />
    </div>
  );
}

const has = (roles: ProjectRole[], ...wanted: ProjectRole[]) =>
  wanted.some((r) => roles.includes(r));

/** The one action due on a row, for the roles of the person looking at it. */
export function RowAction({
  row,
  roles,
  today,
  projectId,
  office,
}: {
  row: RegisterRow;
  roles: ProjectRole[];
  today: string;
  projectId: string;
  /** R12: the design office producing the entry; it deposits its indices itself. */
  office?: Office;
}) {
  const t = useT();
  const record = useServerFn(recordIndexEvent);
  const recordWithFile = useServerFn(recordIndexWithFileFn);
  const send = useServerFn(sendRework);
  const checkForm = useServerFn(getFormCheck);
  // R102: the form of the deposited index's files, listed after the deposit, never blocking it.
  const formChecks = useContext(FormChecksContext);
  const formCheck = formChecks.checks[row.entryId];
  const { run, error, pending } = useAction();
  // A click before hydration would submit the form natively and be lost.
  const hydrated = useHydrated();
  const busy = pending || !hydrated;
  const [index, setIndex] = useState(
    row.index && !row.nextIndex ? row.index : nextIndexName(row.nextIndex ? row.index : null),
  );
  const [date, setDate] = useState(today);
  const [verifyReason, setVerifyReason] = useState("");
  const enterCode = useServerFn(recordReturnCode);
  const [reviewCode, setReviewCode] = useState("");
  // An in-house design office records its index with its file, as an external one deposits it:
  // the file is imported as the execution document of that index, so a note is read (R19).
  const [indexFile, setIndexFile] = useState<File | null>(null);
  // Checked and read before the index is recorded: a refused file leaves the index unrecorded.
  const draftWithFile = (file: File) =>
    run(() => {
      const form = new FormData();
      form.set("projectId", projectId);
      form.set("file", file);
      form.set("options", JSON.stringify({ entryId: row.entryId, index }));
      return recordWithFile({ data: form });
    });
  const act = (kind: Parameters<typeof record>[0]["data"]["kind"], extra = {}) =>
    run(() => record({ data: { entryId: row.entryId, kind, ...extra } }));

  let action: React.ReactNode = null;
  if (row.step === "drafting" && office)
    action = office.toSend && has(roles, "producer", "change_manager", "checker", "approver") && (
      <Button
        size="sm"
        disabled={busy}
        onClick={() => run(() => send({ data: { entryId: row.entryId } }))}
      >
        {t("register.office.send", { office: office.name })}
      </Button>
    );
  else if (row.step === "drafting" && has(roles, "producer"))
    action = (
      <form
        className="flex flex-wrap gap-1"
        onSubmit={(e) => {
          e.preventDefault();
          void (indexFile ? draftWithFile(indexFile) : act("drafted", { index }));
        }}
      >
        <Input
          aria-label={t("register.actions.index")}
          className="h-8 w-14"
          required
          value={index}
          onChange={(e) => setIndex(e.target.value)}
        />
        <Input
          type="file"
          aria-label={t("register.actions.indexFile")}
          title={t("register.actions.indexFileHint")}
          className="h-8 w-44 text-xs"
          accept=".pdf,.docx,.xlsx"
          // A calculation note's index is recorded with its file (maintainer, 2026-12-07).
          required={row.kind === "calculation_note"}
          onChange={(e) => setIndexFile(e.target.files?.[0] ?? null)}
        />
        <Button size="sm" disabled={busy}>
          {t("register.actions.recordIndex")}
        </Button>
      </form>
    );
  else if (row.step === "verification" && has(roles, "checker"))
    action = (
      <div className="flex flex-wrap items-center gap-1">
        {/* Asked once the note's passages left unexamined stopped the verification (lot 4). */}
        {error === "noteNotExamined" && (
          <Input
            aria-label={t("register.actions.verifyReason")}
            placeholder={t("register.actions.verifyReason")}
            className="h-8 w-72"
            maxLength={2000}
            value={verifyReason}
            onChange={(e) => setVerifyReason(e.target.value)}
          />
        )}
        <Button
          size="sm"
          disabled={busy}
          onClick={() => act("verified", verifyReason.trim() ? { reason: verifyReason } : {})}
        >
          {t("register.actions.verify")}
        </Button>
      </div>
    );
  else if (row.step === "approval" && has(roles, "approver"))
    action = (
      <Button size="sm" disabled={busy} onClick={() => act("approved")}>
        {t("register.actions.approve")}
      </Button>
    );
  else if (row.step === "deposit" && has(roles, "producer", "change_manager"))
    action = (
      <form
        className="flex flex-wrap gap-1"
        onSubmit={(e) => {
          e.preventDefault();
          const deposited = row.index;
          void act("deposited", { occurredOn: date }).then(async (ok) => {
            if (!ok || !deposited) return;
            // A check that cannot run is said so, never left silent (read as "nothing found").
            const check = await checkForm({
              data: { entryId: row.entryId, index: deposited },
            }).catch(() => null);
            formChecks.keep(row.entryId, { index: deposited, check });
          });
        }}
      >
        <Input
          aria-label={t("register.actions.depositDate")}
          type="date"
          className="h-8 w-36"
          max={today}
          required
          value={date}
          onChange={(e) => setDate(e.target.value)}
        />
        <Button size="sm" disabled={busy}>
          {t("register.actions.deposit")}
        </Button>
      </form>
    );
  else if (row.step === "visa")
    action = <ReturnImport projectId={projectId} entryId={row.entryId} />;
  else if (row.step === "sort")
    action = (
      <Link to="." search={(s) => ({ ...s, entry: row.entryId })} className="underline">
        {t.plural("register.actions.sort", row.toSort)}
      </Link>
    );
  else if (row.step === "code")
    // The return came without a code, or with one the project does not map: a person enters
    // the code of the visa, or gives the imported one its meaning (audit lot 4).
    action = (
      <div className="flex flex-col gap-1">
        <form
          className="flex flex-wrap gap-1"
          data-testid="return-code"
          onSubmit={(e) => {
            e.preventDefault();
            void run(() => enterCode({ data: { entryId: row.entryId, code: reviewCode } }));
          }}
        >
          <Input
            aria-label={t("register.actions.returnCode")}
            placeholder={t("register.actions.returnCode")}
            className="h-8 w-28"
            required
            maxLength={50}
            value={reviewCode}
            onChange={(e) => setReviewCode(e.target.value)}
          />
          <Button size="sm" disabled={busy}>
            {t("register.actions.recordReturnCode")}
          </Button>
        </form>
        <Link to="." search={(s) => ({ ...s, panel: "codes" })} className="underline">
          {t("register.codes.open")}
        </Link>
      </div>
    );
  // An action the person's roles do not allow is named, with the role it waits for, rather than
  // left as an empty cell (audit of 1.2).
  const awaited = action ? undefined : AWAITED_ROLES[row.step];
  return (
    <div className="flex flex-col gap-1">
      {action}
      {awaited && !(row.step === "drafting" && office) && (
        <span className="text-xs text-muted-foreground" data-testid="awaited-role">
          {t("register.actions.awaitedRole", {
            roles: awaited.map((r) => t(`workflow.roles.${r}`)).join(t("register.actions.or")),
          })}{" "}
          <Link
            to="/projects/$projectId/settings"
            params={{ projectId }}
            hash="members-title"
            className="text-link underline"
          >
            {t("register.actions.whoHasRole")}
          </Link>
        </span>
      )}
      <Refusal error={error} />
      {formCheck?.index === row.index &&
        (formCheck.check ? (
          <FormCheckList check={formCheck.check} />
        ) : (
          <p className="text-sm" role="status">
            {t("depositCheck.failed")}
          </p>
        ))}
    </div>
  );
}

/** The roles each step of an index waits for, when the person looking holds none of them. */
const AWAITED_ROLES: Partial<Record<RegisterRow["step"], ProjectRole[]>> = {
  drafting: ["producer"],
  verification: ["checker"],
  approval: ["approver"],
  deposit: ["producer", "change_manager"],
};

/**
 * The project manager's return of an index. With the project's saved mapping, choosing the file
 * and pressing Import are the only two actions; the remarks are then listed for the sort.
 */
function ReturnImport({ projectId, entryId }: { projectId: string; entryId: string }) {
  const t = useT();
  const id = useId();
  const router = useRouter();
  const navigate = useNavigate();
  const [file, setFile] = useState<File | null>(null);
  const [sheets, setSheets] = useState<SheetPreview[] | null>(null);
  const [saved, setSaved] = useState<SavedMapping | null>(null);
  const [sheet, setSheet] = useState("");
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const isSheet = file?.name.toLowerCase().endsWith(".xlsx") ?? false;
  // R99: the file's reviewer, chosen by the person; proposed from the saved mapping of a sheet.
  const offered = offeredReviewers(useContext(ReviewersContext).reviewers);
  const [reviewer, setReviewer] = useState("");

  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={async (event) => {
        event.preventDefault();
        if (!file) return;
        const data = new FormData();
        data.set("projectId", projectId);
        data.set("entryId", entryId);
        data.set("file", file);
        if (code.trim()) data.set("reviewCode", code.trim());
        if (reviewer && reviewer !== NOT_RECORDED) data.set("reviewer", reviewer);
        data.set(
          "source",
          JSON.stringify(isSheet ? sheetSource(sheet, mapping) : { type: "annotated_pdf" }),
        );
        setPending(true);
        try {
          const outcome = await importReturn({ data });
          if (!outcome.ok) return setError(outcome.error);
          await navigate({ to: ".", search: (s) => ({ ...s, entry: entryId }) });
          await router.invalidate();
        } finally {
          setPending(false);
        }
      }}
    >
      <Label htmlFor={`${id}-file`} className="text-xs">
        {t("register.actions.returnFile")}
      </Label>
      <Input
        id={`${id}-file`}
        type="file"
        accept=".xlsx,.pdf"
        className="h-8 w-56 text-xs"
        required
        onChange={async (event) => {
          const chosen = event.target.files?.[0] ?? null;
          setFile(chosen);
          setSheets(null);
          setError(null);
          // Another file is another sheet: the reviewer is chosen again, never carried over.
          setReviewer("");
          if (!chosen?.name.toLowerCase().endsWith(".xlsx")) return;
          const data = new FormData();
          data.set("projectId", projectId);
          data.set("file", chosen);
          const preview = await previewReviewSheet({ data });
          if (!preview.ok) return setError(preview.error);
          const initial = initialMapping(preview.sheets, preview.saved);
          setSheets(preview.sheets);
          setSaved(preview.saved);
          const proposed = preview.saved?.reviewerId;
          if (proposed && offered.some((r) => r.id === proposed)) setReviewer(proposed);
          setSheet(initial.sheet);
          setMapping(initial.mapping);
        }}
      />
      {sheets && !saved && (
        <SheetMapping
          sheets={sheets}
          sheet={sheet}
          onSheet={(name) => {
            setSheet(name);
            setMapping(defaultMapping(sheets.find((s) => s.name === name)));
          }}
          mapping={mapping}
          onMapping={setMapping}
        />
      )}
      {file && (!isSheet || sheets) && offered.length > 0 && (
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-reviewer`} className="text-xs">
            {t("reviewers.ofFile")}
          </Label>
          <select
            id={`${id}-reviewer`}
            className={selectClass}
            required
            value={reviewer}
            onChange={(e) => setReviewer(e.target.value)}
          >
            <option value="" disabled>
              {t("reviewers.choose")}
            </option>
            {offered.map((r) => (
              <option key={r.id} value={r.id}>
                {r.label}
              </option>
            ))}
            <option value={NOT_RECORDED}>{t("reviewers.notRecorded")}</option>
          </select>
        </div>
      )}
      {file && (!isSheet || sheets) && (
        <div className="flex flex-wrap gap-1">
          {!(isSheet && mapping.codeCell) && (
            <Input
              aria-label={t("register.actions.reviewCode")}
              placeholder={t("register.actions.reviewCode")}
              className="h-8 w-28"
              maxLength={50}
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
          )}
          <Button size="sm" disabled={pending}>
            {t("register.actions.import")}
          </Button>
        </div>
      )}
      <Refusal error={error} />
    </form>
  );
}

/** Shown first: what stands in the way of the approval, then what a person weighs. */
const NOTE_CHECK_STATES = [
  "violated",
  "possible_gap",
  "to_revalidate",
  "not_verifiable",
  "not_run",
  "not_shown_fire_safety",
  "not_applicable",
  "satisfied",
] as const;
/**
 * Audit lot 4 (J7): the checks of the calculation note read at the current index, counted by the
 * state they show, with what the approval of the index waits for, and the checks an earlier index
 * left with a gap. Counts, never a statement on the note.
 */
export function NoteChecks({
  projectId,
  index,
  checks,
}: {
  projectId: string;
  index: string | null;
  checks: NoteChecksData;
}) {
  const t = useT();
  const { counts, blocking, earlier } = checks;
  const shown = NOTE_CHECK_STATES.filter((state) => (counts[state] ?? 0) > 0);
  if ((shown.length === 0 && earlier.length === 0) || !index) return null;
  return (
    <section
      aria-label={t("register.noteChecks.title", { index })}
      className="flex flex-col gap-2 rounded-xl border px-5 py-4 text-sm"
      data-testid="note-checks"
    >
      <h3 className="font-semibold">{t("register.noteChecks.title", { index })}</h3>
      {shown.length === 0 ? (
        <p className="text-muted-foreground">{t("register.noteChecks.none")}</p>
      ) : (
        <ul className="flex flex-wrap gap-x-4 gap-y-1">
          {shown.map((state) => (
            <li key={state} data-testid={`note-checks-${state}`}>
              {state === "not_run" ? t("checks.noResult") : t(`checks.states.${state}`)}
              {t("register.noteChecks.count", { count: counts[state] ?? 0 })}
            </li>
          ))}
        </ul>
      )}
      {blocking > 0 && (
        <p className="text-muted-foreground" data-testid="note-checks-blocking">
          {t.plural("register.noteChecks.blocking", blocking)}
        </p>
      )}
      {earlier.length > 0 && (
        <div className="text-muted-foreground" data-testid="note-checks-earlier">
          <ul className="flex flex-wrap gap-x-4 gap-y-1">
            {earlier.map((e) => (
              <li key={e.index}>
                {t.plural("register.noteChecks.earlierIndex", e.blocking, { index: e.index })}
              </li>
            ))}
          </ul>
          <p>{t("register.noteChecks.earlier")}</p>
        </div>
      )}
      <Link
        to="/projects/$projectId/checks"
        params={{ projectId }}
        search={{ full: true }}
        className="self-start underline underline-offset-4"
      >
        {t("register.noteChecks.open")}
      </Link>
    </section>
  );
}

export function EntryDetail({
  projectId,
  entry,
  roles,
  today,
  office,
  parties,
  links,
  internal = false,
}: {
  projectId: string;
  entry: Entry;
  roles: ProjectRole[];
  today: string;
  office?: Office;
  parties: Register["parties"];
  links: EntryLinks | null;
  /** One of our accounts: it may raise a question to the project manager (R94). */
  internal?: boolean;
}) {
  const t = useT();
  const id = useId();
  const giveBack = useServerFn(returnIndex);
  const sort = useServerFn(sortRemarks);
  const impact = useServerFn(decideImpact);
  const status = useServerFn(recordStatus);
  const pin = useServerFn(pinEntry);
  const assign = useServerFn(assignEntry);
  const { run, error, pending } = useAction();
  const [selected, setSelected] = useState<string[]>([]);
  const [reason, setReason] = useState("");
  const [cause, setCause] = useState("");
  const [remarks, setRemarks] = useState("");
  const [recorded, setRecorded] = useState({ status: "", reason: "" });
  const [pinned, setPinned] = useState({ position: "", reason: "" });
  const [producer, setProducer] = useState("");
  const { row } = entry;
  const returnStep =
    (row.step === "verification" && has(roles, "checker") && "verification_returned") ||
    (row.step === "approval" && has(roles, "approver") && "approval_returned") ||
    null;
  const sortSome = async (ids: string[], action: "reply_only" | "rework") => {
    // Only the remarks just sorted leave the selection: one ticked meanwhile stays ticked.
    if (await run(() => sort({ data: { commentIds: ids, action } })))
      setSelected((current) => current.filter((c) => !ids.includes(c)));
  };

  return (
    <section aria-label={t("register.detailLabel")} className="flex flex-col gap-4 border-t pt-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold tracking-tight">{row.title}</h2>
          <div className="font-mono text-xs text-muted-foreground">{row.code}</div>
        </div>
        <div className="flex items-center gap-3">
          {internal && (
            <Link
              to="/projects/$projectId/pm-questions"
              params={{ projectId }}
              search={{ entry: row.entryId }}
              className="text-sm text-link hover:underline"
            >
              {t("pmQuestions.fromEntry")}
            </Link>
          )}
          <HolderChip row={row} />
        </div>
      </div>
      <Lanes events={entry.events} row={row} />
      <Timeline
        events={entry.events}
        row={row}
        action={
          row.step === "sort" ? (
            <a href={`#${id}-remarks`} className={buttonVariants()}>
              {t.plural("register.actions.sort", row.toSort)}
            </a>
          ) : (
            <RowAction
              row={row}
              roles={roles}
              today={today}
              projectId={projectId}
              office={office}
            />
          )
        }
      />
      <Refusal error={error} />
      <NoteChecks projectId={projectId} index={row.index} checks={entry.noteChecks} />

      {(row.step === "verification" || row.step === "approval") && entry.checklist.length > 0 && (
        <EntryChecklist
          entryId={row.entryId}
          items={entry.checklist}
          canMark={row.step === "verification" && has(roles, "checker")}
        />
      )}

      {returnStep && (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            const lines = remarks
              .split("\n")
              .map((l) => l.trim())
              .filter(Boolean);
            void run(() =>
              giveBack({
                data: {
                  entryId: row.entryId,
                  kind: returnStep,
                  cause: cause as (typeof CAUSES.index_returned)[number],
                  reason,
                  remarks: lines,
                },
              }),
            );
          }}
        >
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${id}-cause`}>{t("refusals.columns.cause")}</Label>
            <select
              id={`${id}-cause`}
              className={selectClass}
              required
              value={cause}
              onChange={(e) => setCause(e.target.value)}
            >
              <option value="" />
              {CAUSES.index_returned.map((c) => (
                <option key={c} value={c}>
                  {t(`refusals.causes.${c}`)}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${id}-reason`}>{t("register.actions.reason")}</Label>
            <Input
              id={`${id}-reason`}
              className="w-96"
              required
              value={reason}
              aria-describedby={`${id}-reason-reader`}
              onChange={(e) => setReason(e.target.value)}
            />
            <span id={`${id}-reason-reader`} className="text-xs text-muted-foreground">
              {t("register.actions.reasonReader")}
            </span>
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${id}-remarks-out`}>{t("register.office.remarks")}</Label>
            <Textarea
              id={`${id}-remarks-out`}
              className="w-96"
              rows={2}
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
            />
          </div>
          <Button variant="outline" disabled={pending}>
            {t("register.actions.returnIt")}
          </Button>
        </form>
      )}

      <ExchangeView exchange={entry.exchange} office={office} roles={roles} />
      {links && <LinksPanel projectId={projectId} links={links} roles={roles} />}

      {entry.returns.length > 0 && (
        <section className="flex flex-col gap-2 text-sm" data-testid="index-returns">
          <h3 className="font-medium">
            {t.plural("register.indexReturns.title", entry.returns.length)}
          </h3>
          <ul className="flex flex-col gap-1">
            {entry.returns.map((r) => (
              <li key={r.id} data-testid="index-return">
                <span className="font-mono text-xs">{r.fileName}</span>
                {" · "}
                {r.code
                  ? t("register.indexReturns.code", { code: r.code })
                  : t("register.indexReturns.noCode")}
                {r.code && (
                  <span data-testid="index-return-meaning">
                    {" · "}
                    {r.meaning
                      ? t(`register.codes.meanings.${r.meaning}`)
                      : t("register.codes.notMapped")}
                  </span>
                )}
                {entry.returns.length > 1 && r.deciding && (
                  <Badge variant="outline" className="ml-2" data-testid="index-return-deciding">
                    {t("register.indexReturns.deciding")}
                  </Badge>
                )}
                {internal && (
                  <FileReviewer
                    projectId={projectId}
                    documentId={r.documentId}
                    current={r.reviewerId}
                  />
                )}
              </li>
            ))}
          </ul>
          {entry.returns.length > 1 && (
            <p className="max-w-[75ch] text-xs text-muted-foreground">
              {t("register.indexReturns.rule")}
            </p>
          )}
          <details>
            <summary className="cursor-pointer text-xs underline">
              {t("register.indexReturns.add")}
            </summary>
            <div className="mt-2">
              <ReturnImport projectId={projectId} entryId={entry.row.entryId} />
            </div>
          </details>
        </section>
      )}

      {(entry.otherRemarks.elsewhere > 0 || entry.otherRemarks.withFirst > 0) && (
        <ul className="space-y-1 text-sm text-muted-foreground" data-testid="other-remarks">
          {entry.otherRemarks.elsewhere > 0 && (
            <li data-testid="other-remarks-elsewhere">
              {t.plural("register.otherRemarks.elsewhere", entry.otherRemarks.elsewhere)}
            </li>
          )}
          {entry.otherRemarks.withFirst > 0 && (
            <li data-testid="other-remarks-with-first">
              {t.plural("register.otherRemarks.withFirst", entry.otherRemarks.withFirst)}
            </li>
          )}
        </ul>
      )}

      {entry.remarks.length > 0 && (
        <>
          <SortPending count={entry.sortPending} />
          <div className="flex items-center gap-2 text-sm">
            <span>{t("register.sort.selection")}</span>
            {(["reply_only", "rework"] as const).map((action) => (
              <Button
                key={action}
                size="sm"
                variant="outline"
                disabled={pending || selected.length === 0}
                onClick={() => sortSome(selected, action)}
              >
                {t(`register.sort.${action}`)}
              </Button>
            ))}
          </div>
          <table
            id={`${id}-remarks`}
            className="w-full text-sm"
            aria-label={t("register.columns.remark")}
          >
            <tbody>
              {entry.remarks.map((remark) => (
                <tr key={remark.id} className="border-t align-top" data-testid="remark">
                  <td className="py-2 pr-2">
                    <input
                      type="checkbox"
                      aria-label={t("register.sort.select", { remark: remark.text.slice(0, 60) })}
                      checked={selected.includes(remark.id)}
                      onChange={(e) =>
                        setSelected(
                          e.target.checked
                            ? [...selected, remark.id]
                            : selected.filter((s) => s !== remark.id),
                        )
                      }
                    />
                  </td>
                  <td className="py-2 pr-3">
                    {remark.text}
                    {entry.returns.length > 1 && (
                      <div className="mt-1 text-xs text-muted-foreground" data-testid="remark-file">
                        {t("register.indexReturns.from", {
                          file: entry.returns.find((r) => r.id === remark.returnId)?.fileName ?? "",
                        })}
                      </div>
                    )}
                    {remark.names !== null && (
                      <div className="mt-1 text-xs font-semibold" data-testid="remark-names">
                        {t("register.otherRemarks.names", { document: remark.names })}
                      </div>
                    )}
                    {remark.contract && (
                      <div className="mt-1 text-xs" data-testid="remark-contract">
                        <span className="text-muted-foreground">
                          {t("register.sort.contract", {
                            status: t(`assessment.contractStatus.${remark.contract.status}`),
                            basis: t(
                              remark.contract.validated
                                ? "register.sort.contractValidated"
                                : "register.sort.contractProposed",
                            ),
                          })}
                        </span>
                        {remark.contract.status !== "in_scope" &&
                          remark.action !== "reply_only" && (
                            <span
                              className="ml-1 font-semibold"
                              data-testid="remark-contract-alert"
                            >
                              {t(
                                remark.action === "rework"
                                  ? "register.sort.contractRework"
                                  : "register.sort.contractBeforeRework",
                              )}
                            </span>
                          )}
                      </div>
                    )}
                    {remark.action === "rework" && remark.impacts.length > 0 && (
                      <ul
                        className="mt-1 flex flex-col gap-1 text-xs"
                        aria-label={t("register.sort.impacts")}
                      >
                        {remark.impacts.map((i) => (
                          <li
                            key={i.linkId}
                            className="flex flex-wrap items-center gap-1"
                            data-testid="possible-impact"
                          >
                            <span className="text-muted-foreground">
                              {t("register.sort.impacts")}:
                            </span>
                            <span className="font-mono">{i.code}</span>
                            <span>({t(`links.kinds.${i.kind}`)})</span>
                            {i.kept !== null && (
                              <span className="font-semibold" data-testid="impact-decision">
                                {t(i.kept ? "register.sort.kept" : "register.sort.dropped")}
                              </span>
                            )}
                            {([true, false] as const).map((kept) => (
                              <Button
                                key={String(kept)}
                                size="sm"
                                variant="ghost"
                                className="h-6 px-2 text-xs"
                                disabled={pending}
                                onClick={() =>
                                  run(() =>
                                    impact({
                                      data: { commentId: remark.id, linkId: i.linkId, kept },
                                    }),
                                  )
                                }
                              >
                                {t(kept ? "register.sort.keep" : "register.sort.drop")}
                              </Button>
                            ))}
                          </li>
                        ))}
                      </ul>
                    )}
                  </td>
                  <td className="py-2 pr-3 whitespace-nowrap">
                    <span data-testid="sort">{t(`register.sort.${remark.action}`)}</span>
                    {remark.action === "to_sort" && remark.proposed && (
                      <div className="text-xs text-muted-foreground" data-testid="sort-proposal">
                        {t("register.sort.proposed", {
                          action: t(`register.sort.${remark.proposed}`),
                        })}
                        {remark.proposal && (
                          <>
                            <div>{t("register.sort.proposedBy")}</div>
                            {remark.proposal.indicative && (
                              <div>{t("validation.featureIndicative")}</div>
                            )}
                            <div className="mt-1 whitespace-normal">
                              <FeedbackButton kind="remark_sort" subjectId={remark.proposal.id} />
                            </div>
                          </>
                        )}
                      </div>
                    )}
                  </td>
                  <td className="py-2 whitespace-nowrap">
                    {(["reply_only", "rework"] as const).map((action) => (
                      <Button
                        key={action}
                        size="sm"
                        variant={remark.action === action ? "default" : "ghost"}
                        disabled={pending}
                        onClick={() => sortSome([remark.id], action)}
                      >
                        {t(`register.sort.${action}`)}
                      </Button>
                    ))}
                    {remark.notAccepted ? (
                      <div className="text-xs text-muted-foreground" data-testid="not-accepted">
                        {t("refusals.notAccepted")} · {t(`refusals.causes.${remark.notAccepted}`)}
                      </div>
                    ) : (
                      remark.action === "reply_only" && (
                        <NotAccepted commentId={remark.id} onRefusal={run} pending={pending} />
                      )
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}

      {has(roles, "change_manager") && (
        <details>
          <summary className="w-fit cursor-pointer text-sm font-medium text-muted-foreground hover:text-foreground">
            {t("register.more")}
          </summary>
          <div className="mt-3 flex flex-wrap gap-6">
            <form
              className="flex items-end gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                const party = parties.find((p) => p.id === producer);
                if (!party) return;
                // Handing a deliverable to another party opens it to that party: asked once.
                const name = party.name ?? t("register.holders.us");
                if (!window.confirm(t("register.office.confirmAssign", { party: name }))) return;
                void run(() => assign({ data: { entryId: row.entryId, partyId: producer } }));
              }}
            >
              <div className="flex flex-col gap-1">
                <Label htmlFor={`${id}-producer`}>{t("register.office.producedBy")}</Label>
                <select
                  id={`${id}-producer`}
                  className={selectClass}
                  required
                  value={producer}
                  onChange={(e) => setProducer(e.target.value)}
                >
                  <option value="" />
                  {parties.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name ?? t("register.holders.us")}
                    </option>
                  ))}
                </select>
              </div>
              <Button variant="outline" size="sm" disabled={pending}>
                {t("register.office.assign")}
              </Button>
            </form>
            <form
              className="flex items-end gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void run(() =>
                  status({
                    data: {
                      projectId,
                      entryId: row.entryId,
                      status: (recorded.status || null) as (typeof STATUSES)[number] | null,
                      reason: recorded.reason,
                    },
                  }),
                );
              }}
            >
              <div className="flex flex-col gap-1">
                <Label htmlFor={`${id}-status`}>{t("register.record.status")}</Label>
                <select
                  id={`${id}-status`}
                  className={selectClass}
                  value={recorded.status}
                  onChange={(e) => setRecorded({ ...recorded, status: e.target.value })}
                >
                  <option value="">{t("register.record.none")}</option>
                  {STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {t(`register.statuses.${s}`)}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor={`${id}-status-reason`}>{t("register.record.reason")}</Label>
                <Input
                  id={`${id}-status-reason`}
                  required
                  value={recorded.reason}
                  onChange={(e) => setRecorded({ ...recorded, reason: e.target.value })}
                />
              </div>
              <Button variant="outline" size="sm" disabled={pending}>
                {t("register.record.save")}
              </Button>
            </form>
            <form
              className="flex items-end gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void run(() =>
                  pin({
                    data: {
                      projectId,
                      entryId: row.entryId,
                      position: pinned.position ? Number(pinned.position) : null,
                      reason: pinned.reason,
                    },
                  }),
                );
              }}
            >
              <div className="flex flex-col gap-1">
                <Label htmlFor={`${id}-pin`}>{t("register.pin.position")}</Label>
                <Input
                  id={`${id}-pin`}
                  type="number"
                  min={1}
                  className="w-24"
                  placeholder={t("register.pin.none")}
                  value={pinned.position}
                  onChange={(e) => setPinned({ ...pinned, position: e.target.value })}
                />
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor={`${id}-pin-reason`}>{t("register.pin.reason")}</Label>
                <Input
                  id={`${id}-pin-reason`}
                  required
                  value={pinned.reason}
                  onChange={(e) => setPinned({ ...pinned, reason: e.target.value })}
                />
              </div>
              <Button variant="outline" size="sm" disabled={pending}>
                {t("register.pin.save")}
              </Button>
            </form>
          </div>
        </details>
      )}
    </section>
  );
}

/** R12b: we do not accept a remark sorted reply_only, with its cause and a free text. */
function NotAccepted({
  commentId,
  onRefusal,
  pending,
}: {
  commentId: string;
  onRefusal: (action: () => Promise<Outcome>) => Promise<boolean>;
  pending: boolean;
}) {
  const t = useT();
  const id = useId();
  const refuse = useServerFn(refuseRemark);
  const [cause, setCause] = useState("");
  const [note, setNote] = useState("");
  return (
    <details className="text-sm">
      <summary className="w-fit cursor-pointer text-muted-foreground hover:text-foreground">
        {t("refusals.notAccepted")}
      </summary>
      <form
        className="mt-2 flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void onRefusal(() =>
            refuse({
              data: {
                commentId,
                cause: cause as (typeof CAUSES.remark_not_accepted)[number],
                note: note || undefined,
              },
            }),
          );
        }}
      >
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-cause`}>{t("refusals.columns.cause")}</Label>
          <select
            id={`${id}-cause`}
            className={selectClass}
            required
            value={cause}
            onChange={(e) => setCause(e.target.value)}
          >
            <option value="" />
            {CAUSES.remark_not_accepted.map((c) => (
              <option key={c} value={c}>
                {t(`refusals.causes.${c}`)}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-note`}>{t("refusals.columns.note")}</Label>
          <Input
            id={`${id}-note`}
            className="w-64"
            required={cause === "other"}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </div>
        <Button size="sm" variant="outline" disabled={pending}>
          {t("refusals.record")}
        </Button>
      </form>
    </details>
  );
}

/** R12: the indices the design office deposited, our returns with their remarks and its replies. */
function ExchangeView({
  exchange,
  office,
  roles,
}: {
  exchange: Entry["exchange"];
  office?: Office;
  roles: ProjectRole[];
}) {
  const t = useT();
  const locale = useLocale();
  const date = new Intl.DateTimeFormat(locale, { dateStyle: "short" });
  const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
  const decide = useServerFn(decideRemarkLink);
  const readDeposit = useServerFn(readDepositFn);
  const { run, error, pending } = useAction();
  const { files, returns, rework, links } = exchange;
  if (!files.length && !returns.length && !rework) return null;
  const remarkText = new Map(returns.flatMap((r) => r.remarks.map((m) => [m.id, m.body])));
  const reviewer = has(roles, "producer", "change_manager", "checker", "approver");
  return (
    <section aria-label={t("register.office.exchange")} className="flex flex-col gap-3 text-sm">
      {office && <h3 className="font-semibold">{t("register.office.exchange")}</h3>}
      {files.length > 0 && (
        <ul className="flex flex-col gap-1">
          {files.map((f) => (
            <li key={f.id} data-testid="index-file">
              {t("register.columns.index")} {f.index} ·{" "}
              {f.url ? (
                <a href={f.url} className="text-link underline">
                  {f.fileName}
                </a>
              ) : (
                f.fileName
              )}{" "}
              {/\.(pdf|xlsx|docx)$/i.test(f.fileName) && (
                <SourceButton source={{ indexFileId: f.id }} className="align-middle" />
              )}{" "}
              <span className="text-muted-foreground">{date.format(new Date(f.at))}</span>
              {f.hours !== null && (
                <span className="text-muted-foreground" data-testid="declared-hours">
                  {" "}
                  · {t("register.office.hours", { hours: number.format(f.hours) })}
                </span>
              )}
              {f.read === false && (
                <span className="ml-2 inline-flex items-center gap-2" data-testid="deposit-unread">
                  <Badge variant="outline">{t("register.office.unread")}</Badge>
                  {f.canRead ? (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={pending}
                      onClick={() => run(() => readDeposit({ data: { fileId: f.id } }))}
                    >
                      {t("register.office.read")}
                    </Button>
                  ) : (
                    <span className="text-muted-foreground">{t("register.office.readWho")}</span>
                  )}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {rework && (
        <p data-testid="rework-sent">
          {t.plural("register.office.sent", rework.remarks.length, {
            office: office?.name ?? t("register.holders.design_office"),
            date: date.format(new Date(rework.at)),
          })}
          {rework.remarks.flatMap((r) => r.impacts).length > 0 &&
            ` · ${rework.remarks
              .flatMap((r) => r.impacts)
              .map((i) => t("register.office.impact", { code: i.code }))
              .join(", ")}`}
        </p>
      )}
      {returns.map((r) => (
        <div key={r.eventId} className="rounded-lg border px-4 py-3" data-testid="our-return">
          <div className="font-medium">
            {t(`register.events.${r.kind}`)} · {t("register.columns.index")} {r.index}
          </div>
          {r.cause && <p data-testid="cause">{t(`refusals.causes.${r.cause}`)}</p>}
          {r.reason && <p className="text-muted-foreground">{r.reason}</p>}
          <ol className="mt-2 flex list-decimal flex-col gap-2 pl-5">
            {r.remarks.map((m) => (
              <li key={m.id} data-testid="our-remark">
                {m.body}
                {m.replies.map((x) => (
                  <p key={x.id} className="mt-1 border-l-2 pl-3" data-testid="office-reply">
                    <span className="text-muted-foreground">
                      {office?.name ?? t("register.holders.design_office")} ·{" "}
                    </span>
                    {x.body}
                  </p>
                ))}
              </li>
            ))}
          </ol>
        </div>
      ))}
      {links.length > 0 && (
        <ul className="flex flex-col gap-2" aria-label={t("register.office.raisedAgain")}>
          {links.map((l) => (
            <li key={`${l.fromId}>${l.toId}`} className="flex flex-wrap items-center gap-2">
              <span>
                {t("register.office.raisedAgain")}: «{remarkText.get(l.fromId)?.slice(0, 60)}» → «
                {remarkText.get(l.toId)?.slice(0, 60)}»
              </span>
              {l.state === "proposed" && reviewer ? (
                (["confirmed", "rejected"] as const).map((decision) => (
                  <Button
                    key={decision}
                    size="sm"
                    variant="outline"
                    disabled={pending}
                    onClick={() =>
                      run(() =>
                        decide({
                          data: { fromId: l.fromId, toId: l.toId, decision, score: l.score },
                        }),
                      )
                    }
                  >
                    {t(decision === "confirmed" ? "chains.links.confirm" : "chains.links.reject")}
                  </Button>
                ))
              ) : (
                <span className="text-muted-foreground">{t(`chains.links.states.${l.state}`)}</span>
              )}
            </li>
          ))}
        </ul>
      )}
      <Refusal error={error} />
    </section>
  );
}

/** R37b: the checklist before sending, marked by the checker at verification; the approver sees
 * how many items are not marked. Never blocks a step. */
function EntryChecklist({
  entryId,
  items,
  canMark,
}: {
  entryId: string;
  items: Entry["checklist"];
  canMark: boolean;
}) {
  const t = useT();
  const mark = useServerFn(markChecklistItemFn);
  const { run, error, pending } = useAction();
  const hydrated = useHydrated();
  const unmarked = items.filter((i) => i.mark === null || i.mark === "cleared").length;
  return (
    <section
      aria-label={t("entryChecklist.heading")}
      className="flex flex-col gap-2 rounded-md border p-3 text-sm"
      data-testid="entry-checklist"
    >
      <h3 className="font-medium">{t("entryChecklist.heading")}</h3>
      <p className="text-xs text-muted-foreground">{t("entryChecklist.explain")}</p>
      {unmarked > 0 && (
        <p className="text-xs" data-testid="checklist-unmarked">
          {t("entryChecklist.unmarked", { count: unmarked })}
        </p>
      )}
      <ul className="flex flex-col gap-1">
        {items.map((item) => (
          <li key={item.itemId} className="flex flex-wrap items-center gap-2">
            <span className="flex-1">{item.text}</span>
            <span className="text-xs text-muted-foreground" data-testid="checklist-mark">
              {t(`entryChecklist.marks.${item.mark ?? "cleared"}`)}
            </span>
            {item.mark && item.mark !== "cleared" && item.markedBy && (
              <span className="text-xs text-muted-foreground" data-testid="checklist-marked-by">
                {t("entryChecklist.markedBy", {
                  mark: t(`entryChecklist.marks.${item.mark}`),
                  who: item.markedBy,
                })}
              </span>
            )}
            {canMark &&
              (["handled", "not_applicable", "cleared"] as const)
                .filter((m) => m !== (item.mark ?? "cleared"))
                .map((m) => (
                  <Button
                    key={m}
                    size="sm"
                    variant="outline"
                    disabled={pending || !hydrated}
                    onClick={() =>
                      void run(() => mark({ data: { entryId, itemId: item.itemId, mark: m } }))
                    }
                  >
                    {t(`entryChecklist.marks.${m}`)}
                  </Button>
                ))}
          </li>
        ))}
      </ul>
      <Refusal error={error} />
    </section>
  );
}

/** Remarks the model is still sorting: the register reloads until it is done. */
function SortPending({ count }: { count: number }) {
  const t = useT();
  const router = useRouter();
  useEffect(() => {
    if (count === 0) return;
    const timer = setInterval(() => void router.invalidate(), 3000);
    return () => clearInterval(timer);
  }, [count, router]);
  if (count === 0) return null;
  return (
    <p role="status" className="text-sm text-muted-foreground" data-testid="sort-pending">
      {t.plural("register.sort.pending", count)}
    </p>
  );
}
