import type { SupabaseClient } from "@supabase/supabase-js";
import ExcelJS from "exceljs";
import { type Locale, type MessageKey, translate } from "../i18n";
import { verdictWordsOf } from "./assessment/verdict-words";
import { readChains } from "./chains/import.server";
import { readChainView } from "./chains/view.server";
import { revalidationReason } from "./checks/revalidation";
import { inputLabel, isFireSafetyRule, resultView } from "./checks/rules";
import type { Anchor } from "./comments/types";
import type { Database } from "./database.types";
import { heldPassage, readFragments } from "./reference/held";
import { readReferenceSettings } from "./reference/settings.server";
import { all } from "./tags/tags.server";
import { featureIndicative, validatedFeatures } from "./validation/features";

const COLUMNS = [
  { key: "comment", width: 50 },
  { key: "location", width: 24 },
  { key: "article", width: 18 },
  { key: "page", width: 8 },
  { key: "passage", width: 50 },
  { key: "technicalMerit", width: 22 },
  { key: "contractStatus", width: 26 },
  { key: "reply", width: 50 },
  { key: "status", width: 18 },
  { key: "model", width: 30 },
  // Remark follow-up (R37): recorded by people, the due date with its source.
  { key: "workPackage", width: 14 },
  { key: "assignee", width: 28 },
  { key: "dueOn", width: 12 },
  { key: "dueSource", width: 24 },
  { key: "followUp", width: 16 },
  { key: "followUpRecorded", width: 40 },
] as const;

const anchorLabel = (locale: Locale, anchor: Anchor) =>
  anchor.kind === "cell"
    ? translate(locale, "anchor.cell", { sheet: anchor.sheet, cell: anchor.cell })
    : anchor.kind === "pdf"
      ? translate(locale, "anchor.pdf", { page: anchor.page })
      : translate(locale, "anchor.bcf", { topic: anchor.topic });

/**
 * The response sheet of a project as an .xlsx file: one row per comment, in the order of the
 * review screen, from the latest assessment (invariant 6). Labels come from the catalog of
 * `locale`. Only a human decision shows as validated or rejected; every other row, assessed or
 * not, is marked "not validated".
 */
export async function buildResponseSheet(
  supabase: SupabaseClient<Database>,
  projectId: string,
  locale: Locale,
): Promise<Uint8Array> {
  return (await buildResponseExport(supabase, projectId, locale)).bytes;
}

/**
 * The same file, with the remarks whose reply it did not write: a reply that holds a verdict
 * word outside its cited passages (validated before the validation refused them, or recorded
 * around the screen) is never written by the tool (invariant 1); its cell says so instead.
 */
export async function buildResponseExport(
  supabase: SupabaseClient<Database>,
  projectId: string,
  locale: Locale,
): Promise<{ bytes: Uint8Array; withheld: string[]; written: string[] }> {
  // Paged: PostgREST returns at most max_rows per request.
  const comments = await all((from, to) =>
    supabase
      .from("comment")
      .select(
        "id, ordinal, anchor, original_text, current_assessment(technical_merit, contract_status, proposed_reply, status, origin, prompt_version, citation(ordinal, passage, fragment(article, page, phase, document(piece_kind_label))))",
      )
      .eq("project_id", projectId)
      .order("document_id")
      .order("ordinal")
      .order("id")
      .range(from, to),
  );
  const validated = await validatedFeatures(supabase);
  const readFollowUp = () =>
    all((from, to) =>
      supabase
        .rpc("remark_follow_up", { p_project_id: projectId })
        .order("comment_id")
        .range(from, to),
    );
  // R40, no silent change: the due dates the project's rule counts are communicated by this
  // export, so the dates of the remarks it writes are frozen first (an inserted row each); a later
  // recalibration proposes a new date beside them instead of moving them. Only internal accounts
  // read (and freeze) them.
  const written = new Set(comments.map((c) => c.id));
  const counted = await readFollowUp();
  const toFreeze = counted
    .filter(
      (f) =>
        written.has(f.comment_id) &&
        f.due_on &&
        (f.due_source === "delay" || f.due_source === "calibrated"),
    )
    .map((f) => f.comment_id);
  if (toFreeze.length > 0) {
    const frozen = await supabase.rpc("freeze_exported_due", {
      p_project_id: projectId,
      p_comment_ids: toFreeze,
    });
    if (frozen.error) throw new Error(frozen.error.message);
  }
  const [followUp, workPackages, members] = await Promise.all([
    toFreeze.length > 0 ? readFollowUp() : Promise.resolve(counted),
    supabase.from("work_package").select("id, code").eq("project_id", projectId),
    supabase.rpc("project_members", { p_project_id: projectId }),
  ]);
  for (const r of [workPackages, members]) if (r.error) throw new Error(r.error.message);
  const followOf = new Map(followUp.map((f) => [f.comment_id, f]));
  const codeOf = new Map((workPackages.data ?? []).map((w) => [w.id, w.code]));
  const emailOf = new Map((members.data ?? []).map((m) => [m.user_id, m.email]));

  const t = (key: MessageKey) => translate(locale, key);
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet(t("export.sheetName"), {
    views: [{ state: "frozen", ySplit: 1 }],
  });
  sheet.columns = COLUMNS.map(({ key, width }) => ({
    header: t(`export.headers.${key}`),
    key,
    width,
  }));

  const withheld: string[] = [];
  // The remarks whose validated reply this workbook holds, as read for it: a reply validated
  // while the file was being built is not in it, and is not proposed as sent.
  const repliesWritten: string[] = [];
  for (const comment of comments) {
    const assessment = comment.current_assessment[0];
    const citations = [...(assessment?.citation ?? [])].sort((a, b) => a.ordinal - b.ordinal);
    const reply = assessment?.proposed_reply ?? "";
    const unwritable =
      verdictWordsOf(
        reply,
        citations.map((c) => c.passage),
      ).length > 0;
    if (unwritable) withheld.push(comment.id);
    else if (assessment?.status === "validated") repliesWritten.push(comment.id);
    // One line per citation, numbered in citation order so that the three columns line up.
    const join = (values: (string | number | null | undefined)[]) =>
      values.map((value, i) => `[${i + 1}] ${value ?? ""}`).join("\n");
    sheet.addRow({
      comment: comment.original_text,
      location: anchorLabel(locale, comment.anchor as Anchor),
      // A change order's passage is labelled with its number (R35).
      article: join(
        citations.map((c) =>
          c.fragment?.phase === "change_order"
            ? [
                translate(locale, "changeOrders.numbered", {
                  number: c.fragment.document?.piece_kind_label ?? "",
                }),
                c.fragment.article,
              ]
                .filter(Boolean)
                .join(" ")
            : c.fragment?.article,
        ),
      ),
      page: join(citations.map((c) => c.fragment?.page)),
      passage: join(citations.map((c) => c.passage)),
      technicalMerit: assessment
        ? t(`assessment.technicalMerit.${assessment.technical_merit}`)
        : "",
      contractStatus: assessment
        ? t(`assessment.contractStatus.${assessment.contract_status}`)
        : "",
      reply: unwritable ? t("export.replyWithheld") : reply,
      status: t(
        assessment?.status === "validated"
          ? "export.status.validated"
          : assessment?.status === "rejected"
            ? "export.status.rejected"
            : "export.status.notValidated",
      ),
      // The label of a model proposal whose feature version is not validated.
      model:
        assessment?.origin === "llm" &&
        featureIndicative(validated, "assessment", assessment.prompt_version)
          ? t("validation.featureIndicative")
          : "",
      ...followColumns(
        locale,
        followOf.get(comment.id),
        codeOf,
        emailOf,
        !validated.has("duration_calibration/1"),
      ),
    });
  }

  sheet.getRow(1).font = { bold: true };
  sheet.eachRow((row) => {
    row.alignment = { wrapText: true, vertical: "top" };
  });
  await addChainSheets(supabase, projectId, locale, workbook);
  await addChecksSheet(workbook, supabase, projectId, locale);
  return {
    bytes: new Uint8Array(await workbook.xlsx.writeBuffer()),
    withheld,
    written: repliesWritten,
  };
}

type FollowRow = Database["public"]["Functions"]["remark_follow_up"]["Returns"][number];

/** The follow-up columns of a remark; an external account reads none (empty cells). */
function followColumns(
  locale: Locale,
  row: FollowRow | undefined,
  codeOf: Map<string, string>,
  emailOf: Map<string, string | null>,
  calibrationIndicative: boolean,
) {
  if (!row) return {};
  const source = row.due_source as "manual" | "sheet" | "delay" | "calibrated" | "frozen" | null;
  const recorded = row.status_at !== null;
  const statusSource = row.status_source as
    | "review_code"
    | "written_acceptance"
    | "meeting_minutes"
    | "note"
    | "reply_sent"
    | null;
  return {
    workPackage: row.work_package_id
      ? (codeOf.get(row.work_package_id) ?? "")
      : (row.mapped_work_package ?? ""),
    assignee: row.assignee_id ? (emailOf.get(row.assignee_id) ?? "") : "",
    dueOn: row.due_on ?? (source === null ? (row.mapped_due_text ?? "") : ""),
    dueSource:
      (source === "delay" || source === "calibrated") && !row.due_from
        ? translate(locale, "followUp.delayNoReturn")
        : source
          ? translate(locale, `followUp.dueSource.${source}`, {
              from: row.due_from ?? "",
              days: row.due_days ?? 0,
              origin: translate(
                locale,
                `followUp.dueOrigin.${(row.due_origin ?? "exported") as "exported" | "confirmed" | "accepted"}`,
              ),
            }) +
            (source === "calibrated" && calibrationIndicative
              ? ` ${translate(locale, "register.calibration.indicative")}`
              : "") +
            (row.proposed_on
              ? ` ${translate(locale, "followUp.proposal", {
                  date: row.proposed_on,
                  days: row.proposed_days ?? 0,
                  from: row.proposed_from ?? "",
                })}`
              : "")
          : row.mapped_due_text
            ? translate(locale, "followUp.sheetTextOnly")
            : "",
    // Only a status a person recorded is stated; none recorded says so.
    followUp: recorded
      ? translate(
          locale,
          `followUp.status.${row.status as "open" | "answered" | "closed" | "reopened"}`,
        )
      : translate(locale, "followUp.exportNotRecorded"),
    followUpRecorded:
      recorded && statusSource
        ? translate(locale, "followUp.exportRecorded", {
            who: row.status_by ? (emailOf.get(row.status_by) ?? "") : "",
            date: (row.status_at ?? "").slice(0, 10),
            source: [
              translate(locale, `followUp.sources.${statusSource}`),
              row.status_review_code ?? "",
              row.status_note ?? "",
            ]
              .filter(Boolean)
              .join(", "),
          })
        : "",
  };
}

/** Characters Excel refuses in a sheet name, and its length limit. */
const sheetName = (name: string, taken: Set<string>) => {
  const base = name.replace(/[[\]:*?/\\]/g, "-").slice(0, 31);
  let unique = base;
  for (let i = 2; taken.has(unique.toLowerCase()); i++)
    unique = `${base.slice(0, 31 - String(i).length - 1)}~${i}`;
  taken.add(unique.toLowerCase());
  return unique;
};

/**
 * One sheet per revision chain: revisions in columns, remark threads in rows, the review code of
 * each return under its revision, and each remark with its signals. Labels from the catalog.
 */
async function addChainSheets(
  supabase: SupabaseClient<Database>,
  projectId: string,
  locale: Locale,
  workbook: ExcelJS.Workbook,
) {
  const t = (key: MessageKey, vars?: Record<string, string | number>) =>
    translate(locale, key, vars);
  const taken = new Set(workbook.worksheets.map((w) => w.name.toLowerCase()));
  for (const chain of await readChains(supabase, projectId)) {
    const view = await readChainView(supabase, projectId, chain.documentCode);
    if (!view) continue;
    const sheet = workbook.addWorksheet(sheetName(chain.documentCode, taken), {
      views: [{ state: "frozen", ySplit: 2 }],
    });
    sheet.columns = view.returns.map(() => ({ width: 50 }));
    sheet.addRow(view.returns.map((r) => t("chains.revisionHeader", { revision: r.revision })));
    sheet.addRow(
      view.returns.map((r) =>
        r.reviewCode
          ? t("chains.reviewCodeLine", { code: r.reviewCode })
          : t("chains.noReviewCode"),
      ),
    );
    const remarks = new Map(view.returns.flatMap((r) => r.remarks.map((m) => [m.id, m])));
    for (const row of view.threads)
      sheet.addRow(
        row.map((id) => {
          const remark = id ? remarks.get(id) : undefined;
          if (!remark) return "";
          const signals = [remark.threadSignal, remark.replySignal]
            .filter((signal) => signal !== null)
            .map((signal) => t(`chains.signals.${signal}`));
          return [remark.text, ...signals.map((label) => `[${label}]`)].join("\n");
        }),
      );
    sheet.getRow(1).font = { bold: true };
    sheet.eachRow((row) => {
      row.alignment = { wrapText: true, vertical: "top" };
    });
  }
}

const CHECK_COLUMNS = [
  { key: "deliverable", width: 24 },
  { key: "object", width: 20 },
  { key: "requirement", width: 40 },
  { key: "article", width: 14 },
  { key: "passage", width: 50 },
  { key: "rule", width: 30 },
  { key: "inputs", width: 50 },
  { key: "value", width: 22 },
  { key: "state", width: 18 },
  { key: "assurance", width: 18 },
  { key: "date", width: 22 },
  { key: "tolerance", width: 16 },
  { key: "validation", width: 36 },
  { key: "revalidation", width: 44 },
] as const;

/**
 * One sheet of checks: one row per check, its latest result. Each row speaks of one requirement
 * on one object; the sheet states nothing about a document or the project as a whole.
 */
/** R96: the index each check set up again was carried from, by the check's id. */
async function carriedIndices(
  supabase: SupabaseClient<Database>,
  checks: { id: string; deliverable_id: string | null }[],
  deliverables: { id: string; note_document_id: string | null }[],
  carried: { check_id: string; earlier_check_id: string }[],
) {
  const noteOf = new Map(deliverables.map((d) => [d.id, d.note_document_id]));
  const earlierNote = new Map(
    carried.map((c) => [
      c.check_id,
      noteOf.get(checks.find((k) => k.id === c.earlier_check_id)?.deliverable_id ?? "") ?? null,
    ]),
  );
  const ids = [...new Set([...earlierNote.values()].filter((d): d is string => !!d))];
  if (ids.length === 0) return new Map<string, string>();
  const documents = await supabase.from("document").select("id, index_label").in("id", ids);
  if (documents.error) throw new Error(documents.error.message);
  const labelOf = new Map((documents.data ?? []).map((d) => [d.id, d.index_label ?? ""]));
  return new Map(
    [...earlierNote].flatMap(([check, note]) => (note ? [[check, labelOf.get(note) ?? ""]] : [])),
  );
}

async function addChecksSheet(
  workbook: ExcelJS.Workbook,
  supabase: SupabaseClient<Database>,
  projectId: string,
  locale: Locale,
) {
  const [checks, inputs, results, decisions, deliverables, clauses, states, settings, carried] =
    await Promise.all([
      supabase
        .from("rule_check")
        .select("id, deliverable_id, requirement_id, rule, object_label")
        .eq("project_id", projectId)
        .not("deliverable_id", "is", null)
        .order("created_at"),
      supabase.from("current_check_input").select("*").eq("project_id", projectId),
      supabase
        .from("displayed_check_result")
        .select("*")
        .eq("project_id", projectId)
        .eq("is_current", true),
      supabase.from("requirement_decision").select("*").eq("project_id", projectId),
      supabase
        .from("deliverable")
        .select("id, title, note_document_id")
        .eq("project_id", projectId),
      supabase.from("reference_clause").select("id, clause").eq("project_id", projectId),
      // The state the checks screen shows now: a result whose requirement version, input value or
      // rule version has since changed is to revalidate, and the sheet says so (the audit of 1.7).
      supabase.rpc("checks_as_of", { p_project_id: projectId }),
      readReferenceSettings(supabase),
      // R96: a check of a note set up again from the previous index's check.
      supabase
        .from("note_check_carry")
        .select("check_id, earlier_check_id")
        .eq("project_id", projectId),
    ]);
  for (const r of [checks, inputs, results, decisions, deliverables, clauses, states, carried])
    if (r.error) throw new Error(r.error.message);
  if ((checks.data ?? []).length === 0) return;
  const t = (key: MessageKey) => translate(locale, key);
  const sheet = workbook.addWorksheet(t("export.checksSheet"), {
    views: [{ state: "frozen", ySplit: 1 }],
  });
  sheet.columns = CHECK_COLUMNS.map(({ key, width }) => ({
    header: t(`export.checkHeaders.${key}`),
    key,
    width,
  }));
  const titleOf = new Map((deliverables.data ?? []).map((d) => [d.id, d.title]));
  const clauseOf = new Map((clauses.data ?? []).map((c) => [c.id, c.clause]));
  const stateNow = new Map((states.data ?? []).map((s) => [s.check_id, s]));
  const carriedIndex = await carriedIndices(
    supabase,
    checks.data ?? [],
    deliverables.data ?? [],
    carried.data ?? [],
  );
  for (const check of checks.data ?? []) {
    const result = (results.data ?? []).find((r) => r.check_id === check.id);
    const now = stateNow.get(check.id);
    // Only when the result listed here is the one the state speaks of.
    const stale = !!result && now?.result_id === result.id && now.state === "to_revalidate";
    const resultState = result
      ? translate(locale, `checks.states.${result.displayed_state as "satisfied"}`)
      : translate(locale, "checks.noResult");
    // The requirement version the result used; the current validated one before any run.
    const decision = (decisions.data ?? []).find((d) => d.requirement_id === check.requirement_id);
    // By id, not by snapshot: a result masked under the fire safety exception shows no snapshot.
    const requirement = result?.requirement_version_id
      ? ((
          await supabase
            .from("requirement_version")
            .select("*")
            .eq("id", result.requirement_version_id)
            .maybeSingle()
        ).data ?? decision)
      : decision;
    const tolerance = result ? resultView(result).tolerance : null;
    // A class requirement: its required class and scales, as the person validated them.
    const requiredClass = requirement?.id
      ? (
          await supabase
            .from("requirement_class")
            .select("required, scales")
            .eq("requirement_version_id", requirement.id)
            .maybeSingle()
        ).data
      : null;
    const checkInputs = (inputs.data ?? []).filter((i) => i.check_id === check.id);
    // Only the fragments cited here, read as the caller: a missing one withholds its passage (R17).
    const fragments = await readFragments(supabase, [
      requirement?.fragment_id,
      ...checkInputs.map((i) => i.fragment_id),
    ]);
    const values = checkInputs.map((i) => {
      const passage = heldPassage(fragments, i.fragment_id, i.passage, settings);
      return `${inputLabel((key, vars) => translate(locale, key, vars), i.name as string)}: ${i.label ?? `${i.value} ${i.unit}`} (${translate(locale, `checks.sources.${i.source as "manual"}`)}${passage ? ` "${passage}"` : ""}${i.note ? ` ${i.note}` : ""}; ${translate(locale, `checks.status.${i.status as "proposed"}`)})`;
    });
    sheet.addRow({
      deliverable: titleOf.get(check.deliverable_id ?? "") ?? "",
      object: check.object_label ?? "",
      requirement: [
        requirement?.text ?? "",
        requiredClass &&
          `${t("checks.requiredClass")}: ${requiredClass.required.join(" ")} (${(
            requiredClass.scales as string[][]
          )
            .map((scale) => scale.join(" < "))
            .join("; ")})`,
      ]
        .filter(Boolean)
        .join("\n"),
      article: requirement?.fragment_id
        ? (fragments.get(requirement.fragment_id)?.article ?? "")
        : (clauseOf.get(requirement?.clause_id ?? "") ?? ""),
      // A passage of a standard leaves only while the model switch is on, as for a prompt (R17).
      passage:
        heldPassage(fragments, requirement?.fragment_id, requirement?.passage, settings) ?? "",
      // A result recorded under the emergency illuminance rule names it (a check set up before its
      // requirement became an emergency lighting one).
      rule: translate(locale, `checks.rules.${result?.rule ?? check.rule}`),
      inputs: [
        carriedIndex.has(check.id) &&
          translate(locale, "export.carriedInputs", { index: carriedIndex.get(check.id) ?? "" }),
        ...values,
      ]
        .filter(Boolean)
        .join("\n"),
      value: result?.value_num
        ? `${result.value_num}/${result.value_den} (${result.value_decimal} ${result.unit})`
        : "",
      // A result to revalidate is never listed as the result: it moves to the last column.
      state: stale ? translate(locale, "checks.states.to_revalidate") : resultState,
      assurance: result?.assurance ? translate(locale, `checks.assurance.${result.assurance}`) : "",
      date: result?.created_at ? new Date(result.created_at).toISOString() : "",
      tolerance: tolerance ? `${tolerance.value} ${tolerance.unit}` : "",
      validation:
        result?.rule_version == null
          ? ""
          : translate(
              locale,
              result.indicative ? "validation.ruleIndicative" : "validation.ruleValidated",
            ),
      revalidation: stale
        ? [
            revalidationReason((key) => translate(locale, key), now?.revalidation_reason),
            translate(locale, "export.resultBeforeChange", { state: resultState }),
          ]
            .filter(Boolean)
            .join("\n")
        : "",
    });
  }
  // Fire safety (ROADMAP.md): every export of smoke control or emergency lighting checks repeats
  // the statement in full.
  if (
    (checks.data ?? []).some((c) => isFireSafetyRule(c.rule)) ||
    (results.data ?? []).some((r) => isFireSafetyRule(r.rule))
  ) {
    sheet.addRow({});
    sheet.addRow({ deliverable: t("checks.fireSafetyLine") });
    sheet.addRow({ deliverable: t("validation.fireSafety") });
  }
}
