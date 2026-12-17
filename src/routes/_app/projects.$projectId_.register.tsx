import { createFileRoute, Link } from "@tanstack/react-router";
import { FileSpreadsheet, Plus, Tags, Upload } from "lucide-react";
import { useState } from "react";
import { z } from "zod";
import { TransmittalPanel } from "@/components/deposit-check/DepositCheck";
import { AddedEntriesPanel } from "@/components/office/Additions";
import { ArrivalAnalysesPanel } from "@/components/office/Analyses";
import { PARTY_ICON, partyColor } from "@/components/Party";
import { CalibrationPanel } from "@/components/register/Calibration";
import { HolderChip, Track } from "@/components/register/Lifecycle";
import {
  AddEntryForm,
  CodesPanel,
  EntryDetail,
  ExportRegisterButton,
  FormChecks,
  ListImport,
  ReviewersContext,
  RowAction,
} from "@/components/register/RegisterParts";
import { SteeringPanel } from "@/components/register/Steering";
import { ReviewerFilter } from "@/components/reviewers/ReviewerFilter";
import { SimpleAdditions } from "@/components/simple/SimpleAdditions";
import { type Acted, SimpleDecision } from "@/components/simple/SimpleDecision";
import { SimpleFind } from "@/components/simple/SimpleFind";
import { ScreenTour } from "@/components/tour/Tour";
import { buttonVariants } from "@/components/ui/button";
import { useLocale, useT } from "@/i18n";
import { getNotes } from "@/lib/calc-note/notes";
import { getEntryLinks } from "@/lib/links/links";
import { getAddedEntries } from "@/lib/office/additions";
import { getArrivalAnalyses } from "@/lib/office/analyses-ours";
import { getProject } from "@/lib/projects";
import { placedLabel } from "@/lib/register/placed";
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
import { keptByReviewer, reviewerFilterSchema } from "@/lib/reviewers/reviewers";
import { getEntryDocuments, getMyWork, getProjectPeople } from "@/lib/simple/people";
import { SIMPLE_DECISION_STEPS } from "@/lib/simple/today";
import { cn } from "@/lib/utils";

const searchSchema = z.object({
  wp: z.string().max(40).optional(),
  status: z.enum([...STATUSES, "late"]).optional(),
  holder: z.enum(HOLDERS).optional(),
  entry: z.uuid().optional(),
  panel: z.enum(["add", "list", "codes", "transmittal"]).optional(),
  reviewer: reviewerFilterSchema.optional(),
  /** The simple interface opens an entry's complete view with this (docs/UI-SIMPLE.md). */
  full: z.boolean().optional(),
  /** The simple interface's list of the documents design offices added, one at a time (R143). */
  added: z.boolean().optional(),
});

export const Route = createFileRoute("/_app/projects/$projectId_/register")({
  validateSearch: searchSchema,
  loaderDeps: ({ search }) => ({ entry: search.entry, full: search.full, added: search.added }),
  loader: async ({ params, deps, context }) => {
    const data = { projectId: params.projectId };
    // The simple interface decides one entry at a time, beside its document: it reads the note
    // of the entry and the members who did each step (docs/UI-SIMPLE.md).
    const simple = context.preferences.uiMode === "simple" && deps.entry && !deps.full;
    const [project, register, links, added, analyses, notes, people, documents, work] =
      await Promise.all([
        getProject({ data }),
        getRegister({ data: { ...data, entryId: deps.entry } }),
        deps.entry ? getEntryLinks({ data: { ...data, entryId: deps.entry } }) : null,
        // R143: the entries design offices added, to confirm or refuse.
        getAddedEntries({ data }),
        // R143: the analyses run on their deposits without a click.
        getArrivalAnalyses({ data }),
        simple ? getNotes({ data }) : null,
        simple ? getProjectPeople({ data }) : null,
        simple && deps.entry ? getEntryDocuments({ data: { entryId: deps.entry } }) : null,
        simple ? getMyWork({ data }) : null,
      ]);
    // The additions decided one at a time; each loads its own file when it is shown.
    const additionsScreen =
      context.preferences.uiMode === "simple" && Boolean(deps.added) && !deps.full && !deps.entry;
    return {
      project,
      register,
      links,
      added,
      analyses,
      notes,
      people,
      documents,
      work,
      additionsScreen,
    };
  },
  component: RegisterScreen,
});

const PANELS = [
  ["add", "register.add.open", Plus],
  ["list", "register.list.open", Upload],
  ["codes", "register.codes.open", Tags],
  ["transmittal", "transmittal.title", FileSpreadsheet],
] as const;

function RegisterScreen() {
  const t = useT();
  const locale = useLocale();
  const {
    project,
    register,
    links,
    added,
    analyses,
    notes,
    people,
    documents,
    work,
    additionsScreen,
  } = Route.useLoaderData();
  const search = Route.useSearch();
  const { uiMode } = Route.useRouteContext().preferences;
  const decided = register.entry;
  // The act just recorded in the simple interface: the entry has moved on to its next step, and
  // the person still sees what they did and the next entry to decide.
  // The step it was decided at is kept: a return moves the entry back to drafting.
  const [acted, setActed] = useState<{ entryId: string; kind: Acted; step: string } | null>(null);
  const actedHere = acted && decided && acted.entryId === decided.row.entryId ? acted : null;
  if (additionsScreen && search.added)
    return <SimpleAdditions projectId={project.id} added={added} analyses={analyses} />;
  if (
    uiMode === "simple" &&
    !search.full &&
    decided &&
    (actedHere || (SIMPLE_DECISION_STEPS as readonly string[]).includes(decided.row.step))
  )
    return (
      <SimpleDecision
        projectId={project.id}
        register={register}
        entry={decided}
        notes={notes}
        people={people}
        documents={documents ?? []}
        verifiedByMe={work?.verified ?? []}
        draftedByMe={work?.drafted ?? []}
        acted={actedHere?.kind ?? null}
        actedAt={actedHere?.step ?? null}
        onActed={(kind) => setActed({ entryId: decided.row.entryId, kind, step: decided.row.step })}
      />
    );
  const { rows, today, workPackages, roles } = register;
  const packageName = (id: string) =>
    id === NO_WORK_PACKAGE
      ? t("register.common")
      : (workPackages.find((w) => w.id === id)?.code ?? id);
  const filter = { workPackage: search.wp, status: search.status, holder: search.holder };
  // R99: the entries with a file of that reviewer, on any of their indices.
  const shown = list(rows, filter, today).filter((r) =>
    keptByReviewer(register.reviewerKeys[r.entryId], search.reviewer),
  );
  const date = new Intl.DateTimeFormat(locale, { dateStyle: "short", timeZone: "UTC" });

  return (
    <ReviewersContext.Provider
      value={{ reviewers: register.reviewers, keeps: register.keepsReviewers }}
    >
      <FormChecks>
        <section className="flex max-w-6xl flex-col gap-6 px-5 pt-2 pb-10">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <h1 className="text-[1.75rem] leading-tight font-bold tracking-tight">
              {t("register.title")}
            </h1>
            <div className="flex flex-wrap gap-2" data-tour="documentsTools">
              {PANELS.map(([panel, label, Icon]) => (
                <Link
                  key={panel}
                  to="."
                  search={{ ...search, panel: search.panel === panel ? undefined : panel }}
                  className={buttonVariants({
                    variant: search.panel === panel ? "default" : "outline",
                  })}
                >
                  <Icon aria-hidden />
                  {t(label)}
                </Link>
              ))}
              <ExportRegisterButton projectId={project.id} />
            </div>
          </div>

          {uiMode === "simple" && !search.full && (
            <>
              <ScreenTour screen="documents" />
              <SimpleFind projectId={project.id} />
            </>
          )}
          {/* The help mode of the simple interface explains each block (data-tour). */}
          {search.panel && (
            <div data-tour="documentsPanel">
              {search.panel === "add" && (
                <AddEntryForm projectId={project.id} workPackages={workPackages} />
              )}
              {search.panel === "list" && <ListImport projectId={project.id} />}
              {search.panel === "transmittal" && <TransmittalPanel projectId={project.id} />}
              {search.panel === "codes" && (
                <CodesPanel
                  projectId={project.id}
                  codes={register.codes}
                  reviewers={register.reviewers}
                  keeps={register.keepsReviewers}
                />
              )}
            </div>
          )}
          <div className="empty:hidden" data-tour="documentsAdded">
            <AddedEntriesPanel added={added} />
          </div>
          <div className="empty:hidden" data-tour="documentsAnalyses">
            <ArrivalAnalysesPanel analyses={analyses} />
          </div>
          {register.internal && (
            <div data-tour="documentsCalibration">
              <CalibrationPanel
                projectId={project.id}
                calibration={register.calibration}
                workPackages={workPackages}
                canManage={
                  register.fullAccess &&
                  (roles.includes("change_manager") || roles.includes("administrator"))
                }
              />
            </div>
          )}

          {rows.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("register.empty")}</p>
          ) : (
            <>
              <div
                className="flex flex-wrap items-center gap-3 text-sm"
                data-tour="documentsFilters"
              >
                <ReviewerFilter reviewers={register.reviewers} value={search.reviewer} />
                <fieldset
                  aria-label={t("register.holderFilter")}
                  className="inline-flex gap-0.5 rounded-lg bg-muted p-[3px]"
                >
                  {([undefined, ...HOLDERS] as const).map((holder) => {
                    const Icon = holder && PARTY_ICON[holder];
                    return (
                      <Link
                        key={holder ?? "all"}
                        to="."
                        search={{ ...search, holder, entry: undefined }}
                        activeOptions={{ includeSearch: true, explicitUndefined: true }}
                        className="flex min-h-9 items-center gap-1.5 rounded-md px-3 font-medium text-muted-foreground hover:text-foreground aria-[current=page]:bg-card aria-[current=page]:text-foreground aria-[current=page]:shadow-sm"
                      >
                        {Icon && (
                          <Icon
                            aria-hidden
                            className="size-4"
                            style={{ color: partyColor(holder) }}
                          />
                        )}
                        {holder ? t(`register.holders.${holder}`) : t("register.allHolders")}
                        <span className="text-muted-foreground tabular-nums">
                          {holder ? rows.filter((r) => r.holder === holder).length : rows.length}
                        </span>
                      </Link>
                    );
                  })}
                </fieldset>
                {(search.wp || search.status) && (
                  <Link
                    to="."
                    search={{ holder: search.holder, reviewer: search.reviewer }}
                    className="text-link hover:underline"
                  >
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

              {/* Scrolls sideways on its own on a narrow screen, reachable with the keyboard. */}
              <section
                className="overflow-x-auto rounded-xl border"
                aria-label={t("register.scrollLabel")}
                data-tour="documentsList"
                // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling region must take focus to scroll by keyboard.
                tabIndex={0}
              >
                <table className="w-full text-sm" aria-label={t("register.listLabel")}>
                  <thead className="bg-muted text-left text-xs text-muted-foreground">
                    <tr>
                      {(
                        [
                          "rank",
                          "title",
                          "index",
                          "holder",
                          "step",
                          "due",
                          "status",
                          "action",
                        ] as const
                      ).map((c) => (
                        <th key={c} className="px-3 py-2.5 font-semibold">
                          {t(`register.columns.${c}`)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map((row) => (
                      <tr
                        key={row.entryId}
                        className={cn(
                          "border-t align-top",
                          search.entry === row.entryId && "bg-selected",
                        )}
                        data-testid={`entry-${row.code}`}
                      >
                        <td className="px-3 py-3 tabular-nums">
                          {row.rank ?? ""}
                          {row.placedBy && (
                            <div
                              className="mt-0.5 w-24 text-xs text-muted-foreground"
                              data-testid="placed-by"
                            >
                              {placedLabel(t, row.placedBy)}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-3">
                          <Link
                            to="."
                            search={{ ...search, entry: row.entryId }}
                            className="font-semibold hover:underline"
                          >
                            {row.title}
                          </Link>
                          <div className="font-mono text-xs text-muted-foreground">{row.code}</div>
                        </td>
                        <td className="px-3 py-3 font-semibold" data-testid="index">
                          {row.index ?? ""}
                          {row.nextIndex && (
                            <span className="font-normal text-muted-foreground">
                              {" "}
                              → {t("register.nextIndex")}
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-3">
                          <HolderChip row={row} />
                        </td>
                        <td className="px-3 py-4">
                          <Track step={row.step} />
                        </td>
                        <td className="px-3 py-3 whitespace-nowrap tabular-nums">
                          {row.plannedOn && date.format(new Date(row.plannedOn))}
                          {isLate(row, today) && (
                            <div className="mt-1 w-fit rounded-md bg-late-soft px-1.5 text-xs font-semibold text-late">
                              {t("register.late")}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-3">
                          <span data-testid="status">
                            {t(`register.statuses.${statusOf(row)}`)}
                          </span>
                          {register.waitingForAnswer.includes(row.entryId) && (
                            <div
                              className="mt-1 w-fit rounded-md bg-muted px-1.5 text-xs font-semibold"
                              data-testid="waiting-for-answer"
                            >
                              {t("pmQuestions.waiting")}
                            </div>
                          )}
                          <div className="text-xs text-muted-foreground">
                            {row.recordedStatus
                              ? `${t("register.recorded", { reason: row.recordedReason ?? "" })} · ${t("register.derived", { status: t(`register.statuses.${row.derivedStatus}`) })}`
                              : t(`register.reasons.${row.derivedReason}`, {
                                  code: row.latestCode ?? "",
                                })}
                          </div>
                        </td>
                        <td className="px-3 py-3">
                          <RowAction
                            key={`${row.step}-${row.index}`}
                            row={row}
                            roles={roles}
                            today={today}
                            projectId={project.id}
                            office={register.offices[row.entryId]}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </section>

              <table
                className="w-full max-w-2xl text-sm"
                aria-label={t("register.countsLabel")}
                data-tour="documentsCounts"
              >
                <thead className="text-left text-xs text-muted-foreground">
                  <tr>
                    <th className="py-1 font-semibold">{t("register.columns.workPackage")}</th>
                    {(["to_do", "in_progress", "validated", "late"] as const).map((s) => (
                      <th key={s} className="py-1 text-right font-semibold">
                        {s === "late" ? t("register.late") : t(`register.statuses.${s}`)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {counts(rows, today).map((c) => (
                    <tr key={c.workPackage} className="border-t">
                      <td className="py-1.5">{packageName(c.workPackage)}</td>
                      {(["to_do", "in_progress", "validated", "late"] as const).map((s) => (
                        <td key={s} className="py-1.5 text-right tabular-nums">
                          <Link
                            to="."
                            search={{ ...search, wp: c.workPackage, status: s, entry: undefined }}
                            className={cn(
                              "text-link hover:underline",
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
            </>
          )}

          {register.entry && (
            <div className="flex flex-col gap-6" data-tour="documentsEntry">
              <EntryDetail
                projectId={project.id}
                entry={register.entry}
                roles={roles}
                today={today}
                office={register.offices[register.entry.row.entryId]}
                parties={register.parties}
                links={links}
                internal={register.internal}
              />
              {register.internal && (
                <SteeringPanel
                  projectId={project.id}
                  entry={register.entry}
                  rows={rows}
                  canWrite={roles.includes("change_manager")}
                  today={today}
                />
              )}
            </div>
          )}
        </section>
      </FormChecks>
    </ReviewersContext.Provider>
  );
}
