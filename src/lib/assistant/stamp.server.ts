import type { Json } from "../database.types";
import { serviceClient } from "../service.server";

/**
 * Stamps, with the service role, the exchange the server computed, just before it records it
 * with the asker's session: the database records an exchange only with the stamp of that very
 * answer (exchange_by_server), so no account records an answer of its own under a model's name.
 */
export async function stampExchange(
  table: "assistant_exchange" | "tender_assistant_exchange",
  row: Record<string, unknown>,
) {
  const stamped = await serviceClient().rpc("stamp_exchange", {
    p_table: table,
    p_row: row as Json,
  });
  if (stamped.error) throw new Error(`stamp_exchange: ${stamped.error.code}`);
}
