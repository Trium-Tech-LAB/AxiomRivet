import { Link, useNavigate, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useId, useState } from "react";
import { initialMapping, SheetMapping, sheetSource } from "@/components/project/CommentsPanel";
import { HolderChip, Lanes, Timeline } from "@/components/register/Lifecycle";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { type MessageKey, useT } from "@/i18n";
import { previewReviewSheet, type SavedMapping } from "@/lib/comments/import";
import type { SheetPreview } from "@/lib/comments/xlsx";
import { nextIndexName, type RegisterRow, STATUSES } from "@/lib/register/rank";
import {
  createEntry,
  exportRegisterSheet,
  type getRegister,
  importList,
  importReturn,
  mapReviewCode,
  pinEntry,
  recordIndexEvent,
  recordStatus,
  sortRemarks,
} from "@/lib/register/register";
import type { ProjectRole } from "@/lib/workflow/workflow";

type Register = Awaited<ReturnType<typeof getRegister>>;
type Entry = NonNullable<Register["entry"]>;
type Outcome = { ok: true } | { ok: false; error: string };

const selectClass = "h-9 rounded-md border bg-background px-2 text-sm";
const KINDS = ["drawing", "calculation_note", "datasheet", "method_statement", "other"] as const;
const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/** Runs an action, shows its refusal, and reloads the register when it went through. */
function useAction() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const run = async (action: () => Promise<Outcome>) => {
    setPending(true);
    setError(null);
    try {
      const result = await action();
      if (!result.ok) {
        setError(result.error);
        return false;
      }
      await router.invalidate();
      return true;
    } finally {
      setPending(false);
    }
  };
  return { run, error, pending };
}

function Refusal({ error }: { error: string | null }) {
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
  const field = (name: keyof typeof form, label: MessageKey, input: React.ReactNode) => (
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
      <Button type="submit" disabled={pending}>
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
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${id}-kind`}>{t("register.columns.kind")}</Label>
            <select
              id={`${id}-kind`}
              className={selectClass}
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
        </div>
      )}
    </form>
  );
}

export function CodesPanel({ projectId, codes }: { projectId: string; codes: Register["codes"] }) {
  const t = useT();
  const id = useId();
  const map = useServerFn(mapReviewCode);
  const { run, error } = useAction();
  const [added, setAdded] = useState("");
  const meanings = ["accepted", "resubmit", "refused"] as const;
  return (
    <div className="flex flex-col gap-3 rounded-md border p-4">
      <table className="text-sm" aria-label={t("register.codes.open")}>
        <thead className="text-left text-muted-foreground">
          <tr>
            <th className="pr-6 font-medium">{t("register.codes.code")}</th>
            <th className="font-medium">{t("register.columns.meaning")}</th>
          </tr>
        </thead>
        <tbody>
          {codes.map((c) => (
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
          if (await run(() => map({ data: { projectId, code: added, meaning: "accepted" } })))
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
}: {
  row: RegisterRow;
  roles: ProjectRole[];
  today: string;
  projectId: string;
}) {
  const t = useT();
  const record = useServerFn(recordIndexEvent);
  const { run, error, pending } = useAction();
  const [index, setIndex] = useState(
    row.index && !row.nextIndex ? row.index : nextIndexName(row.nextIndex ? row.index : null),
  );
  const [date, setDate] = useState(today);
  const act = (kind: Parameters<typeof record>[0]["data"]["kind"], extra = {}) =>
    run(() => record({ data: { entryId: row.entryId, kind, ...extra } }));

  let action: React.ReactNode = null;
  if (row.step === "drafting" && has(roles, "producer"))
    action = (
      <form
        className="flex gap-1"
        onSubmit={(e) => {
          e.preventDefault();
          void act("drafted", { index });
        }}
      >
        <Input
          aria-label={t("register.actions.index")}
          className="h-8 w-14"
          required
          value={index}
          onChange={(e) => setIndex(e.target.value)}
        />
        <Button size="sm" disabled={pending}>
          {t("register.actions.recordIndex")}
        </Button>
      </form>
    );
  else if (row.step === "verification" && has(roles, "checker"))
    action = (
      <Button size="sm" disabled={pending} onClick={() => act("verified")}>
        {t("register.actions.verify")}
      </Button>
    );
  else if (row.step === "approval" && has(roles, "approver"))
    action = (
      <Button size="sm" disabled={pending} onClick={() => act("approved")}>
        {t("register.actions.approve")}
      </Button>
    );
  else if (row.step === "deposit" && has(roles, "producer", "change_manager"))
    action = (
      <form
        className="flex gap-1"
        onSubmit={(e) => {
          e.preventDefault();
          void act("deposited", { occurredOn: date });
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
        <Button size="sm" disabled={pending}>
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
    action = (
      <Link to="." search={(s) => ({ ...s, panel: "codes" })} className="underline">
        {t("register.codes.open")}
      </Link>
    );
  return (
    <div className="flex flex-col gap-1">
      {action}
      <Refusal error={error} />
    </div>
  );
}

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
          if (!chosen?.name.toLowerCase().endsWith(".xlsx")) return;
          const data = new FormData();
          data.set("projectId", projectId);
          data.set("file", chosen);
          const preview = await previewReviewSheet({ data });
          if (!preview.ok) return setError(preview.error);
          const initial = initialMapping(preview.sheets, preview.saved);
          setSheets(preview.sheets);
          setSaved(preview.saved);
          setSheet(initial.sheet);
          setMapping(initial.mapping);
        }}
      />
      {sheets && !saved && (
        <SheetMapping
          sheets={sheets}
          sheet={sheet}
          onSheet={setSheet}
          mapping={mapping}
          onMapping={setMapping}
        />
      )}
      {file && (!isSheet || sheets) && (
        <div className="flex gap-1">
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

export function EntryDetail({
  projectId,
  entry,
  roles,
  today,
}: {
  projectId: string;
  entry: Entry;
  roles: ProjectRole[];
  today: string;
}) {
  const t = useT();
  const id = useId();
  const record = useServerFn(recordIndexEvent);
  const sort = useServerFn(sortRemarks);
  const status = useServerFn(recordStatus);
  const pin = useServerFn(pinEntry);
  const { run, error, pending } = useAction();
  const [selected, setSelected] = useState<string[]>([]);
  const [reason, setReason] = useState("");
  const [recorded, setRecorded] = useState({ status: "", reason: "" });
  const [pinned, setPinned] = useState({ position: "", reason: "" });
  const { row } = entry;
  const returnStep =
    (row.step === "verification" && has(roles, "checker") && "verification_returned") ||
    (row.step === "approval" && has(roles, "approver") && "approval_returned") ||
    null;
  const sortSome = async (ids: string[], action: "reply_only" | "rework") => {
    if (await run(() => sort({ data: { commentIds: ids, action } }))) setSelected([]);
  };

  return (
    <section aria-label={t("register.detailLabel")} className="flex flex-col gap-4 border-t pt-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold tracking-tight">{row.title}</h2>
          <div className="font-mono text-xs text-muted-foreground">{row.code}</div>
        </div>
        <HolderChip row={row} />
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
            <RowAction row={row} roles={roles} today={today} projectId={projectId} />
          )
        }
      />
      <Refusal error={error} />

      {returnStep && (
        <form
          className="flex items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void run(() => record({ data: { entryId: row.entryId, kind: returnStep, reason } }));
          }}
        >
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
          <Button variant="outline" disabled={pending}>
            {t("register.actions.returnIt")}
          </Button>
        </form>
      )}

      {entry.remarks.length > 0 && (
        <>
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
                  <td className="py-2 pr-3">{remark.text}</td>
                  <td className="py-2 pr-3 whitespace-nowrap" data-testid="sort">
                    {t(`register.sort.${remark.action}`)}
                    {remark.action === "to_sort" && remark.proposed && (
                      <div className="text-xs text-muted-foreground">
                        {t("register.sort.proposed", {
                          action: t(`register.sort.${remark.proposed}`),
                        })}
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
