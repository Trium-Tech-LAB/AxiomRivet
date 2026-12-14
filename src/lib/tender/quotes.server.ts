// R91: the quotes of the tender file on the server. Every read and every write goes through the
// caller's own session; the server's own key reads nothing of the tender file.
//
// With R90's register, the one place of the tender file that calls a model, and only behind the
// deployment's setting: the call is claimed from the database first (the setting is the
// database's), the quote is read without its amounts, the answer is checked by R22's own code
// and again by the database, and the findings are written by the database from the rows it kept.

import { displayedRows, selectRequirements } from "../datasheet/compare";
import { readRegister } from "../datasheet/compare.server";
import { emergencyLightingVersion } from "../datasheet/fire-safety";
import { CallCapError, type DatasheetModel, NoProviderError } from "../llm";
import { resolveModel } from "../model-settings/settings.server";
import { featureIndicative, validatedFeatures } from "../validation/features";
import { PRICED_EQUIPMENT_PROMPT_VERSION, QUOTE_KINDS, TenderTextWithheld } from "./kinds";
import {
  compareQuote,
  pricedReferenceState,
  proposeQuoteDetail,
  quoteFireSafety,
  shownQuotePassage,
  textNamesTag,
} from "./quotes";
import { buildQuotePrompt } from "./quotes-prompt";
import { all, allIn, type Client } from "./reading.server";

type Resolver = () => Promise<DatasheetModel>;
// R22's call, under the model chosen for the datasheet comparison.
const defaultResolver: Resolver = () => resolveModel("datasheet_comparison");

const fail = (what: string, error: { code?: string } | null) => {
  if (error) throw new Error(`tender quotes: ${what} ${error.code ?? ""}`.trim());
};

/** The latest row of each key, from rows read oldest first. */
const latestBy = <T>(rows: T[], key: (row: T) => string) => {
  const out = new Map<string, T>();
  for (const row of rows) out.set(key(row), row);
  return out;
};

async function people(supabase: Client, projectId: string) {
  const { data, error } = await supabase.rpc("tender_item_people", { p_project_id: projectId });
  fail("people", error);
  return new Map((data ?? []).map((p) => [p.user_id, p.email]));
}

/** The lines of the equipment list of a project, each with its latest designation. */
async function equipmentLines(supabase: Client, projectId: string) {
  const [equipment, lines, packages] = await Promise.all([
    all((from, to) =>
      supabase
        .from("equipment")
        .select("id, work_package_id, tag")
        .eq("project_id", projectId)
        .order("tag")
        .order("id")
        .range(from, to),
    ),
    all((from, to) =>
      supabase
        .from("equipment_line")
        .select("equipment_id, designation, datasheet_entry_id, seq")
        .eq("project_id", projectId)
        .order("seq")
        .range(from, to),
    ),
    supabase.from("work_package").select("id, code, trade").eq("project_id", projectId),
  ]);
  fail("packages", packages.error);
  const lineOf = latestBy(lines, (l) => l.equipment_id);
  const packageOf = new Map((packages.data ?? []).map((p) => [p.id, p]));
  return {
    packages: packages.data ?? [],
    equipment: equipment.map((e) => ({
      id: e.id,
      tag: e.tag,
      workPackageId: e.work_package_id,
      workPackageCode: packageOf.get(e.work_package_id)?.code ?? "",
      designation: lineOf.get(e.id)?.designation ?? "",
      datasheetEntryId: lineOf.get(e.id)?.datasheet_entry_id ?? null,
    })),
  };
}

/** What was submitted for some register entries: their code, their title and their text. */
async function submittedText(supabase: Client, entryIds: string[]) {
  const [entries, documents] = await Promise.all([
    allIn(entryIds, (chunk, from, to) =>
      supabase
        .from("register_entry")
        .select("id, code, title")
        .in("id", chunk)
        .order("id")
        .range(from, to),
    ),
    allIn(entryIds, (chunk, from, to) =>
      supabase
        .from("document")
        .select("id, register_entry_id, file_name")
        .in("register_entry_id", chunk)
        .order("id")
        .range(from, to),
    ),
  ]);
  const fragments = await allIn(
    documents.map((d) => d.id),
    (chunk, from, to) =>
      supabase
        .from("live_fragment")
        .select("document_id, text")
        .in("document_id", chunk)
        .order("document_id")
        .order("ordinal")
        .order("part")
        .range(from, to),
  );
  const out = new Map<string, { documents: number; text: string[] }>();
  for (const e of entries) out.set(e.id, { documents: 0, text: [e.code ?? "", e.title ?? ""] });
  const entryOf = new Map(documents.map((d) => [d.id, d.register_entry_id]));
  for (const d of documents) {
    const entry = out.get(d.register_entry_id ?? "");
    if (!entry) continue;
    entry.documents++;
    entry.text.push(d.file_name);
  }
  for (const f of fragments) out.get(entryOf.get(f.document_id) ?? "")?.text.push(f.text);
  return out;
}

const sameSet = (a: string[], b: string[]) =>
  a.length === b.length && [...a].sort().join() === [...b].sort().join();

/**
 * The lines each quote is linked to now, every page of them in a fixed order (a project may hold
 * more links than one page), only those of one quote when it is named.
 */
const quoteLinks = (supabase: Client, projectId: string, pieceId?: string) =>
  all((from, to) => {
    const query = supabase.rpc("tender_quote_links", { p_project_id: projectId });
    return (pieceId === undefined ? query : query.eq("piece_id", pieceId))
      .order("piece_id")
      .order("equipment_id")
      .range(from, to);
  }).then((data) => ({ data, error: null }));

/**
 * The quotes of a project as the screen shows them, or null for an account that does not read
 * the tender file: what a person recorded of each, the lines it is linked to and those the
 * rules propose, and its latest comparison with every cited passage of the quote masked.
 */

export async function readTenderQuotes(supabase: Client, projectId: string) {
  const reads = await supabase.rpc("reads_tender", { p_project_id: projectId });
  if (reads.error || reads.data !== true) return null;
  const [writes, on, pieces, list, details, links, references, comparisons, validated, names] =
    await Promise.all([
      supabase.rpc("writes_tender", { p_project_id: projectId }),
      supabase.rpc("tender_model_enabled"),
      all((from, to) =>
        supabase
          .from("tender_piece")
          .select("id, kind, file_name, language")
          .eq("project_id", projectId)
          .in("kind", [...QUOTE_KINDS])
          .order("seq")
          .range(from, to),
      ),
      equipmentLines(supabase, projectId),
      all((from, to) =>
        supabase
          .from("tender_quote_detail")
          .select("piece_id, supplier_reference, quoted_on, valid_until, author_id, created_at")
          .eq("project_id", projectId)
          .order("seq")
          .range(from, to),
      ),
      quoteLinks(supabase, projectId),
      all((from, to) =>
        supabase
          .from("tender_priced_reference")
          .select("equipment_id, reference")
          .eq("project_id", projectId)
          .order("seq")
          .range(from, to),
      ),
      all((from, to) =>
        supabase
          .from("tender_quote_comparison")
          .select(
            "id, piece_id, equipment_ids, outcome, requirement_count, removed, not_shown, model, prompt_version, created_at",
          )
          .eq("project_id", projectId)
          .order("seq")
          .range(from, to),
      ),
      validatedFeatures(supabase),
      people(supabase, projectId),
    ]);
  fail("writes", writes.error);
  fail("setting", on.error);
  fail("links", links.error);
  const pieceIds = pieces.map((p) => p.id);
  const detailOf = latestBy(details, (d) => d.piece_id);
  const referenceOf = latestBy(references, (r) => r.equipment_id);
  const comparisonOf = latestBy(comparisons, (c) => c.piece_id);
  const shown = [...comparisonOf.values()];
  const [fragments, rows] = await Promise.all([
    allIn(pieceIds, (chunk, from, to) =>
      supabase
        .from("tender_fragment")
        .select("id, piece_id, text, page, article")
        .in("piece_id", chunk)
        .order("piece_id")
        .order("ordinal")
        .range(from, to),
    ),
    allIn(
      shown.map((c) => c.id),
      (chunk, from, to) =>
        supabase
          .from("tender_quote_row")
          .select(
            "id, comparison_id, ordinal, kind, fragment_id, passage, value, unit, requirement_id, requirement_passage, flag, requirement_version(text, passage, quantity_kind, unit)",
          )
          .in("comparison_id", chunk)
          .order("comparison_id")
          .order("ordinal")
          .range(from, to),
    ),
  ]);
  const fragmentOf = new Map(fragments.map((f) => [f.id, f]));
  // What the neighbouring fragments of a piece write around one, as the reading saw it.
  const indexOf = new Map(fragments.map((f, i) => [f.id, i]));
  const around = (id: string) => {
    const i = indexOf.get(id) ?? -1;
    const near = (j: number) =>
      fragments[j]?.piece_id === fragments[i]?.piece_id ? (fragments[j]?.text ?? "") : "";
    return { before: `${near(i - 1)}\n`, after: `\n${near(i + 1)}` };
  };
  const equipmentOf = new Map(list.equipment.map((e) => [e.id, e]));
  const priced = list.equipment.filter((e) => referenceOf.get(e.id)?.reference);
  const submitted = await submittedText(
    supabase,
    priced.flatMap((e) => (e.datasheetEntryId ? [e.datasheetEntryId] : [])),
  );
  const trade = (name: string) =>
    new Set(list.packages.filter((p) => p.trade === name).map((p) => p.id));
  const [smoke, sprinkler, lowCurrent] = [
    trade("smoke_control"),
    trade("sprinkler"),
    trade("low_current"),
  ];

  const quotes = pieces.map((piece) => {
    const own = fragments.filter((f) => f.piece_id === piece.id);
    const text = own.map((f) => f.text).join("\n");
    const linked = (links.data ?? [])
      .filter((l) => l.piece_id === piece.id)
      .flatMap((l) => equipmentOf.get(l.equipment_id) ?? [])
      .sort((x, y) => (x.tag < y.tag ? -1 : x.tag > y.tag ? 1 : x.id < y.id ? -1 : 1));
    const linkedIds = new Set(linked.map((e) => e.id));
    const detail = detailOf.get(piece.id);
    const comparison = comparisonOf.get(piece.id);
    const fireSafety =
      quoteFireSafety({
        workPackageIds: [...new Set(linked.map((e) => e.workPackageId))],
        smokePackages: smoke,
        sprinklerPackages: sprinkler,
        lowCurrentPackages: lowCurrent,
        text: [piece.file_name, text, ...linked.map((e) => `${e.tag} ${e.designation}`)].join("\n"),
      }) !== null;
    // R28 at read time, as R22 does: a value found within its bound is hidden whenever the quote is
    // fire safety NOW (a smoke line linked after the comparison) or its requirement is emergency
    // lighting, whatever was stored; counted with the ones never stored.
    const displayed = comparison
      ? displayedRows(
          rows.filter((r) => r.comparison_id === comparison.id),
          {
            indicative: true,
            fireSafety,
            fireSafetyRow: (r) =>
              r.requirement_version !== null && emergencyLightingVersion(r.requirement_version),
          },
        )
      : { shown: [], hidden: 0 };
    return {
      id: piece.id,
      fileName: piece.file_name,
      kind: piece.kind,
      detail: detail
        ? {
            supplierReference: detail.supplier_reference,
            quotedOn: detail.quoted_on,
            validUntil: detail.valid_until,
            by: names.get(detail.author_id) ?? null,
            at: detail.created_at,
          }
        : null,
      // What the rules read in the quote's own text, for a person to confirm or correct.
      proposal: proposeQuoteDetail(text, piece.language),
      lines: linked.map((e) => {
        const reference = referenceOf.get(e.id)?.reference ?? null;
        const entry = e.datasheetEntryId ? submitted.get(e.datasheetEntryId) : undefined;
        return {
          equipmentId: e.id,
          tag: e.tag,
          designation: e.designation,
          workPackageId: e.workPackageId,
          workPackageCode: e.workPackageCode,
          pricedReference: reference,
          // Only once a datasheet was submitted for the line; information, never a gap.
          referenceState:
            reference && entry && entry.documents > 0
              ? pricedReferenceState(reference, entry.text)
              : null,
        };
      }),
      proposedLines: list.equipment
        .filter((e) => !linkedIds.has(e.id) && textNamesTag(text, e.tag))
        .map((e) => ({
          equipmentId: e.id,
          tag: e.tag,
          designation: e.designation,
          workPackageCode: e.workPackageCode,
        })),
      fireSafety,
      comparison: comparison
        ? {
            id: comparison.id,
            at: comparison.created_at,
            model: comparison.model,
            outcome: comparison.outcome,
            requirementCount: comparison.requirement_count,
            removed: comparison.removed,
            notShown: comparison.not_shown + displayed.hidden,
            indicative: featureIndicative(
              validated,
              "tender_priced_equipment",
              comparison.prompt_version,
            ),
            // The lines linked now are not those it was made for: to run again.
            stale: !sameSet(comparison.equipment_ids, [...linkedIds]),
            rows: displayed.shown.map((r) => {
              const fragment = r.fragment_id ? fragmentOf.get(r.fragment_id) : undefined;
              return {
                id: r.id,
                kind: r.kind,
                // Shown with its amounts masked, read in the fragment that writes it; a
                // passage whose fragment could not be read is not shown at all.
                passage:
                  r.passage === null
                    ? null
                    : fragment
                      ? shownQuotePassage(fragment.text, r.passage, around(fragment.id))
                      : "",
                page: fragment?.page ?? null,
                article: fragment?.article ?? null,
                value: r.value,
                unit: r.unit,
                requirementId: r.requirement_id,
                requirementPassage: r.requirement_passage,
                flag: r.flag,
              };
            }),
          }
        : null,
    };
  });
  return {
    canWrite: writes.data === true,
    modelOn: on.data === true,
    quotes,
    // Every line of the equipment list, for a person to link one the rules did not propose.
    equipment: list.equipment.map((e) => ({
      id: e.id,
      tag: e.tag,
      designation: e.designation,
      workPackageCode: e.workPackageCode,
    })),
  };
}
export type TenderQuotesView = NonNullable<Awaited<ReturnType<typeof readTenderQuotes>>>;
export type TenderQuote = TenderQuotesView["quotes"][number];

/** The equipment priced, as the handover sheet lists it: one line per quote and linked line. */
export async function pricedEquipment(supabase: Client, projectId: string) {
  const view = await readTenderQuotes(supabase, projectId);
  if (!view) return [];
  return view.quotes.flatMap((q) =>
    q.lines.map((l) => ({
      id: `${q.id}:${l.equipmentId}`,
      tag: l.tag,
      designation: l.designation,
      quote: q.fileName,
      supplierReference: q.detail?.supplierReference ?? "",
      quotedOn: q.detail?.quotedOn ?? "",
      validUntil: q.detail?.validUntil ?? "",
      pricedReference: l.pricedReference ?? "",
      workPackageIds: [l.workPackageId],
    })),
  );
}

export type QuoteError = "forbidden" | "invalid" | "failed";
const refusal = (error: { code?: string }): QuoteError =>
  error.code === "42501"
    ? "forbidden"
    : error.code === "22023" || error.code === "23514" || error.code === "22008"
      ? "invalid"
      : "failed";
type Done = { ok: true } | { ok: false; error: QuoteError };

/** A person records, or confirms, what a quote says of itself. */
export async function recordQuoteDetail(
  supabase: Client,
  input: {
    pieceId: string;
    supplierReference: string;
    quotedOn: string | null;
    validUntil: string | null;
  },
): Promise<Done> {
  const { error } = await supabase.rpc("record_tender_quote_detail", {
    p_piece_id: input.pieceId,
    p_supplier_reference: input.supplierReference,
    p_quoted_on: input.quotedOn ?? undefined,
    p_valid_until: input.validUntil ?? undefined,
  });
  return error ? { ok: false, error: refusal(error) } : { ok: true };
}

/** A person links a quote to a line of the equipment list, or takes the link away. */
export async function setQuoteLine(
  supabase: Client,
  input: { pieceId: string; equipmentId: string; linked: boolean },
): Promise<Done> {
  const { error } = await supabase.rpc("set_tender_quote_line", {
    p_piece_id: input.pieceId,
    p_equipment_id: input.equipmentId,
    p_linked: input.linked,
  });
  return error ? { ok: false, error: refusal(error) } : { ok: true };
}

/** A person records the reference of the model priced for a line; an empty one withdraws it. */
export async function recordPricedReference(
  supabase: Client,
  input: { equipmentId: string; reference: string },
): Promise<Done> {
  const { error } = await supabase.rpc("record_tender_priced_reference", {
    p_equipment_id: input.equipmentId,
    p_reference: input.reference,
  });
  return error ? { ok: false, error: refusal(error) } : { ok: true };
}

export type ComparisonError =
  | "forbidden"
  | "settingOff"
  | "noProvider"
  | "notLinked"
  | "linesChanged"
  | "cap"
  | "modelError"
  | "failed";

/**
 * Compares one linked quote with the validated requirements of its lines' work packages and
 * records the result. No call is made unless the database gave a claim for it: with the
 * deployment's setting off there is none.
 */
export async function runQuoteComparison(
  supabase: Client,
  pieceId: string,
  resolve: Resolver = defaultResolver,
): Promise<
  | { ok: true; outcome: "compared" | "nothing_found"; rows: number }
  | { ok: false; error: ComparisonError }
> {
  const piece = await supabase
    .from("tender_piece")
    .select("id, project_id, file_name, language")
    .eq("id", pieceId)
    .maybeSingle();
  if (piece.error || !piece.data) return { ok: false, error: "forbidden" };
  const projectId = piece.data.project_id;
  let model: DatasheetModel;
  try {
    model = await resolve();
  } catch (error) {
    if (!(error instanceof NoProviderError)) throw error;
    return { ok: false, error: "noProvider" };
  }
  const claim = await supabase.rpc("claim_tender_quote_call", {
    p_piece_id: pieceId,
    p_model: model.model,
    p_prompt_version: PRICED_EQUIPMENT_PROMPT_VERSION,
  });
  if (claim.error || !claim.data)
    return {
      ok: false,
      error:
        claim.error?.code === "AR124"
          ? "settingOff"
          : claim.error?.code === "AR128"
            ? "notLinked"
            : claim.error?.code === "42501"
              ? "forbidden"
              : "failed",
    };

  const [fragments, baseline, register, links, list] = await Promise.all([
    all((from, to) =>
      supabase
        .from("tender_fragment")
        .select("id, text")
        .eq("piece_id", pieceId)
        .order("ordinal")
        .range(from, to),
    ),
    supabase.rpc("baseline_in_force", { p_project_id: projectId }),
    readRegister(supabase, projectId),
    quoteLinks(supabase, projectId, pieceId),
    equipmentLines(supabase, projectId),
  ]);
  fail("baseline", baseline.error);
  fail("links", links.error);
  const linkedIds = new Set(
    (links.data ?? []).filter((l) => l.piece_id === pieceId).map((l) => l.equipment_id),
  );
  const linked = list.equipment.filter((e) => linkedIds.has(e.id));
  const workPackageIds = [...new Set(linked.map((e) => e.workPackageId))];
  const text = fragments.map((f) => f.text).join("\n");
  const requirements = selectRequirements(register, {
    inBaseline: new Set((baseline.data ?? []).map((b) => b.document_id)),
    workPackageId: null,
    workPackageIds: new Set(workPackageIds),
    datasheetText: text,
  });
  const trade = (name: string) =>
    new Set(list.packages.filter((p) => p.trade === name).map((p) => p.id));
  const fireSafety = quoteFireSafety({
    workPackageIds,
    smokePackages: trade("smoke_control"),
    sprinklerPackages: trade("sprinkler"),
    lowCurrentPackages: trade("low_current"),
    text: [piece.data.file_name, text, ...linked.map((e) => `${e.tag} ${e.designation}`)].join(
      "\n",
    ),
  });
  // The setting read again just before the call: one turned off since the claim sends nothing.
  const still = await supabase.rpc("tender_model_enabled");
  if (still.error || still.data !== true) return { ok: false, error: "settingOff" };
  let result: Awaited<ReturnType<typeof compareQuote>>;
  try {
    result = await compareQuote(
      model,
      {
        language: piece.data.language,
        fragments,
        requirements,
        fireSafety: fireSafety !== null,
      },
      // The claim succeeded: the database read the setting as on for this call.
      (input) => buildQuotePrompt(input, { tenderModel: true }),
    );
  } catch (error) {
    if (error instanceof TenderTextWithheld) return { ok: false, error: "settingOff" };
    // The provider's message is not passed on and not logged: it might quote the request.
    return { ok: false, error: error instanceof CallCapError ? "cap" : "failed" };
  }
  // A call that gave no answer leaves the quote as it was: the claim is the trace of it.
  if (result.outcome === "model_error") return { ok: false, error: "modelError" };
  const recorded = await supabase.rpc("record_tender_quote_comparison", {
    p_call_id: claim.data,
    p_outcome: result.outcome,
    p_requirement_count: requirements.length,
    p_removed: result.removed,
    p_not_shown: result.notShown,
    // The lines the requirements were read from: refused if the links changed meanwhile.
    p_equipment_ids: linked.map((e) => e.id),
    p_rows: result.rows.map((r) => ({
      kind: r.kind,
      fragment_id: r.characteristic?.fragmentId ?? null,
      passage: r.characteristic?.passage ?? null,
      value: r.characteristic?.value ?? null,
      unit: r.characteristic?.unit ?? null,
      requirement_version_id: r.requirement?.versionId ?? null,
      requirement_passage: r.requirement?.passage ?? null,
      flag: r.flag,
    })),
  });
  if (recorded.error)
    return {
      ok: false,
      error:
        recorded.error.code === "AR124"
          ? "settingOff"
          : recorded.error.code === "AR128"
            ? "notLinked"
            : recorded.error.code === "AR129"
              ? "linesChanged"
              : recorded.error.code === "42501"
                ? "forbidden"
                : "failed",
    };
  return { ok: true, outcome: result.outcome, rows: result.rows.length };
}
