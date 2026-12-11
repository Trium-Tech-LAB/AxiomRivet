import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { isDeploymentAdmin } from "../model-settings/settings.server";
import { requireUser } from "../supabase.server";
import { BUILT_ARMS, SEARCH_ARMS } from "./arms";
import { searchArmsInForce } from "./arms.server";

const name = z.string().trim().min(1).max(200);

/**
 * The search settings (R115): the arms switched on, their latest change, and the glossary with
 * the terms retired. A deployment administrator's screen.
 */
export const getSearchSettings = createServerFn({ method: "GET" }).handler(async () => {
  const { supabase } = await requireUser();
  if (!(await isDeploymentAdmin(supabase))) return { ok: false as const };
  const [arms, changes, terms, retired] = await Promise.all([
    searchArmsInForce(supabase),
    supabase
      .from("search_arm_setting")
      .select("arm, enabled, operator_name, created_at")
      .order("seq", { ascending: false })
      .limit(50),
    supabase
      .from("search_glossary_term")
      .select("id, language, term, equivalent, created_by, created_at")
      .order("language")
      .order("term")
      .limit(2000),
    supabase.from("search_glossary_retirement").select("term_id").limit(2000),
  ]);
  for (const r of [changes, terms, retired]) if (r.error) throw new Error(r.error.message);
  const gone = new Set((retired.data ?? []).map((r) => r.term_id));
  const latest = new Map<string, { operator_name: string; created_at: string }>();
  for (const c of changes.data ?? []) if (!latest.has(c.arm)) latest.set(c.arm, c);
  return {
    ok: true as const,
    arms: BUILT_ARMS.map((arm) => ({
      arm,
      enabled: arms.includes(arm),
      latest: latest.get(arm) ?? null,
    })),
    terms: (terms.data ?? []).map((t) => ({
      id: t.id,
      language: t.language,
      term: t.term,
      equivalent: t.equivalent,
      seeded: t.created_by === null,
      retired: gone.has(t.id),
    })),
  };
});

export const setSearchArm = createServerFn({ method: "POST" })
  .validator(z.object({ arm: z.enum(SEARCH_ARMS), enabled: z.boolean(), operatorName: name }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("set_search_arm", {
      p_arm: data.arm,
      p_enabled: data.enabled,
      p_operator_name: data.operatorName,
    });
    if (error?.code === "42501") return { ok: false as const, error: "forbidden" as const };
    if (error) throw new Error(error.message);
    return { ok: true as const };
  });

export const addGlossaryTerm = createServerFn({ method: "POST" })
  .validator(
    z.object({
      language: z.enum(["french", "english"]),
      term: z.string().trim().min(1).max(100),
      equivalent: z.string().trim().min(1).max(200),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("add_search_glossary_term", {
      p_language: data.language,
      p_term: data.term,
      p_equivalent: data.equivalent,
    });
    if (error?.code === "42501") return { ok: false as const, error: "forbidden" as const };
    if (error?.code === "AR240") return { ok: false as const, error: "duplicate" as const };
    if (error?.code === "AR241" || error?.code === "23514")
      return { ok: false as const, error: "noWord" as const };
    if (error) throw new Error(error.message);
    return { ok: true as const };
  });

export const retireGlossaryTerm = createServerFn({ method: "POST" })
  .validator(z.object({ termId: z.string().uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("retire_search_glossary_term", { p_term_id: data.termId });
    if (error?.code === "42501") return { ok: false as const, error: "forbidden" as const };
    if (error) throw new Error(error.message);
    return { ok: true as const };
  });
