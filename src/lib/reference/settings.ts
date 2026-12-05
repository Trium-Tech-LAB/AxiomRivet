import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { isDeploymentAdmin } from "../model-settings/settings.server";
import { requireUser } from "../supabase.server";
import { readReferenceSettings } from "./settings.server";

const name = z.string().trim().min(1).max(200);

/** The settings in force, the latest rows and the latest declaration: a deployment administrator's. */
export const getReferenceSettings = createServerFn({ method: "GET" }).handler(async () => {
  const { supabase } = await requireUser();
  if (!(await isDeploymentAdmin(supabase))) return { ok: false as const };
  const [settings, latest, declaration] = await Promise.all([
    readReferenceSettings(supabase),
    supabase
      .from("reference_setting")
      .select("mode, model_passages, external_party_reads, operator_name, created_at")
      .order("seq", { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase
      .from("licence_declaration")
      .select(
        "holder, licence_reference, scope, covers_shared_storage, covers_model_provider, covers_external_party, declared_by_name, created_at",
      )
      .order("seq", { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);
  if (latest.error) throw new Error(latest.error.message);
  if (declaration.error) throw new Error(declaration.error.message);
  return { ok: true as const, settings, latest: latest.data, declaration: declaration.data };
});

export const recordLicenceDeclaration = createServerFn({ method: "POST" })
  .validator(
    z.object({
      holder: name,
      licenceReference: name,
      scope: z.string().trim().min(1).max(2000),
      coversSharedStorage: z.boolean(),
      coversModelProvider: z.boolean(),
      coversExternalParty: z.boolean(),
      declaredByName: name,
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("record_licence_declaration", {
      p_holder: data.holder,
      p_licence_reference: data.licenceReference,
      p_scope: data.scope,
      p_covers_shared_storage: data.coversSharedStorage,
      p_covers_model_provider: data.coversModelProvider,
      p_covers_external_party: data.coversExternalParty,
      p_declared_by_name: data.declaredByName,
    });
    if (error?.code === "42501") return { ok: false as const, error: "forbidden" as const };
    if (error) throw new Error(error.message);
    return { ok: true as const };
  });

export const saveReferenceSettings = createServerFn({ method: "POST" })
  .validator(
    z.object({
      mode: z.enum(["reference_only", "licensed_text"]),
      modelPassages: z.boolean(),
      externalPartyReads: z.boolean(),
      operatorName: name,
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("set_reference_settings", {
      p_mode: data.mode,
      p_model_passages: data.modelPassages,
      p_external_party_reads: data.externalPartyReads,
      p_operator_name: data.operatorName,
    });
    if (error?.code === "42501") return { ok: false as const, error: "forbidden" as const };
    // An option the latest declaration does not cover.
    if (error?.code === "AR060") return { ok: false as const, error: "notDeclared" as const };
    if (error) throw new Error(error.message);
    return { ok: true as const };
  });
