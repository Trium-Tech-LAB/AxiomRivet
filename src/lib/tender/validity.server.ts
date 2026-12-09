// R91: the day a quote's prices hold until, for the deadlines (R46). Read through the caller's
// own session: the database gives a row only to an account that reads the tender file, so the
// deadlines of any other account hold nothing of a quote, not even that there is one.
import type { Client } from "./reading.server";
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
  const { data, error } = await supabase.rpc("tender_quote_validity", { p_project_id: projectId });
  if (error) throw new Error(`tender file: ${error.code ?? "read"}`);
  const until = daysAfter(today, QUOTE_VALIDITY_WINDOW_DAYS);
  return (data ?? [])
    .filter((q) => q.valid_until <= until)
    .sort(
      (a, b) => a.valid_until.localeCompare(b.valid_until) || a.piece_id.localeCompare(b.piece_id),
    )
    .map((q) => ({
      pieceId: q.piece_id,
      fileName: q.file_name,
      supplierReference: q.supplier_reference,
      validUntil: q.valid_until,
    }));
}
