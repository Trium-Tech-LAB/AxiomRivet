import { createServerFn } from "@tanstack/react-start";
import { isDeploymentAdmin } from "../model-settings/settings.server";
import { requireUser } from "../supabase.server";
import { agreementRow } from "./agreement";

/**
 * The classification screen of a deployment administrator (R131 to R134): how the kinds proposed
 * at intake fared against the kinds people confirmed, over every project of the deployment.
 * Counts only: no file name, path, label or project.
 */
export const getClassificationSettings = createServerFn({ method: "GET" }).handler(async () => {
  const { supabase } = await requireUser();
  if (!(await isDeploymentAdmin(supabase))) return { ok: false as const };
  const agreement = await supabase.rpc("intake_agreement", {});
  if (agreement.error) throw new Error(agreement.error.message);
  return { ok: true as const, agreement: (agreement.data ?? []).map(agreementRow) };
});
