// R92: the offer beside a remark's assessment and beside a change order, for the accounts that
// read the tender file. Every read goes through the caller's own session and the row policies;
// an account that does not read the tender file gets `null` and nothing is read for it. What
// this returns is shown in a panel of its own: it enters no prompt, no reply, no reply sheet and
// no export (the separation test holds the modules that build those to no import of this one).
import { maskAmounts } from "./amounts";
import { contractKeys, matchAll } from "./beside";
import { tenderDesignation } from "./compare";
import { offerItems } from "./items.server";
import type { PriceState, TenderItemKind, TenderStanding } from "./kinds";
import { all, allIn, type Client } from "./reading.server";

export type BesideTarget = { assessmentId: string } | { changeOrderId: string };

export type OfferBeside = {
  /** The article numbers and tags the contract side gives, as keys. */
  articles: string[];
  tags: string[];
  items: {
    id: string;
    kind: TenderItemKind;
    text: string;
    pieceName: string | null;
    standing: TenderStanding | null;
    match: { articles: string[]; tags: string[] };
  }[];
  itemCount: number;
  rows: {
    fragmentId: string;
    pieceName: string;
    standing: TenderStanding | null;
    sheet: string | null;
    row: number | null;
    article: string | null;
    designation: string;
    unit: string | null;
    quantity: string | null;
    priceState: PriceState | null;
    priceMention: string | null;
    match: { articles: string[]; tags: string[] };
  }[];
  rowCount: number;
};

const fail = (what: string, error: { code?: string } | null) => {
  if (error) throw new Error(`tender beside: ${what} ${error.code ?? ""}`.trim());
};

/** The contract fragments the target stands on: those an assessment cites, a change order's own. */
async function contractSide(supabase: Client, projectId: string, target: BesideTarget) {
  let ids: string[];
  if ("assessmentId" in target) {
    const { data, error } = await supabase
      .from("current_assessment")
      .select("id, citation(fragment_id)")
      .eq("project_id", projectId)
      .eq("id", target.assessmentId)
      .maybeSingle();
    fail("assessment", error);
    if (!data) return null;
    ids = [...new Set(data.citation.map((c) => c.fragment_id))];
    if (ids.length === 0) return [];
    const fragments = await allIn(ids, (chunk, from, to) =>
      supabase
        .from("fragment")
        .select("id, article, text")
        .eq("project_id", projectId)
        .in("id", chunk)
        .order("id")
        .range(from, to),
    );
    return fragments;
  }
  const order = await supabase
    .from("change_order")
    .select("document_id")
    .eq("project_id", projectId)
    .eq("document_id", target.changeOrderId)
    .maybeSingle();
  fail("change order", order.error);
  if (!order.data) return null;
  return all((from, to) =>
    supabase
      .from("live_fragment")
      .select("id, article, text")
      .eq("project_id", projectId)
      .eq("document_id", target.changeOrderId)
      .order("ordinal")
      .order("part")
      .range(from, to),
  );
}

/**
 * The validated items of the register and the rows of the pricing studies that share an article
 * number or an equipment tag with the target's contract fragments; null for an account that does
 * not read the tender file, or a target it does not read.
 */
export async function readOfferBeside(
  supabase: Client,
  projectId: string,
  target: BesideTarget,
): Promise<OfferBeside | null> {
  const reads = await supabase.rpc("reads_tender", { p_project_id: projectId });
  if (reads.error || reads.data !== true) return null;
  const contract = await contractSide(supabase, projectId, target);
  if (contract === null) return null;
  const [equipment, pieces, standings] = await Promise.all([
    all((from, to) =>
      supabase
        .from("equipment")
        .select("tag")
        .eq("project_id", projectId)
        .order("tag")
        .range(from, to),
    ),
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
        .from("tender_piece_standing")
        .select("piece_id, standing")
        .eq("project_id", projectId)
        .order("seq")
        .range(from, to),
    ),
  ]);
  const keys = contractKeys(
    contract,
    equipment.map((e) => e.tag),
  );
  const empty = { articles: [...keys.articles].sort(), tags: keys.tags };
  if (keys.articles.size === 0 && keys.tags.length === 0)
    return { ...empty, items: [], itemCount: 0, rows: [], rowCount: 0 };
  // Rows come in order: the last one of a piece is its standing.
  const standingOf = new Map(standings.map((s) => [s.piece_id, s.standing]));
  const nameOf = new Map(pieces.map((p) => [p.id, p.file_name]));
  const studies = pieces.filter((p) => p.kind === "pricing_study").map((p) => p.id);
  const [register, rows] = await Promise.all([
    offerItems(supabase, projectId),
    allIn(studies, (chunk, from, to) =>
      supabase
        .from("tender_fragment")
        .select(
          "id, piece_id, sheet, row_number, article, text, unit, quantity, price_state, price_mention",
        )
        .in("piece_id", chunk)
        .not("row_number", "is", null)
        .order("piece_id")
        .order("ordinal")
        .range(from, to),
    ),
  ]);
  const items = matchAll(
    keys,
    register.filter((i) => i.status === "validated").map((i) => ({ ...i, tag: i.equipmentTag })),
  );
  const matched = matchAll(
    keys,
    rows.map((r) => ({ ...r, tag: null })),
  );
  return {
    ...empty,
    items: items.shown.map((i) => ({
      id: i.id,
      kind: i.kind,
      // The database refuses an item whose text holds an amount; masked all the same.
      text: maskAmounts(i.text),
      pieceName: i.source?.pieceName ?? null,
      standing: i.source?.standing ?? null,
      match: i.match,
    })),
    itemCount: items.total,
    rows: matched.shown.map((r) => ({
      fragmentId: r.id,
      pieceName: nameOf.get(r.piece_id) ?? "",
      standing: (standingOf.get(r.piece_id) as TenderStanding | undefined) ?? null,
      sheet: r.sheet,
      row: r.row_number,
      article: r.article,
      // The row's designation, its amounts masked: a price is never shown, only what its cell
      // holds (filled, empty, a mention, unread).
      designation: maskAmounts(tenderDesignation(r.text, r.quantity, r.unit)),
      unit: r.unit === null ? null : maskAmounts(r.unit),
      quantity: r.quantity === null ? null : maskAmounts(r.quantity),
      priceState: r.price_state,
      priceMention: r.price_mention,
      match: r.match,
    })),
    rowCount: matched.total,
  };
}

/** Rows read around the one a link opens. */
const ROWS_AROUND = 30;

export type TenderRowsView = {
  fileName: string;
  kind: "tenderRows";
  sheet: string | null;
  row: number;
  rows: {
    row: number;
    article: string | null;
    designation: string;
    unit: string | null;
    quantity: string | null;
    priceState: PriceState | null;
    priceMention: string | null;
  }[];
};

/**
 * R92: a row of a pricing study opened in the source viewer (R8a), among the rows around it, as
 * the tender file holds them: never the workbook's own cells, so that no price is read or sent.
 * Null for a fragment the account does not read, or one that is not a row.
 */
export async function readTenderRows(
  supabase: Client,
  fragmentId: string,
): Promise<TenderRowsView | null> {
  const { data, error } = await supabase
    .from("tender_fragment")
    .select("piece_id, sheet, row_number, tender_piece(file_name)")
    .eq("id", fragmentId)
    .maybeSingle();
  if (error || !data || data.row_number === null) return null;
  let around = supabase
    .from("tender_fragment")
    .select("row_number, article, text, unit, quantity, price_state, price_mention")
    .eq("piece_id", data.piece_id)
    .gte("row_number", data.row_number - ROWS_AROUND)
    .lte("row_number", data.row_number + ROWS_AROUND)
    .order("row_number");
  around = data.sheet === null ? around.is("sheet", null) : around.eq("sheet", data.sheet);
  const rows = await around;
  if (rows.error) return null;
  return {
    fileName: data.tender_piece.file_name,
    kind: "tenderRows",
    sheet: data.sheet,
    row: data.row_number,
    rows: (rows.data ?? []).map((r) => ({
      row: r.row_number as number,
      article: r.article,
      designation: maskAmounts(tenderDesignation(r.text, r.quantity, r.unit)),
      unit: r.unit === null ? null : maskAmounts(r.unit),
      quantity: r.quantity === null ? null : maskAmounts(r.quantity),
      priceState: r.price_state,
      priceMention: r.price_mention,
    })),
  };
}
