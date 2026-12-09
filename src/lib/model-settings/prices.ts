import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireUser } from "../supabase.server";
import { all } from "../tags/tags.server";

const price = z
  .string()
  .trim()
  .regex(/^[0-9]{1,6}([.,][0-9]{1,6})?$/);

/**
 * The list price recorded for each model, the latest row of each: what a review quote multiplies
 * its estimated tokens by (R79). A new price is a new row; the earlier ones stay.
 */
export const getModelPrices = createServerFn({ method: "GET" }).handler(async () => {
  const { supabase } = await requireUser();
  const rows = await all((from, to) =>
    supabase
      .from("model_price")
      .select("model, input_price_per_million, output_price_per_million, currency, recorded_at")
      .order("seq", { ascending: false })
      .range(from, to),
  );
  const latest = new Map<string, (typeof rows)[number]>();
  for (const r of rows) if (!latest.has(r.model)) latest.set(r.model, r);
  return [...latest.values()]
    .sort((a, b) => a.model.localeCompare(b.model))
    .map((r) => ({
      model: r.model,
      input: r.input_price_per_million,
      output: r.output_price_per_million,
      currency: r.currency,
      recordedAt: r.recorded_at,
    }));
});

/** A deployment administrator records the provider's list price of a model, per million tokens. */
export const recordModelPrice = createServerFn({ method: "POST" })
  .validator(
    z.object({
      model: z.string().trim().min(1).max(200),
      input: price,
      output: price,
      currency: z
        .string()
        .trim()
        .regex(/^[A-Za-z]{3}$/),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("record_model_price", {
      p_model: data.model,
      p_input_price_per_million: data.input.replace(",", "."),
      p_output_price_per_million: data.output.replace(",", "."),
      p_currency: data.currency.toUpperCase(),
    });
    return !error
      ? { ok: true as const }
      : {
          ok: false as const,
          error: error.code === "42501" ? ("forbidden" as const) : ("invalid" as const),
        };
  });
