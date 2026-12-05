import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../database.types";
import { DEFAULT_REFERENCE_SETTINGS, type ReferenceSettings } from "./kinds";

/** The settings in force, read as the caller (any account with its second factor). */
export async function readReferenceSettings(
  supabase: SupabaseClient<Database>,
): Promise<ReferenceSettings> {
  const { data, error } = await supabase.rpc("reference_settings");
  if (error) throw new Error(error.message);
  const row = data[0];
  return row
    ? {
        mode: row.mode,
        modelPassages: row.model_passages,
        externalPartyReads: row.external_party_reads,
      }
    : DEFAULT_REFERENCE_SETTINGS;
}
