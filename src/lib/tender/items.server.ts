// R90: the offer assumptions register on the server. Every read and every write goes through the
// caller's own session; the server's own key reads nothing of the tender file (it serves the
// model settings and the call log only, through resolveModel).
//
// The one place of the tender file that calls a model, and only behind the deployment's
// setting: a call is claimed from the database first (the setting, the run and its cap are the
// database's), its answer is guarded here and checked again there, and nothing a model returns
// is more than `proposed`.
import {
  CallCapError,
  LlmError,
  NoProviderError,
  type OfferItemModel,
  type OfferItemsAnswer,
} from "../llm";
import { resolveModel } from "../model-settings/settings.server";
import { featureIndicative, validatedFeatures } from "../validation/features";
import { holdsAmount, maskPassage, maskPassageIn, shownPassage } from "./amounts";
import {
  FATED_KINDS,
  guardOfferItems,
  ITEM_LIMITS,
  oneLine,
  quoteOfferRun,
  type TenderItemFate,
  type TenderItemStatus,
} from "./items";
import { buildOfferItemsPrompt, OFFER_ITEMS_PROMPT_VERSION } from "./items-prompt";
import {
  SENT_FRAGMENT_CHARS,
  type TenderItemKind,
  type TenderKind,
  type TenderStanding,
} from "./kinds";
import { all, allIn, type Client, fragmentsAround } from "./reading.server";

/** Calls made per request: the screen asks again while it stays open. */
export const RUN_BATCH = 4;

type Resolver = () => Promise<OfferItemModel>;
const defaultResolver: Resolver = () => resolveModel("offer_item_proposal");

const fail = (what: string, error: { code?: string } | null) => {
  if (error) throw new Error(`tender items: ${what} ${error.code ?? ""}`.trim());
};

type Row = {
  id: string;
  origin: "person" | "llm";
  created_by: string;
  created_at: string;
  model: string | null;
  prompt_version: string | null;
  passage: string | null;
  /** What the fragment writes just before and just after the passage, where it first writes it. */
  around: { before: string; after: string } | null;
  /** The fragment's text, only when it writes the passage more than once. */
  repeated: string | null;
  piece: {
    id: string;
    file_name: string;
    kind: TenderKind;
    kind_label: string | null;
    standing: TenderStanding | null;
  } | null;
  fragment: {
    id: string;
    article: string | null;
    page: number | null;
    sheet: string | null;
    row_number: number | null;
  } | null;
  version: {
    id: string;
    status: TenderItemStatus;
    kind: TenderItemKind;
    text: string;
    article: string | null;
    equipment_tag: string | null;
    origin: "person" | "llm";
    author_id: string;
    created_at: string;
    work_package_ids: string[];
  };
  versions: number;
  fate: {
    fate: TenderItemFate;
    passage: string | null;
    around: { before: string; after: string } | null;
    repeated: string | null;
    document_id: string | null;
    file_name: string | null;
    article: string | null;
    author_id: string;
    created_at: string;
  } | null;
};

export type OfferItem = {
  id: string;
  origin: "person" | "llm";
  /** The model that proposed it; null for an item a person entered. */
  model: string | null;
  /** Proposed by the model under a version of the feature no person validated. */
  indicative: boolean;
  enteredBy: string | null;
  enteredAt: string;
  /** The written source, its passage with amounts masked; null for an item a person states. */
  source: {
    pieceId: string;
    pieceName: string;
    pieceKind: TenderKind;
    pieceKindLabel: string | null;
    standing: TenderStanding | null;
    article: string | null;
    page: number | null;
    sheet: string | null;
    row: number | null;
    passage: string;
  } | null;
  status: TenderItemStatus;
  kind: TenderItemKind;
  text: string;
  article: string | null;
  equipmentTag: string | null;
  workPackageIds: string[];
  decidedBy: string | null;
  decidedAt: string;
  versions: number;
  /** What became of a validated variant or option; null for every other item. */
  fate: {
    fate: TenderItemFate;
    fileName: string | null;
    article: string | null;
    passage: string | null;
    by: string | null;
    at: string;
  } | null;
  fated: boolean;
};

/** The items of a project as the screens and the handover sheet show them. */
export async function offerItems(supabase: Client, projectId: string): Promise<OfferItem[]> {
  const [rows, people, validated] = await Promise.all([
    supabase.rpc("tender_item_rows", { p_project_id: projectId }),
    supabase.rpc("tender_item_people", { p_project_id: projectId }),
    validatedFeatures(supabase),
  ]);
  fail("rows", rows.error);
  fail("people", people.error);
  const email = new Map((people.data ?? []).map((p) => [p.user_id, p.email]));
  const list = (rows.data ?? []) as unknown as Row[];
  // A passage is shown read with the neighbouring fragments of its piece too: an amount split
  // between two fragments is masked (R92 review).
  const fragmentOf = await fragmentsAround(
    supabase,
    list.flatMap((r) => (r.fragment && r.passage ? [r.fragment.id] : [])),
  );
  const shownSource = (r: Row, passage: string) => {
    const f = r.fragment ? fragmentOf.get(r.fragment.id) : undefined;
    return f
      ? shownPassage(f.text, passage, f.around)
      : r.repeated
        ? maskPassageIn(r.repeated, passage)
        : maskPassage(passage, r.around?.before, r.around?.after);
  };
  return list.map((r) => {
    const fated = r.version.status === "validated" && FATED_KINDS.includes(r.version.kind);
    return {
      id: r.id,
      origin: r.origin,
      model: r.origin === "llm" ? r.model : null,
      indicative:
        r.origin === "llm" && featureIndicative(validated, "tender_offer_items", r.prompt_version),
      enteredBy: email.get(r.created_by) ?? null,
      enteredAt: r.created_at,
      source:
        r.piece && r.passage
          ? {
              pieceId: r.piece.id,
              pieceName: r.piece.file_name,
              pieceKind: r.piece.kind,
              pieceKindLabel: r.piece.kind_label,
              standing: r.piece.standing,
              article: r.fragment?.article ?? null,
              page: r.fragment?.page ?? null,
              sheet: r.fragment?.sheet ?? null,
              row: r.fragment?.row_number ?? null,
              passage: shownSource(r, r.passage),
            }
          : null,
      status: r.version.status,
      kind: r.version.kind,
      text: r.version.text,
      article: r.version.article,
      equipmentTag: r.version.equipment_tag,
      workPackageIds: r.version.work_package_ids,
      decidedBy: email.get(r.version.author_id) ?? null,
      decidedAt: r.version.created_at,
      versions: r.versions,
      fate:
        fated && r.fate
          ? {
              fate: r.fate.fate,
              fileName: r.fate.file_name,
              article: r.fate.article,
              passage:
                r.fate.passage === null
                  ? null
                  : r.fate.repeated
                    ? maskPassageIn(r.fate.repeated, r.fate.passage)
                    : maskPassage(r.fate.passage, r.fate.around?.before, r.fate.around?.after),
              by: email.get(r.fate.author_id) ?? null,
              at: r.fate.created_at,
            }
          : null,
      fated,
    };
  });
}

const RUN_END_REASONS = [
  "done",
  "cap",
  "stopped_by_person",
  "superseded",
  "setting_off",
  "model_changed",
  "no_provider",
  "monthly_cap",
  "provider_error",
] as const;
export type RunEndReason = (typeof RUN_END_REASONS)[number];

export type OfferRun = {
  id: string;
  model: string;
  callCap: number;
  quotedCalls: number;
  startedAt: string;
  pieces: number;
  ended: RunEndReason | null;
  calls: number;
  examined: number;
  proposed: number;
  refused: number;
  known: number;
  /** Calls that got no answer the server could read: counted against the cap, to run again. */
  unanswered: number;
};

/** The latest run of a project, with its counts. */
export async function latestOfferRun(
  supabase: Client,
  projectId: string,
): Promise<OfferRun | null> {
  const run = await supabase
    .from("tender_item_run")
    .select("id, model, call_cap, quoted_calls, started_at")
    .eq("project_id", projectId)
    .order("seq", { ascending: false })
    .limit(1)
    .maybeSingle();
  fail("run", run.error);
  if (!run.data) return null;
  const runId = run.data.id;
  const [end, pieces, calls] = await Promise.all([
    supabase.from("tender_item_run_end").select("reason").eq("run_id", runId).maybeSingle(),
    supabase
      .from("tender_item_run_piece")
      .select("piece_id", { count: "exact", head: true })
      .eq("run_id", runId),
    all((from, to) =>
      supabase
        .from("tender_item_call")
        .select("id")
        .eq("run_id", runId)
        .order("seq")
        .range(from, to),
    ),
  ]);
  fail("run end", end.error);
  fail("run pieces", pieces.error);
  const scans = await allIn(
    calls.map((c) => c.id),
    (chunk, from, to) =>
      supabase
        .from("tender_item_scan")
        .select("call_id, proposed, refused, known")
        .in("call_id", chunk)
        .order("seq")
        .range(from, to),
  );
  const sum = (key: "proposed" | "refused" | "known") => scans.reduce((n, s) => n + s[key], 0);
  return {
    id: run.data.id,
    model: run.data.model,
    callCap: run.data.call_cap,
    quotedCalls: run.data.quoted_calls,
    startedAt: run.data.started_at,
    pieces: pieces.count ?? 0,
    ended: end.data?.reason ?? null,
    calls: calls.length,
    examined: scans.length,
    proposed: sum("proposed"),
    refused: sum("refused"),
    known: sum("known"),
    unanswered: calls.length - scans.length,
  };
}

/** The register's screen, or null for an account that does not read the tender file. */
export async function readOfferItems(supabase: Client, projectId: string) {
  const reads = await supabase.rpc("reads_tender", { p_project_id: projectId });
  if (reads.error || reads.data !== true) return null;
  const [writes, on, items, pieces, standings, packages, inForce, run] = await Promise.all([
    supabase.rpc("writes_tender", { p_project_id: projectId }),
    supabase.rpc("tender_model_enabled"),
    offerItems(supabase, projectId),
    supabase
      .from("tender_piece")
      .select("id, file_name, kind, kind_label")
      .eq("project_id", projectId)
      .order("seq"),
    // Every record, page by page: the latest one of a piece is its standing.
    all((from, to) =>
      supabase
        .from("tender_piece_standing")
        .select("piece_id, standing")
        .eq("project_id", projectId)
        .order("seq")
        .range(from, to),
    ).then((data) => ({ data, error: null })),
    supabase.from("work_package").select("id, code").eq("project_id", projectId).order("code"),
    supabase.rpc("baseline_in_force", { p_project_id: projectId }),
    latestOfferRun(supabase, projectId),
  ]);
  fail("writes", writes.error);
  fail("setting", on.error);
  fail("pieces", pieces.error);
  fail("standings", standings.error);
  fail("packages", packages.error);
  fail("baseline", inForce.error);
  const documentIds = [...new Set((inForce.data ?? []).map((b) => b.document_id))];
  const documents = await allIn(documentIds, (chunk, from, to) =>
    supabase.from("document").select("id, file_name").in("id", chunk).order("id").range(from, to),
  );
  const standingOf = new Map((standings.data ?? []).map((s) => [s.piece_id, s.standing]));
  return {
    canWrite: writes.data === true,
    modelOn: on.data === true,
    items,
    counts: {
      proposed: items.filter((i) => i.status === "proposed").length,
      validated: items.filter((i) => i.status === "validated").length,
      rejected: items.filter((i) => i.status === "rejected").length,
    },
    pieces: (pieces.data ?? []).map((p) => ({
      id: p.id,
      fileName: p.file_name,
      kind: p.kind,
      kindLabel: p.kind_label,
      standing: standingOf.get(p.id) ?? null,
    })),
    workPackages: packages.data ?? [],
    baseline: documents
      .map((d) => ({ id: d.id, fileName: d.file_name }))
      .sort((a, b) => a.fileName.localeCompare(b.fileName)),
    run,
  };
}
export type OfferItemsView = NonNullable<Awaited<ReturnType<typeof readOfferItems>>>;

export type ItemError =
  | "forbidden"
  | "amount"
  | "passageNotFound"
  | "notFated"
  | "invalid"
  | "failed";

const itemFailure = (code: string | undefined): ItemError =>
  code === "42501"
    ? "forbidden"
    : code === "AR127"
      ? "passageNotFound"
      : code === "AR126"
        ? "notFated"
        : code === "22023" || code === "23503" || code === "22P02" || code === "23514"
          ? "invalid"
          : "failed";

type Written = { ok: true } | { ok: false; error: ItemError };

export type ItemInput = {
  kind: TenderItemKind;
  text: string;
  workPackageIds: string[];
  article: string;
  equipmentTag: string;
};

const amountIn = (input: Pick<ItemInput, "text" | "article" | "equipmentTag">) =>
  holdsAmount(input.text) || holdsAmount(input.article) || holdsAmount(input.equipmentTag);

/** What a person typed, as the register keeps it: one line each, within its length. */
const written = <T extends ItemInput>(input: T): T => ({
  ...input,
  text: oneLine(input.text, ITEM_LIMITS.text),
  article: oneLine(input.article, ITEM_LIMITS.label),
  equipmentTag: oneLine(input.equipmentTag, ITEM_LIMITS.label),
});

/** An item a person enters, with a passage of a piece or with no written source. */
export async function recordOfferItem(
  supabase: Client,
  projectId: string,
  typed: ItemInput & { pieceId: string | null; passage: string },
): Promise<Written> {
  const input = written(typed);
  if (amountIn(input)) return { ok: false, error: "amount" };
  const passage = input.passage.normalize("NFC").trim();
  if ((input.pieceId === null) !== (passage === "") || input.text === "")
    return { ok: false, error: "invalid" };
  if (input.pieceId !== null && passage.length < 3) return { ok: false, error: "passageNotFound" };
  const { error } = await supabase.rpc("record_tender_item", {
    p_project_id: projectId,
    p_kind: input.kind,
    p_text: input.text,
    p_work_package_ids: input.workPackageIds,
    p_article: input.article,
    p_equipment_tag: input.equipmentTag,
    ...(input.pieceId && { p_piece_id: input.pieceId, p_passage: passage }),
  });
  return error ? { ok: false, error: itemFailure(error.code) } : { ok: true };
}

/** A person validates or rejects an item, as it is or corrected. */
export async function decideOfferItem(
  supabase: Client,
  itemId: string,
  status: "validated" | "rejected",
  typed: ItemInput,
): Promise<Written> {
  const input = written(typed);
  if (amountIn(input)) return { ok: false, error: "amount" };
  if (input.text === "") return { ok: false, error: "invalid" };
  const { error } = await supabase.rpc("decide_tender_item", {
    p_item_id: itemId,
    p_status: status,
    p_work_package_ids: input.workPackageIds,
    p_kind: input.kind,
    p_text: input.text,
    p_article: input.article,
    p_equipment_tag: input.equipmentTag,
  });
  return error ? { ok: false, error: itemFailure(error.code) } : { ok: true };
}

/** What became of a validated variant or option, with its baseline passage when retained. */
export async function recordOfferFate(
  supabase: Client,
  itemId: string,
  fate: TenderItemFate,
  citation: { documentId: string; passage: string } | null,
): Promise<Written> {
  if ((fate === "retained") !== (citation !== null)) return { ok: false, error: "invalid" };
  if (citation && citation.passage.normalize("NFC").trim().length < 3)
    return { ok: false, error: "passageNotFound" };
  const { error } = await supabase.rpc("record_tender_item_fate", {
    p_item_id: itemId,
    p_fate: fate,
    ...(citation && { p_document_id: citation.documentId, p_passage: citation.passage }),
  });
  return error ? { ok: false, error: itemFailure(error.code) } : { ok: true };
}

// --- The model, behind the setting ---------------------------------------------------------------

export type RunError =
  | "forbidden"
  | "settingOff"
  | "noProvider"
  | "nothingLeft"
  | "modelChanged"
  | "cap"
  | "failed";

type RunFragment = {
  id: string;
  text: string;
  article: string | null;
  section_path: string[];
  page: number | null;
  piece_id: string;
};

async function modelName(resolve: Resolver): Promise<string | null> {
  try {
    return (await resolve()).model;
  } catch (error) {
    if (error instanceof NoProviderError) return null;
    throw error;
  }
}

/** What a run on these pieces would send, before anything is sent. */
async function scopeOf(supabase: Client, projectId: string, pieceIds: string[], model: string) {
  const [pieces, fragments, scans] = await Promise.all([
    supabase.from("tender_piece").select("id, kind").eq("project_id", projectId).in("id", pieceIds),
    allIn(pieceIds, (chunk, from, to) =>
      supabase
        .from("tender_fragment")
        .select("id, text, article, section_path, page, piece_id")
        .eq("project_id", projectId)
        .in("piece_id", chunk)
        .order("piece_id")
        .order("ordinal")
        .range(from, to),
    ),
    all((from, to) =>
      supabase
        .from("tender_item_scan")
        .select("fragment_id")
        .eq("project_id", projectId)
        .eq("model", model)
        .eq("prompt_version", OFFER_ITEMS_PROMPT_VERSION)
        .order("seq")
        .range(from, to),
    ),
  ]);
  fail("pieces", pieces.error);
  const kinds = new Map((pieces.data ?? []).map((p) => [p.id, p.kind]));
  const examined = new Set(scans.map((s) => s.fragment_id));
  return {
    pieces: kinds.size,
    fragments: fragments.length,
    all: fragments as RunFragment[],
    left: (fragments as RunFragment[]).filter((f) => !examined.has(f.id)),
    kinds,
  };
}

/**
 * The quote of a run: pieces, fragments, calls, token range, and a cost range only when a
 * deployment administrator recorded the model's prices. Nothing is sent to any model here: the
 * prompts are only measured.
 */
export async function quoteOfferItems(
  supabase: Client,
  projectId: string,
  pieceIds: string[],
  resolve: Resolver = defaultResolver,
) {
  const [writes, on] = await Promise.all([
    supabase.rpc("writes_tender", { p_project_id: projectId }),
    supabase.rpc("tender_model_enabled"),
  ]);
  if (writes.error || writes.data !== true)
    return { ok: false as const, error: "forbidden" as const };
  if (on.error || on.data !== true) return { ok: false as const, error: "settingOff" as const };
  const model = await modelName(resolve);
  if (!model) return { ok: false as const, error: "noProvider" as const };
  const scope = await scopeOf(supabase, projectId, pieceIds, model);
  const price = await supabase
    .from("model_price")
    .select("input_price_per_million, output_price_per_million, currency")
    .eq("model", model)
    .order("seq", { ascending: false })
    .limit(1)
    .maybeSingle();
  fail("price", price.error);
  const sizes = scope.left.map((f) => {
    const prompt = buildOfferItemsPrompt(
      {
        text: f.text,
        article: f.article,
        sectionPath: f.section_path,
        pieceKind: scope.kinds.get(f.piece_id) ?? "other",
      },
      { tenderModel: true },
    );
    return prompt.system.length + prompt.user.length;
  });
  return {
    ok: true as const,
    model,
    pieces: scope.pieces,
    fragments: scope.fragments,
    examined: scope.fragments - scope.left.length,
    // The model reads a fragment's first SENT_FRAGMENT_CHARS only: what comes after is examined
    // by no run, and the screen says how many fragments that leaves in part to a person.
    cut: scope.all.filter((f) => f.text.length > SENT_FRAGMENT_CHARS).length,
    ...quoteOfferRun(sizes, price.data ?? null),
  };
}
export type OfferQuote = Extract<Awaited<ReturnType<typeof quoteOfferItems>>, { ok: true }>;

const runFailure = (code: string | undefined): RunError =>
  code === "42501"
    ? "forbidden"
    : code === "AR124"
      ? "settingOff"
      : code === "AR125"
        ? "cap"
        : "failed";

/** Starts a run with the cap the person confirmed after the quote. */
export async function startOfferRun(
  supabase: Client,
  projectId: string,
  pieceIds: string[],
  callCap: number,
  resolve: Resolver = defaultResolver,
  quotedModel?: string,
): Promise<{ ok: true; runId: string } | { ok: false; error: RunError }> {
  const model = await modelName(resolve);
  if (!model) return { ok: false, error: "noProvider" };
  // The run starts under the model the person saw estimated, or not at all (the screen always
  // says which one it was).
  if (quotedModel !== undefined && model !== quotedModel)
    return { ok: false, error: "modelChanged" };
  const { data, error } = await supabase.rpc("start_tender_item_run", {
    p_project_id: projectId,
    p_piece_ids: pieceIds,
    p_call_cap: callCap,
    p_model: model,
    p_prompt_version: OFFER_ITEMS_PROMPT_VERSION,
  });
  return error ? { ok: false, error: runFailure(error.code) } : { ok: true, runId: data };
}

/** A person stops a run. */
export async function stopOfferRun(supabase: Client, runId: string): Promise<boolean> {
  const { error } = await supabase.rpc("end_tender_item_run", {
    p_run_id: runId,
    p_reason: "stopped_by_person",
  });
  return !error;
}

export type Advance =
  | { ok: false; error: "forbidden" | "failed" }
  | { ok: true; ended: RunEndReason | null; calls: number; failed: number };

/**
 * Advances a run by at most a batch of calls. Each call is claimed from the database, which
 * refuses it when the setting is off, when the run is over or at its cap; the answer is guarded
 * and recorded, and a call the model failed is counted, never recorded as examined.
 */
export async function advanceOfferRun(
  supabase: Client,
  runId: string,
  resolve: Resolver = defaultResolver,
  batch = RUN_BATCH,
): Promise<Advance> {
  const end = async (
    reason: "no_provider" | "monthly_cap" | "provider_error",
    calls: number,
    failed: number,
  ) => {
    const { error } = await supabase.rpc("end_tender_item_run", {
      p_run_id: runId,
      p_reason: reason,
    });
    if (error)
      return {
        ok: false as const,
        error: error.code === "42501" ? ("forbidden" as const) : ("failed" as const),
      };
    return { ok: true as const, ended: reason, calls, failed };
  };
  let model: OfferItemModel;
  try {
    model = await resolve();
  } catch (error) {
    if (!(error instanceof NoProviderError)) throw error;
    return end("no_provider", 0, 0);
  }
  let calls = 0;
  let failed = 0;
  while (calls < batch) {
    const claim = await supabase.rpc("claim_tender_item_call", {
      p_run_id: runId,
      p_model: model.model,
      // A run started under another version of the prompt ends here: nothing is sent for it.
      p_prompt_version: OFFER_ITEMS_PROMPT_VERSION,
    });
    if (claim.error)
      return { ok: false, error: claim.error.code === "42501" ? "forbidden" : "failed" };
    const next = claim.data?.[0];
    if (next?.state !== "call" || !next.call_id || !next.fragment_id)
      return { ok: true, ended: next?.reason ?? "done", calls, failed };
    const fragment = await supabase
      .from("tender_fragment")
      .select("id, text, article, section_path, page, piece_id, tender_piece!inner(kind)")
      .eq("id", next.fragment_id)
      .single();
    if (fragment.error) return { ok: false, error: "failed" };
    const f = fragment.data;
    calls++;
    let answer: OfferItemsAnswer;
    try {
      answer = await model.proposeOfferItems(
        // The claim succeeded: the database read the setting as on for this call.
        buildOfferItemsPrompt(
          {
            text: f.text,
            article: f.article,
            sectionPath: f.section_path,
            pieceKind: f.tender_piece.kind,
          },
          { tenderModel: true },
        ),
        {
          id: f.id,
          text: f.text,
          article: f.article,
          sectionPath: f.section_path,
          page: f.page,
          pieceKind: f.tender_piece.kind,
        },
      );
    } catch (error) {
      if (error instanceof LlmError) {
        failed++;
        continue;
      }
      // The provider's message is not passed on and not logged: it might quote the request.
      return end(error instanceof CallCapError ? "monthly_cap" : "provider_error", calls, failed);
    }
    const { kept, refused } = guardOfferItems(f.text, answer);
    const recorded = await supabase.rpc("record_tender_item_scan", {
      p_call_id: next.call_id,
      p_items: kept,
      p_refused: refused,
      p_input_tokens: answer.usage?.inputTokens ?? 0,
      p_output_tokens: answer.usage?.outputTokens ?? 0,
    });
    // The setting was turned off during the call: nothing is recorded, the next claim ends the
    // run. A fragment another run recorded meanwhile (23505) is examined: this answer is dropped.
    if (recorded.error && recorded.error.code !== "AR124" && recorded.error.code !== "23505")
      return { ok: false, error: recorded.error.code === "42501" ? "forbidden" : "failed" };
  }
  return { ok: true, ended: null, calls, failed };
}

// --- The deployment's setting ------------------------------------------------------------------------

/** The setting as a deployment administrator sees it; null for any other account. */
export async function readTenderModelSetting(supabase: Client) {
  const admin = await supabase.rpc("is_deployment_admin");
  if (admin.error || admin.data !== true) return null;
  const latest = await supabase
    .from("tender_model_setting")
    .select("enabled, operator_name, created_at")
    .order("seq", { ascending: false })
    .limit(1)
    .maybeSingle();
  fail("setting", latest.error);
  return {
    enabled: latest.data?.enabled ?? false,
    operatorName: latest.data?.operator_name ?? null,
    setAt: latest.data?.created_at ?? null,
  };
}

export async function setTenderModelSetting(
  supabase: Client,
  enabled: boolean,
  operatorName: string,
) {
  const { error } = await supabase.rpc("set_tender_model_setting", {
    p_enabled: enabled,
    p_operator_name: operatorName,
  });
  return error
    ? {
        ok: false as const,
        error: error.code === "42501" ? ("forbidden" as const) : ("failed" as const),
      }
    : { ok: true as const };
}
