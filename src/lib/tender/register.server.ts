// R89: the tender register and the handover sheet, read and written under the caller's own
// session. A status is recorded by a person through the database's function; what an export
// holds is worked out here, from rows the row policies let the caller read.
import ExcelJS from "exceljs";
import { type Locale, type MessageKey, translate, translatePlural } from "@/i18n";
import type { Database } from "../database.types";
import { validatedFeatures } from "../validation/features";
import { offerItems } from "./items.server";
import { PRICED_EQUIPMENT_PROMPT_VERSION, QUOTE_KINDS } from "./kinds";
import { shownQuotePassage } from "./quotes";
import { pricedEquipment } from "./quotes.server";
import { all, allIn, type Client, type FindingKind, type TenderPass } from "./reading.server";
import {
  COMMON,
  type Detail,
  type HandoverGroup,
  handoverSheet,
  kindLeaves,
  PAIR_STATES,
  packagesOf,
  questionLine,
  type RegisterSource,
  type SheetFinding,
  type TenderChange,
  type TenderDismissReason,
  type TenderTriage,
} from "./register";

/**
 * The version of each pass as a subject of the validation catalog (R5a): 1 for the two passes
 * the server computes alone, the number of the prompt in use for the priced equipment (R91).
 */
const featureVersion = (pass: TenderPass) =>
  pass === "priced_equipment" ? Number(PRICED_EQUIPMENT_PROMPT_VERSION.split("-").at(-1)) : 1;
export const REGISTER_PAGE = 50;

export type RegisterFilter = {
  status?: TenderTriage;
  pass?: TenderPass;
  change?: TenderChange;
  /** A work package, or `common` for what belongs to none. */
  workPackage?: string;
  listed?: "gaps" | "information";
};

type Row = {
  id: string;
  readingId: string;
  pass: TenderPass;
  kind: FindingKind;
  informative: boolean;
  workPackageId: string | null;
  pieceId: string | null;
  documentId: string | null;
  detail: Detail;
  change: TenderChange | null;
  status: TenderTriage;
  reason: TenderDismissReason | null;
  note: string | null;
  decidedAt: string | null;
  earlier: {
    status: TenderTriage;
    reason: TenderDismissReason | null;
    note: string | null;
  } | null;
  contractSided: boolean;
  workPackageIds: string[];
};
export type RegisterFinding = Row & { sources: RegisterSource[] };

const fail = (what: string, error: { code?: string } | null) => {
  if (error) throw new Error(`${what}: ${error.code ?? "read"}`);
};

type RegisterRow = Database["public"]["Functions"]["tender_register"]["Returns"][number];

/**
 * Every finding of the register with the work packages it belongs to; no source yet. One
 * execution, one state: the rows come as a single value, never page by page.
 */
async function registerRows(supabase: Client, projectId: string): Promise<Row[]> {
  const read = await supabase.rpc("tender_register_rows", { p_project_id: projectId });
  fail("tender_register", read.error);
  const rows = (read.data ?? []) as unknown as RegisterRow[];
  const links = await all((from, to) =>
    supabase
      .from("tender_piece_work_package")
      .select("piece_id, work_package_id")
      .eq("project_id", projectId)
      .order("piece_id")
      .order("work_package_id")
      .range(from, to),
  );
  const documents = [...new Set(rows.flatMap((r) => (r.document_id ? [r.document_id] : [])))];
  const documentLinks = await allIn(documents, (chunk, from, to) =>
    supabase
      .from("document_work_package")
      .select("document_id, work_package_id")
      .in("document_id", chunk)
      .order("id")
      .range(from, to),
  );
  const grouped = <T>(list: T[], key: (x: T) => string, value: (x: T) => string) => {
    const map = new Map<string, string[]>();
    for (const x of list) map.set(key(x), [...(map.get(key(x)) ?? []), value(x)]);
    return map;
  };
  const piecePackages = grouped(
    links,
    (l) => l.piece_id,
    (l) => l.work_package_id,
  );
  const documentPackages = grouped(
    documentLinks,
    (l) => l.document_id,
    (l) => l.work_package_id,
  );
  return rows.map((r) => {
    const row = {
      id: r.finding_id,
      readingId: r.reading_id,
      pass: r.pass,
      kind: r.kind,
      informative: r.informative,
      workPackageId: r.work_package_id,
      pieceId: r.piece_id,
      documentId: r.document_id,
      detail: (r.detail ?? {}) as Detail,
      change: r.change as TenderChange | null,
      status: r.status,
      reason: r.reason,
      note: r.note,
      decidedAt: r.decided_at,
      earlier: r.earlier_status
        ? { status: r.earlier_status, reason: r.earlier_reason, note: r.earlier_note }
        : null,
      contractSided: r.contract_sided,
    };
    return { ...row, workPackageIds: packagesOf(row, piecePackages, documentPackages) };
  });
}

/** The latest standing a person recorded for each piece of the tender file. */
async function standings(supabase: Client, projectId: string) {
  const rows = await all((from, to) =>
    supabase
      .from("tender_piece_standing")
      .select("piece_id, standing, seq")
      .eq("project_id", projectId)
      .order("seq")
      .range(from, to),
  );
  // Rows come in order: the last one of a piece is its standing.
  return new Map(rows.map((s) => [s.piece_id, s.standing]));
}

/** The sources of some findings, each under the name of its piece. */
export async function withSources<T extends { id: string }>(
  supabase: Client,
  projectId: string,
  rows: T[],
): Promise<(T & { sources: RegisterSource[] })[]> {
  const sources = await allIn(
    rows.map((r) => r.id),
    (chunk, from, to) =>
      supabase
        .from("tender_finding_source")
        .select("finding_id, ordinal, side, piece_id, tender_fragment_id, document_id, passage")
        .in("finding_id", chunk)
        .order("finding_id")
        .order("ordinal")
        .range(from, to),
  );
  const ids = (column: "piece_id" | "document_id") => [
    ...new Set(sources.flatMap((s) => (s[column] ? [s[column] as string] : []))),
  ];
  const [pieces, documents, standingOf] = await Promise.all([
    allIn(ids("piece_id"), (chunk, from, to) =>
      supabase
        .from("tender_piece")
        .select("id, file_name, kind")
        .in("id", chunk)
        .order("id")
        .range(from, to),
    ),
    allIn(ids("document_id"), (chunk, from, to) =>
      supabase.from("document").select("id, file_name").in("id", chunk).order("id").range(from, to),
    ),
    standings(supabase, projectId),
  ]);
  const nameOf = new Map([...pieces, ...documents].map((x) => [x.id, x.file_name]));
  // R91: a passage of a quote is shown and exported with its amounts masked, read in the
  // fragment that writes it; one whose fragment cannot be read is not shown.
  const quotes = new Set(
    pieces.filter((p) => (QUOTE_KINDS as readonly string[]).includes(p.kind)).map((p) => p.id),
  );
  const ofQuote = sources.filter((s) => s.passage !== null && quotes.has(s.piece_id ?? ""));
  const fragments = await allIn(
    [...new Set(ofQuote.flatMap((s) => (s.tender_fragment_id ? [s.tender_fragment_id] : [])))],
    (chunk, from, to) =>
      supabase
        .from("tender_fragment")
        .select("id, piece_id, ordinal, text")
        .in("id", chunk)
        .order("id")
        .range(from, to),
  );
  // What the neighbouring fragments of the piece write around each one: an amount split between
  // two fragments is masked as the comparison masked it (R92 review).
  const ordinals = [...new Set(fragments.flatMap((f) => [f.ordinal - 1, f.ordinal + 1]))];
  const near =
    fragments.length === 0
      ? []
      : await allIn([...new Set(fragments.map((f) => f.piece_id))], (chunk, from, to) =>
          supabase
            .from("tender_fragment")
            .select("id, piece_id, ordinal, text")
            .in("piece_id", chunk)
            .in("ordinal", ordinals)
            .order("id")
            .range(from, to),
        );
  const at = new Map(near.map((f) => [`${f.piece_id}:${f.ordinal}`, f.text]));
  const fragmentOf = new Map(fragments.map((f) => [f.id, f]));
  const shown = (s: (typeof sources)[number]) => {
    if (s.passage === null || !quotes.has(s.piece_id ?? "")) return s.passage;
    const f = fragmentOf.get(s.tender_fragment_id ?? "");
    if (f === undefined) return "";
    return shownQuotePassage(f.text, s.passage, {
      before: `${at.get(`${f.piece_id}:${f.ordinal - 1}`) ?? ""}\n`,
      after: `\n${at.get(`${f.piece_id}:${f.ordinal + 1}`) ?? ""}`,
    });
  };
  return rows.map((r) => ({
    ...r,
    sources: sources
      .filter((s) => s.finding_id === r.id)
      .map((s) => ({
        side: s.side,
        name: nameOf.get((s.side === "tender" ? s.piece_id : s.document_id) ?? "") ?? "",
        passage: shown(s),
        submitted: s.side === "tender" && standingOf.get(s.piece_id ?? "") === "submitted",
      })),
  }));
}

async function workPackagesOf(supabase: Client, projectId: string) {
  const { data, error } = await supabase
    .from("work_package")
    .select("id, code")
    .eq("project_id", projectId)
    .order("code");
  fail("work_package", error);
  return data ?? [];
}

/** The latest reading of each pass: when it was recorded, and whether its pass is validated. */
async function latestReadings(supabase: Client, projectId: string) {
  const [readings, validated] = await Promise.all([
    all((from, to) =>
      supabase
        .from("tender_reading")
        .select("id, pass, recorded_at, effective_on, seq")
        .eq("project_id", projectId)
        .order("seq", { ascending: false })
        .range(from, to),
    ),
    validatedFeatures(supabase),
  ]);
  const latest = new Map<TenderPass, (typeof readings)[number]>();
  for (const r of readings) if (!latest.has(r.pass)) latest.set(r.pass, r);
  return [...latest.values()]
    .sort((a, b) => a.pass.localeCompare(b.pass))
    .map((r) => ({
      id: r.id,
      pass: r.pass,
      recordedAt: r.recorded_at,
      effectiveOn: r.effective_on,
      // "Not validated, indicative result" until a person validates the pass (R5a).
      indicative: !validated.has(`tender_${r.pass}/${featureVersion(r.pass)}`),
    }));
}

const matches = (filter: RegisterFilter) => (r: Row) =>
  // A finding the latest reading no longer holds is listed only when asked for.
  (filter.change ? r.change === filter.change : r.change !== "lifted") &&
  (!filter.status || r.status === filter.status) &&
  (!filter.pass || r.pass === filter.pass) &&
  (!filter.listed || r.informative === (filter.listed === "information")) &&
  (!filter.workPackage ||
    (filter.workPackage === COMMON
      ? r.workPackageIds.length === 0
      : r.workPackageIds.includes(filter.workPackage)));

/**
 * The register: the findings of the latest reading of each pass that match the filter, one page
 * of them with their sources, and the counts by status of all of them.
 */
export async function readTenderRegister(
  supabase: Client,
  projectId: string,
  filter: RegisterFilter = {},
  page = 0,
) {
  const [rows, writes, workPackages, readings] = await Promise.all([
    registerRows(supabase, projectId),
    supabase.rpc("writes_tender", { p_project_id: projectId }),
    workPackagesOf(supabase, projectId),
    latestReadings(supabase, projectId),
  ]);
  fail("writes_tender", writes.error);
  const current = rows.filter((r) => r.change !== "lifted");
  const of = (status: TenderTriage) => current.filter((r) => r.status === status).length;
  const matching = rows.filter(matches(filter));
  const pages = Math.max(1, Math.ceil(matching.length / REGISTER_PAGE));
  const shown = Math.min(Math.max(0, page), pages - 1);
  return {
    canWrite: writes.data === true,
    workPackages,
    readings,
    counts: {
      current: current.length,
      lifted: rows.length - current.length,
      to_triage: of("to_triage"),
      dismissed: of("dismissed"),
      watch_point: of("watch_point"),
      question: of("question"),
    },
    // A question whose every source is internal now (a piece's standing was corrected since) is
    // left out of the export, and said so.
    questionsWithheld: current.filter((r) => r.status === "question" && !r.contractSided).length,
    total: matching.length,
    page: shown,
    pages,
    findings: await withSources(
      supabase,
      projectId,
      matching.slice(shown * REGISTER_PAGE, (shown + 1) * REGISTER_PAGE),
    ),
  };
}
export type TenderRegisterView = Awaited<ReturnType<typeof readTenderRegister>>;

export type TriageError = "forbidden" | "staleReading" | "internalOnly" | "invalid" | "failed";

/** A person gives a status to a finding of the latest reading. */
export async function triageTenderFinding(
  supabase: Client,
  input: {
    findingId: string;
    status: TenderTriage;
    reason: TenderDismissReason | null;
    note: string | null;
  },
): Promise<{ ok: true } | { ok: false; error: TriageError }> {
  const { error } = await supabase.rpc("triage_tender_finding", {
    p_finding_id: input.findingId,
    p_status: input.status,
    p_reason: input.reason ?? undefined,
    p_note: input.note ?? undefined,
  });
  if (!error) return { ok: true };
  const code: TriageError =
    error.code === "AR122"
      ? "staleReading"
      : error.code === "AR123"
        ? "internalOnly"
        : error.code === "23514" || error.code === "22023"
          ? "invalid"
          : error.code === "42501"
            ? "forbidden"
            : // A call cut short or a lock not obtained: nothing was recorded.
              "failed";
  return { ok: false, error: code };
}

type T = (key: MessageKey, vars?: Record<string, string | number>) => string;
const translator =
  (locale: Locale): T =>
  (key, vars) =>
    translate(locale, key, vars);

async function asFile(workbook: ExcelJS.Workbook, fileName: string) {
  for (const sheet of workbook.worksheets)
    sheet.eachRow((row) => {
      row.alignment = { vertical: "top", wrapText: true };
    });
  return {
    fileName: `${fileName}.xlsx`,
    base64: Buffer.from(await workbook.xlsx.writeBuffer()).toString("base64"),
  };
}

const packageLabel = (t: T, codeOf: Map<string, string>, ids: string[]) =>
  ids.length === 0 ? t("tender.register.common") : ids.map((id) => codeOf.get(id) ?? "").join(", ");

/**
 * The questions to the project manager, one sheet, in the locale active at export time. The
 * contract side only: no passage, no name and no value of an internal piece (`questionLine`).
 */
export async function exportTenderQuestions(supabase: Client, projectId: string, locale: Locale) {
  const t = translator(locale);
  const [rows, workPackages, readings] = await Promise.all([
    registerRows(supabase, projectId),
    workPackagesOf(supabase, projectId),
    latestReadings(supabase, projectId),
  ]);
  const codeOf = new Map(workPackages.map((wp) => [wp.id, wp.code]));
  const indicative = new Map(readings.map((r) => [r.pass, r.indicative]));
  const questions = await withSources(
    supabase,
    projectId,
    rows.filter((r) => r.status === "question" && r.change !== "lifted"),
  );
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet(t("tender.register.export.sheet"));
  const columns = [
    "number",
    "workPackage",
    "kind",
    "article",
    "written",
    "sources",
    "note",
    "validation",
  ] as const;
  sheet.addRow(columns.map((c) => t(`tender.register.export.columns.${c}`))).font = { bold: true };
  let n = 0;
  for (const f of questions) {
    const line = questionLine(f.detail, f.sources);
    if (!line) continue;
    n++;
    sheet.addRow([
      n,
      packageLabel(t, codeOf, f.workPackageIds),
      // What the pricing study holds is not said while it is internal.
      kindLeaves(f.pass, line)
        ? t(`tender.findingKinds.${f.kind}`)
        : t("tender.register.export.toClarify"),
      line.article,
      [
        line.baselineWritten &&
          t("tender.register.export.baselineWritten", { written: line.baselineWritten }),
        line.tenderWritten &&
          t("tender.register.export.tenderWritten", { written: line.tenderWritten }),
        line.baselineIndex &&
          t("tender.register.export.baselineIndex", { index: line.baselineIndex }),
        line.tenderIndex && t("tender.register.export.tenderIndex", { index: line.tenderIndex }),
      ]
        .filter(Boolean)
        .join("\n"),
      line.sources.map((s) => (s.passage ? `${s.name}: "${s.passage}"` : s.name)).join("\n"),
      f.note ?? "",
      (indicative.get(f.pass) ?? true)
        ? t("validation.featureIndicative")
        : t("validation.ruleValidated"),
    ]);
  }
  sheet.columns.forEach((column, i) => {
    column.width = [6, 12, 34, 12, 28, 70, 50, 30][i];
  });
  return asFile(workbook, t("tender.register.export.fileName"));
}

const article = (detail: Detail) => (typeof detail.article === "string" ? detail.article : "");

/**
 * The handover sheet of a project: per work package, the pieces of the tender file, the pairs of
 * the latest comparison by state, the watch points and the questions still open. Lists only.
 */
export async function readTenderHandover(supabase: Client, projectId: string) {
  const [rows, workPackages, readings, pieces, links, standingOf, items, priced] =
    await Promise.all([
      registerRows(supabase, projectId),
      workPackagesOf(supabase, projectId),
      latestReadings(supabase, projectId),
      all((from, to) =>
        supabase
          .from("tender_piece")
          .select("id, kind, file_name")
          .eq("project_id", projectId)
          .order("seq")
          .range(from, to),
      ),
      all((from, to) =>
        supabase
          .from("tender_piece_work_package")
          .select("piece_id, work_package_id")
          .eq("project_id", projectId)
          .order("piece_id")
          .order("work_package_id")
          .range(from, to),
      ),
      standings(supabase, projectId),
      offerItems(supabase, projectId),
      pricedEquipment(supabase, projectId),
    ]);
  const packagesOfPiece = (id: string | null) =>
    links.filter((l) => l.piece_id === id).map((l) => l.work_package_id);
  const comparison = readings.find((r) => r.pass === "documents_as_priced") ?? null;
  const pairs = comparison
    ? await all((from, to) =>
        supabase
          .from("tender_reading_pair")
          .select("ordinal, state, piece_id, document_id")
          .eq("reading_id", comparison.id)
          .order("ordinal")
          .range(from, to),
      )
    : [];
  const documentIds = [...new Set(pairs.flatMap((p) => (p.document_id ? [p.document_id] : [])))];
  const [documents, documentLinks] = await Promise.all([
    allIn(documentIds, (chunk, from, to) =>
      supabase.from("document").select("id, file_name").in("id", chunk).order("id").range(from, to),
    ),
    allIn(documentIds, (chunk, from, to) =>
      supabase
        .from("document_work_package")
        .select("document_id, work_package_id")
        .in("document_id", chunk)
        .order("id")
        .range(from, to),
    ),
  ]);
  const nameOf = new Map([...pieces, ...documents].map((x) => [x.id, x.file_name]));
  const current = rows.filter((r) => r.change !== "lifted");
  const listed = (status: TenderTriage): SheetFinding[] =>
    current
      .filter((r) => r.status === status)
      .map((r) => ({
        id: r.id,
        kind: r.kind,
        article: article(r.detail),
        note: r.note,
        workPackageIds: r.workPackageIds,
      }));
  return {
    comparison: comparison && {
      recordedAt: comparison.recordedAt,
      effectiveOn: comparison.effectiveOn,
    },
    indicative:
      readings.some((r) => r.indicative) ||
      items.some((i) => i.status === "validated" && i.indicative),
    // The gaps nobody sorted yet: the sheet is not complete while there are some.
    toTriage: current.filter((r) => r.status === "to_triage" && !r.informative).length,
    // The items of the offer assumptions register nobody validated yet: counted, never listed.
    itemsProposed: items.filter((i) => i.status === "proposed").length,
    groups: handoverSheet({
      workPackages,
      pieces: pieces.map((p) => ({
        id: p.id,
        fileName: p.file_name,
        kind: p.kind,
        standing: standingOf.get(p.id) ?? null,
        workPackageIds: packagesOfPiece(p.id),
      })),
      pairs: pairs.map((p) => {
        const ofPiece = packagesOfPiece(p.piece_id);
        return {
          state: p.state,
          tender: p.piece_id ? (nameOf.get(p.piece_id) ?? "") : null,
          baseline: p.document_id ? (nameOf.get(p.document_id) ?? "") : null,
          workPackageIds:
            ofPiece.length > 0
              ? ofPiece
              : documentLinks
                  .filter((l) => l.document_id === p.document_id)
                  .map((l) => l.work_package_id),
        };
      }),
      watchPoints: listed("watch_point"),
      questions: listed("question"),
      // Only what a person validated reaches the sheet (invariant 3).
      items: items
        .filter((i) => i.status === "validated")
        .map((i) => ({
          id: i.id,
          kind: i.kind,
          text: i.text,
          article: i.article ?? "",
          equipmentTag: i.equipmentTag ?? "",
          source: i.source && { pieceName: i.source.pieceName, passage: i.source.passage },
          statedBy: i.enteredBy,
          statedAt: i.enteredAt,
          fate: i.fate?.fate ?? null,
          model: i.model,
          indicative: i.indicative,
          workPackageIds: i.workPackageIds,
        })),
      // What a person recorded of each quote and of the lines it prices (R91): no amount.
      priced,
    }),
  };
}
export type TenderHandoverView = Awaited<ReturnType<typeof readTenderHandover>>;

/** The figures of a group, each with the list it counts: what the screen and the export show. */
export function figuresOf(group: HandoverGroup) {
  return [
    { figure: "pieces" as const, count: group.pieces.length },
    ...PAIR_STATES.map((state) => ({
      figure: `pairs_${state}` as const,
      count: group.pairs[state].length,
    })),
    { figure: "watch_points" as const, count: group.watchPoints.length },
    { figure: "questions" as const, count: group.questions.length },
    { figure: "offer_items" as const, count: group.items.length },
    { figure: "priced_equipment" as const, count: group.priced.length },
  ];
}

/**
 * The handover sheet as an Excel file, in the locale active at export time: a sheet of figures,
 * then one sheet per list. Headed as internal; no score, no percentage, no colour.
 */
export async function exportTenderHandover(supabase: Client, projectId: string, locale: Locale) {
  const t = translator(locale);
  const sheet = await readTenderHandover(supabase, projectId);
  const date = new Intl.DateTimeFormat(locale, { dateStyle: "short", timeZone: "Europe/Paris" });
  const workbook = new ExcelJS.Workbook();
  const label = (g: HandoverGroup) => g.code ?? t("tender.register.common");
  const add = (name: MessageKey, columns: MessageKey[]) => {
    const s = workbook.addWorksheet(t(name));
    // Every sheet says what it is: a copy of one sheet alone still carries the statement.
    s.addRow([t("tender.handover.export.title")]).font = { bold: true };
    s.addRow([t("tender.handover.export.internal")]).font = { bold: true };
    s.addRow([t("tender.handover.export.exportedOn", { date: date.format(new Date()) })]);
    s.addRow([
      sheet.comparison
        ? t("tender.handover.comparisonOf", {
            date: date.format(new Date(sheet.comparison.recordedAt)),
          })
        : t("tender.handover.noComparison"),
    ]);
    if (sheet.indicative) s.addRow([t("validation.featureIndicative")]);
    // The sheet is not complete while a gap is to triage: said above every list.
    if (sheet.toTriage > 0)
      s.addRow([translatePlural(locale, "tender.handover.toTriage", sheet.toTriage)]);
    if (sheet.itemsProposed > 0)
      s.addRow([translatePlural(locale, "tender.handover.itemsProposed", sheet.itemsProposed)]);
    s.addRow([]);
    s.addRow(columns.map((c) => t(c))).font = { bold: true };
    return s;
  };
  const figures = add("tender.handover.export.sheets.figures", [
    "tender.handover.columns.workPackage",
    "tender.handover.columns.figure",
    "tender.handover.columns.count",
  ]);
  for (const g of sheet.groups)
    for (const f of figuresOf(g))
      figures.addRow([label(g), t(`tender.handover.figures.${f.figure}`), f.count]);

  const pieces = add("tender.handover.export.sheets.pieces", [
    "tender.handover.columns.workPackage",
    "tender.handover.columns.piece",
    "tender.handover.columns.kind",
    "tender.handover.columns.standing",
  ]);
  const pairs = add("tender.handover.export.sheets.pairs", [
    "tender.handover.columns.workPackage",
    "tender.handover.columns.state",
    "tender.handover.columns.tender",
    "tender.handover.columns.baseline",
  ]);
  const found = (name: MessageKey) =>
    add(name, [
      "tender.handover.columns.workPackage",
      "tender.handover.columns.finding",
      "tender.handover.columns.article",
      "tender.handover.columns.note",
    ]);
  const watchPoints = found("tender.handover.export.sheets.watchPoints");
  const questions = found("tender.handover.export.sheets.questions");
  const items = add("tender.handover.export.sheets.items", [
    "tender.handover.columns.workPackage",
    "tender.handover.columns.kind",
    "tender.handover.columns.item",
    "tender.handover.columns.article",
    "tender.handover.columns.equipmentTag",
    "tender.handover.columns.source",
    "tender.handover.columns.passage",
    "tender.handover.columns.fate",
    "tender.handover.columns.proposedBy",
  ]);
  const priced = add("tender.handover.export.sheets.priced", [
    "tender.handover.columns.workPackage",
    "tender.handover.columns.equipmentTag",
    "tender.handover.columns.designation",
    "tender.handover.columns.quote",
    "tender.handover.columns.supplierReference",
    "tender.handover.columns.quotedOn",
    "tender.handover.columns.validUntil",
    "tender.handover.columns.pricedReference",
  ]);
  for (const g of sheet.groups) {
    for (const p of g.priced)
      priced.addRow([
        label(g),
        p.tag,
        p.designation,
        p.quote,
        p.supplierReference,
        p.quotedOn,
        p.validUntil,
        p.pricedReference,
      ]);
    for (const p of g.pieces)
      pieces.addRow([
        label(g),
        p.fileName,
        t(`tender.kinds.${p.kind}` as MessageKey),
        p.standing ? t(`tender.standings.${p.standing}`) : "",
      ]);
    for (const state of PAIR_STATES)
      for (const p of g.pairs[state])
        pairs.addRow([
          label(g),
          t(`tender.comparison.pairs.states.${state}`),
          p.tender ?? "",
          p.baseline ?? "",
        ]);
    for (const [list, rows] of [
      [watchPoints, g.watchPoints],
      [questions, g.questions],
    ] as const)
      for (const f of rows)
        list.addRow([
          label(g),
          t(`tender.findingKinds.${f.kind}` as MessageKey),
          f.article,
          f.note ?? "",
        ]);
    for (const i of g.items)
      items.addRow([
        label(g),
        t(`tender.items.kinds.${i.kind}` as MessageKey),
        i.text,
        i.article,
        i.equipmentTag,
        // An item with no written source is said as stated by a person: never a citation.
        i.source
          ? i.source.pieceName
          : t("tender.items.source.stated", {
              name: i.statedBy ?? t("tender.items.someone"),
              date: date.format(new Date(i.statedAt)),
            }),
        i.source?.passage ?? "",
        i.fate ? t(`tender.items.fates.${i.fate}` as MessageKey) : "",
        // A model's proposal a person validated keeps the model's name and the feature's label.
        i.model
          ? `${i.model === "simulated" ? t("models.simulated") : i.model}${
              i.indicative ? ` · ${t("validation.featureIndicative")}` : ""
            }`
          : "",
      ]);
  }
  for (const s of workbook.worksheets)
    s.columns.forEach((column, i) => {
      column.width = [22, 44, 40, 50][i] ?? 20;
    });
  return asFile(workbook, t("tender.handover.export.fileName"));
}
