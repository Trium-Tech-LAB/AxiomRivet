import { createFileRoute, Link, useNavigate, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useId, useState } from "react";
import { SourceButton } from "@/components/source/SourceViewer";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { type MessageKey, useLocale, useT } from "@/i18n";
import {
  ALL_CAUSES,
  CAUSES,
  filterRefusals,
  REFUSAL_KINDS,
  REGISTER_KINDS,
  type RefusalFilter,
  type RefusalRow,
  refusalFilterSchema,
} from "@/lib/refusals/list";
import { exportRefusalSheet, getRefusals, withdrawRefusal } from "@/lib/refusals/refusals";
import { NOT_RECORDED } from "@/lib/reviewers/reviewers";
import { selectClass } from "@/lib/utils";
import type { ProjectRole } from "@/lib/workflow/workflow";

// R12b: both kinds of refusal in one list, filtered by kind, cause, party, work package, document
// and period; each line opens the document at its index or the remark at its place.

export const Route = createFileRoute("/_app/projects/$projectId_/refusals")({
  validateSearch: refusalFilterSchema,
  loader: ({ params }) => getRefusals({ data: { projectId: params.projectId } }),
  component: RefusalsScreen,
});

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

function RefusalsScreen() {
  const t = useT();
  const id = useId();
  const date = new Intl.DateTimeFormat(useLocale(), { dateStyle: "short" });
  const { projectId } = Route.useParams();
  const { external } = Route.useRouteContext();
  const { rows, workPackages, parties, roles, reviewers } = Route.useLoaderData();
  const filter = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const runExport = useServerFn(exportRefusalSheet);
  const shown = filterRefusals(rows, filter);
  const set = (key: keyof RefusalFilter, value: string) =>
    navigate({ search: (s) => ({ ...s, [key]: value || undefined }) });
  const partyName = (partyId: string | null) => {
    const party = parties.find((p) => p.id === partyId);
    return party ? (party.name ?? t("parties.kinds.internal")) : "";
  };
  const documents = [
    ...new Map(
      rows.flatMap((r) => (r.documentCode ? [[r.documentCode, r.title ?? r.documentCode]] : [])),
    ),
  ].sort(([a], [b]) => a.localeCompare(b));
  const causes = filter.kind ? CAUSES[filter.kind] : ALL_CAUSES;

  const select = (
    key: "kind" | "cause" | "party" | "wp" | "doc" | "type" | "reviewer",
    label: MessageKey,
    options: (readonly [string, string])[],
  ) => (
    <div className="flex flex-col gap-1">
      <Label htmlFor={`${id}-${key}`}>{t(label)}</Label>
      <select
        id={`${id}-${key}`}
        className={selectClass}
        value={filter[key] ?? ""}
        onChange={(e) => set(key, e.target.value)}
      >
        <option value="">{t("refusals.all")}</option>
        {options.map(([value, text]) => (
          <option key={value} value={value}>
            {text}
          </option>
        ))}
      </select>
    </div>
  );

  return (
    <section className="flex max-w-6xl flex-col gap-6 px-5 pt-2 pb-10">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-[1.75rem] leading-tight font-bold tracking-tight">
          {t("refusals.title")}
        </h1>
        <Button
          variant="outline"
          size="sm"
          onClick={async () => {
            const { fileName, base64 } = await runExport({ data: { projectId, filter } });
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
          {t("refusals.export.button")}
        </Button>
      </div>

      <div className="flex flex-wrap items-end gap-3">
        {/* R99: the refused remarks of a reviewer's files; our refusals of an index have none. */}
        {reviewers.length > 0 &&
          select("reviewer", "reviewers.filter", [
            ...reviewers.map((r) => [r.id, r.label] as const),
            [NOT_RECORDED, t("reviewers.notRecorded")] as const,
          ])}
        {select(
          "kind",
          "refusals.columns.kind",
          REFUSAL_KINDS.map((k) => [k, t(`refusals.kinds.${k}`)] as const),
        )}
        {select(
          "cause",
          "refusals.columns.cause",
          causes.map((c) => [c, t(`refusals.causes.${c}`)] as const),
        )}
        {select(
          "party",
          "refusals.columns.party",
          parties.map((p) => [p.id, partyName(p.id)] as const),
        )}
        {select(
          "wp",
          "refusals.columns.workPackage",
          workPackages.map((w) => [w.id, w.code] as const),
        )}
        {select(
          "doc",
          "refusals.columns.document",
          documents.map(([code, title]) => [code, title === code ? code : `${title} · ${code}`]),
        )}
        {select(
          "type",
          "refusals.columns.type",
          REGISTER_KINDS.map((k) => [k, t(`register.kinds.${k}`)] as const),
        )}
        {(["from", "to"] as const).map((key) => (
          <div key={key} className="flex flex-col gap-1">
            <Label htmlFor={`${id}-${key}`}>{t(`refusals.${key}`)}</Label>
            <Input
              id={`${id}-${key}`}
              type="date"
              className="w-40"
              value={filter[key] ?? ""}
              onChange={(e) => set(key, e.target.value)}
            />
          </div>
        ))}
        {Object.values(filter).some(Boolean) && (
          <Link to="." search={{}} className="pb-2 text-sm text-link hover:underline">
            {t("refusals.clear")}
          </Link>
        )}
      </div>

      {shown.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("refusals.empty")}</p>
      ) : (
        <div className="overflow-x-auto rounded-xl border">
          <table className="w-full text-sm" aria-label={t("refusals.title")}>
            <thead className="bg-muted text-left text-xs text-muted-foreground">
              <tr>
                {(
                  ["date", "kind", "document", "index", "cause", "workPackage", "party"] as const
                ).map((c) => (
                  <th key={c} className="px-3 py-2.5 font-semibold">
                    {t(`refusals.columns.${c}`)}
                  </th>
                ))}
                <th className="px-3 py-2.5">
                  <span className="sr-only">{t("refusals.show")}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.id} className="border-t align-top" data-testid="refusal">
                  <td className="px-3 py-3 whitespace-nowrap tabular-nums">
                    {date.format(new Date(r.at))}
                  </td>
                  <td className="px-3 py-3">{t(`refusals.kinds.${r.kind}`)}</td>
                  <td className="px-3 py-3">
                    <div className="font-semibold">{r.title ?? r.documentCode}</div>
                    {r.title && (
                      <div className="font-mono text-xs text-muted-foreground">
                        {r.documentCode}
                      </div>
                    )}
                    {r.remark && (
                      <div className="mt-1 max-w-md text-muted-foreground">«{r.remark.text}»</div>
                    )}
                  </td>
                  <td className="px-3 py-3 font-semibold" data-testid="refusal-index">
                    {r.index}
                  </td>
                  <td className="px-3 py-3">
                    <span data-testid="refusal-cause">{t(`refusals.causes.${r.cause}`)}</span>
                    {r.note && <div className="max-w-sm text-muted-foreground">{r.note}</div>}
                  </td>
                  <td className="px-3 py-3">
                    {workPackages.find((w) => w.id === r.workPackageId)?.code}
                  </td>
                  <td className="px-3 py-3">{partyName(r.partyId)}</td>
                  <td className="px-3 py-3">
                    <div className="flex items-start gap-2">
                      <OpenLine row={r} projectId={projectId} external={external} />
                      {!external && <Withdraw row={r} roles={roles} />}
                    </div>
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

/** The document at its index (its register entry), or the remark at its place in its source. */
function OpenLine({
  row,
  projectId,
  external,
}: {
  row: RefusalRow;
  projectId: string;
  external: boolean;
}) {
  const t = useT();
  if (row.remark)
    return (
      <SourceButton
        source={
          row.remark.fragmentId
            ? { fragmentId: row.remark.fragmentId }
            : { documentId: row.remark.documentId }
        }
      />
    );
  if (!row.entryId) return null;
  return external ? (
    <Link
      to="/projects/$projectId/office"
      params={{ projectId }}
      className={buttonVariants({ variant: "outline", size: "sm" })}
    >
      {t("refusals.show")}
    </Link>
  ) : (
    <Link
      to="/projects/$projectId/register"
      params={{ projectId }}
      search={{ entry: row.entryId }}
      className={buttonVariants({ variant: "outline", size: "sm" })}
    >
      {t("refusals.show")}
    </Link>
  );
}

/** A refusal recorded by mistake is withdrawn with its reason; the database checks the role. */
function Withdraw({ row, roles }: { row: RefusalRow; roles: ProjectRole[] }) {
  const t = useT();
  const id = useId();
  const router = useRouter();
  const withdraw = useServerFn(withdrawRefusal);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const allowed =
    row.kind === "index_returned"
      ? roles.some((r) => r === "checker" || r === "approver")
      : roles.some((r) => ["producer", "change_manager", "checker", "approver"].includes(r));
  if (!allowed) return null;
  return (
    <details className="text-sm">
      <summary className="w-fit cursor-pointer text-muted-foreground hover:text-foreground">
        {t("refusals.withdraw")}
      </summary>
      <form
        className="mt-2 flex items-end gap-2"
        onSubmit={async (e) => {
          e.preventDefault();
          const result = await withdraw({ data: { refusalId: row.id, reason } });
          if (result.ok) await router.invalidate();
          else setError(result.error);
        }}
      >
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-reason`}>{t("refusals.withdrawReason")}</Label>
          <Input
            id={`${id}-reason`}
            className="w-56"
            required
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </div>
        <Button size="sm" variant="outline">
          {t("refusals.withdraw")}
        </Button>
      </form>
      {error && (
        <Alert variant="destructive" role="status" className="mt-2">
          <AlertDescription>{t(`register.errors.${error}` as MessageKey)}</AlertDescription>
        </Alert>
      )}
    </details>
  );
}
