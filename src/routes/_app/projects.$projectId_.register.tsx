import { createFileRoute, Link } from "@tanstack/react-router";
import { z } from "zod";
import {
  AddEntryForm,
  CodesPanel,
  EntryDetail,
  ExportRegisterButton,
  ListImport,
  RowAction,
} from "@/components/register/RegisterParts";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { useT } from "@/i18n";
import { getProject } from "@/lib/projects";
import {
  counts,
  HOLDERS,
  isLate,
  list,
  NO_WORK_PACKAGE,
  STATUSES,
  statusOf,
} from "@/lib/register/rank";
import { getRegister } from "@/lib/register/register";
import { cn } from "@/lib/utils";

const searchSchema = z.object({
  wp: z.string().max(40).optional(),
  status: z.enum([...STATUSES, "late"]).optional(),
  holder: z.enum(HOLDERS).optional(),
  entry: z.uuid().optional(),
  panel: z.enum(["add", "list", "codes"]).optional(),
});

export const Route = createFileRoute("/_app/projects/$projectId_/register")({
  validateSearch: searchSchema,
  loaderDeps: ({ search }) => ({ entry: search.entry }),
  loader: async ({ params, deps }) => {
    const data = { projectId: params.projectId };
    const [project, register] = await Promise.all([
      getProject({ data }),
      getRegister({ data: { ...data, entryId: deps.entry } }),
    ]);
    return { project, register };
  },
  component: RegisterScreen,
});

const selectClass = "h-9 rounded-md border bg-background px-2 text-sm";
const PANELS = [
  ["add", "register.add.open"],
  ["list", "register.list.open"],
  ["codes", "register.codes.open"],
] as const;

function RegisterScreen() {
  const t = useT();
  const { project, register } = Route.useLoaderData();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const { rows, today, workPackages, roles } = register;
  const packageName = (id: string) =>
    id === NO_WORK_PACKAGE
      ? t("register.common")
      : (workPackages.find((w) => w.id === id)?.code ?? id);
  const filter = { workPackage: search.wp, status: search.status, holder: search.holder };
  const shown = list(rows, filter, today);

  return (
    <section className="mx-auto flex max-w-6xl flex-col gap-8 px-6 py-10">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <Link
            to="/projects/$projectId"
            params={{ projectId: project.id }}
            className="text-sm text-muted-foreground hover:underline"
          >
            {project.name}
          </Link>
          <h1 className="text-2xl font-semibold tracking-tight">{t("register.title")}</h1>
        </div>
        <div className="flex flex-wrap gap-2">
          {PANELS.map(([panel, label]) => (
            <Link
              key={panel}
              to="."
              search={{ ...search, panel: search.panel === panel ? undefined : panel }}
              className={buttonVariants({
                variant: search.panel === panel ? "default" : "outline",
                size: "sm",
              })}
            >
              {t(label)}
            </Link>
          ))}
          <ExportRegisterButton projectId={project.id} />
        </div>
      </div>

      {search.panel === "add" && (
        <AddEntryForm projectId={project.id} workPackages={workPackages} />
      )}
      {search.panel === "list" && <ListImport projectId={project.id} />}
      {search.panel === "codes" && <CodesPanel projectId={project.id} codes={register.codes} />}

      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("register.empty")}</p>
      ) : (
        <>
          <table className="w-full text-sm" aria-label={t("register.countsLabel")}>
            <thead className="text-left text-muted-foreground">
              <tr>
                <th className="py-1 font-medium">{t("register.columns.workPackage")}</th>
                {(["to_do", "in_progress", "validated", "late"] as const).map((s) => (
                  <th key={s} className="py-1 text-right font-medium">
                    {s === "late" ? t("register.late") : t(`register.statuses.${s}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {counts(rows, today).map((c) => (
                <tr key={c.workPackage} className="border-t">
                  <td className="py-1">{packageName(c.workPackage)}</td>
                  {(["to_do", "in_progress", "validated", "late"] as const).map((s) => (
                    <td key={s} className="py-1 text-right tabular-nums">
                      <Link
                        to="."
                        search={{ ...search, wp: c.workPackage, status: s, entry: undefined }}
                        className={cn(
                          "hover:underline",
                          search.wp === c.workPackage && search.status === s && "font-semibold",
                        )}
                        data-testid={`count-${c.workPackage}-${s}`}
                      >
                        {c[s]}
                      </Link>
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>

          <div className="flex flex-wrap items-center gap-3 text-sm">
            <label className="flex items-center gap-2">
              {t("register.holderFilter")}
              <select
                className={selectClass}
                value={search.holder ?? ""}
                onChange={(event) =>
                  navigate({
                    search: {
                      ...search,
                      holder: (event.target.value || undefined) as (typeof HOLDERS)[number],
                    },
                  })
                }
              >
                <option value="">{t("register.allHolders")}</option>
                {HOLDERS.map((h) => (
                  <option key={h} value={h}>
                    {t(`register.holders.${h}`)}
                  </option>
                ))}
              </select>
            </label>
            {(search.wp || search.status) && (
              <Link to="." search={{ holder: search.holder }} className="hover:underline">
                {[
                  search.wp && packageName(search.wp),
                  search.status &&
                    (search.status === "late"
                      ? t("register.late")
                      : t(`register.statuses.${search.status}`)),
                ]
                  .filter(Boolean)
                  .join(" · ")}{" "}
                · {t("register.clearFilter")}
              </Link>
            )}
          </div>

          <table className="w-full text-sm" aria-label={t("register.listLabel")}>
            <thead className="text-left text-muted-foreground">
              <tr>
                {(
                  [
                    "rank",
                    "code",
                    "title",
                    "index",
                    "holder",
                    "step",
                    "due",
                    "status",
                    "placedBy",
                    "action",
                  ] as const
                ).map((c) => (
                  <th key={c} className="py-1 pr-3 font-medium">
                    {t(`register.columns.${c}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {shown.map((row) => (
                <tr
                  key={row.entryId}
                  className={cn("border-t align-top", search.entry === row.entryId && "bg-muted")}
                  data-testid={`entry-${row.code}`}
                >
                  <td className="py-2 pr-3 tabular-nums">{row.rank ?? ""}</td>
                  <td className="py-2 pr-3 font-medium">
                    <Link
                      to="."
                      search={{ ...search, entry: row.entryId }}
                      className="hover:underline"
                    >
                      {row.code}
                    </Link>
                  </td>
                  <td className="py-2 pr-3">{row.title}</td>
                  <td className="py-2 pr-3" data-testid="index">
                    {row.index ?? ""}
                    {row.nextIndex && (
                      <span className="text-muted-foreground"> → {t("register.nextIndex")}</span>
                    )}
                  </td>
                  <td className="py-2 pr-3" data-testid="holder">
                    {row.holder ? t(`register.holders.${row.holder}`) : ""}
                  </td>
                  <td className="py-2 pr-3" data-testid="step">
                    {t(`register.steps.${row.step}`)}
                  </td>
                  <td className="py-2 pr-3 tabular-nums">{row.plannedOn ?? ""}</td>
                  <td className="py-2 pr-3">
                    <span data-testid="status">{t(`register.statuses.${statusOf(row)}`)}</span>{" "}
                    {isLate(row, today) && (
                      <Badge variant="destructive">{t("register.late")}</Badge>
                    )}
                    <div className="text-xs text-muted-foreground">
                      {row.recordedStatus
                        ? `${t("register.recorded", { reason: row.recordedReason ?? "" })} · ${t("register.derived", { status: t(`register.statuses.${row.derivedStatus}`) })}`
                        : t(`register.reasons.${row.derivedReason}`, {
                            code: row.latestCode ?? "",
                          })}
                    </div>
                  </td>
                  <td className="py-2 pr-3 text-xs" data-testid="placed-by">
                    {row.placedBy &&
                      t(`register.criteria.c${row.placedBy.criterion}`, {
                        value: row.placedBy.value,
                      })}
                  </td>
                  <td className="py-2">
                    <RowAction
                      key={`${row.step}-${row.index}`}
                      row={row}
                      roles={roles}
                      today={today}
                      projectId={project.id}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}

      {register.entry && (
        <EntryDetail projectId={project.id} entry={register.entry} roles={roles} />
      )}
    </section>
  );
}
