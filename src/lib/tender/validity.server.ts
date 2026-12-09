// R91: the day a quote's prices hold until, for the deadlines (R46). Read through the caller's
// own session: the database gives a row only to an account that reads the tender file, so the
// deadlines of any other account hold nothing of a quote, not even that there is one.
import { all, type Client } from "./reading.server";
import { QUOTE_VALIDITY_WINDOW_DAYS } from "./validity";

export type QuoteValidity = {
  pieceId: string;
  fileName: string;
  supplierReference: string | null;
  validUntil: string;
};

const daysAfter = (day: string, days: number) => {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};

/**
 * The quotes of a project whose validity ends within the window or has ended, by date. A quote
 * stays listed until a person records it again with a later day or with none.
 */
export async function readQuoteValidity(
  supabase: Client,
  projectId: string,
  today: string,
): Promise<QuoteValidity[]> {
  const until = daysAfter(today, QUOTE_VALIDITY_WINDOW_DAYS);
  // The window applied by the database and every page read: a project may hold more quotes
  // than one response gives.
  const data = await all((from, to) =>
    supabase
      .rpc("tender_quote_validity", { p_project_id: projectId })
      .lte("valid_until", until)
      .order("valid_until")
      .order("piece_id")
      .range(from, to),
  );
  return data.map((q) => ({
    pieceId: q.piece_id,
    fileName: q.file_name,
    supplierReference: q.supplier_reference,
    validUntil: q.valid_until,
  }));
}
