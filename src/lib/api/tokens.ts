import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { verifyCode } from "../account.server";
import { isDeploymentAdmin } from "../model-settings/settings.server";
import { requireUser } from "../supabase.server";
import type { API_SCOPES } from "./scopes";
import { signerFromEnv } from "./session.server";

/**
 * R119: the API screen. Each person lists, creates and revokes their own tokens; a deployment
 * administrator also turns the API on or off and sees and revokes every token. A token's text is
 * returned once, by the creation, and never again.
 */

export type ApiTokenRow = {
  id: string;
  owner: string | null;
  name: string;
  prefix: string;
  scopes: (typeof API_SCOPES)[number][];
  projectCount: number | null;
  createdAt: string;
  expiresAt: string;
  revokedAt: string | null;
  revokedByAdmin: boolean | null;
  /** Whether it opens a session now (false once the switch or an account action ended it). */
  live: boolean;
};

type Row = {
  id: string;
  owner_name: string | null;
  name: string;
  prefix: string;
  scopes: (typeof API_SCOPES)[number][];
  project_ids: string[] | null;
  created_at: string;
  expires_at: string;
  revoked_at: string | null;
  revoked_by_admin: boolean | null;
  live: boolean;
};

const toRow = (r: Row): ApiTokenRow => ({
  id: r.id,
  owner: r.owner_name,
  name: r.name,
  prefix: r.prefix,
  scopes: r.scopes,
  projectCount: r.project_ids?.length ?? null,
  createdAt: r.created_at,
  expiresAt: r.expires_at,
  revokedAt: r.revoked_at,
  revokedByAdmin: r.revoked_by_admin,
  live: r.live,
});

export const getApiSettings = createServerFn({ method: "GET" }).handler(async () => {
  const { supabase } = await requireUser();
  const [admin, enabled, own, projects, factors] = await Promise.all([
    isDeploymentAdmin(supabase),
    supabase.rpc("api_enabled"),
    supabase.rpc("api_tokens", { p_all: false }),
    supabase.from("project").select("id, name").order("name").range(0, 999),
    supabase.auth.mfa.listFactors(),
  ]);
  for (const r of [enabled, own, projects]) if (r.error) throw new Error(r.error.message);
  let all: ApiTokenRow[] | null = null;
  if (admin) {
    const every = await supabase.rpc("api_tokens", { p_all: true });
    if (every.error) throw new Error(every.error.message);
    all = (every.data as Row[]).map(toRow);
  }
  return {
    admin,
    enabled: enabled.data === true,
    // Whether this server has its signer: without one, a call answers 503 even when turned on.
    signer: signerFromEnv() !== null,
    // Whether the account can confirm with a code before creating a token.
    hasFactor: (factors.data?.totp.length ?? 0) > 0,
    tokens: (own.data as Row[]).map(toRow),
    all,
    projects: projects.data ?? [],
  };
});

const ERRORS: Record<string, "off" | "signInAgain" | "project" | "tooMany" | "alreadyRevoked"> = {
  AR245: "off",
  AR246: "signInAgain",
  AR247: "project",
  AR248: "tooMany",
  AR249: "alreadyRevoked",
};
type ApiError =
  | "off"
  | "signInAgain"
  | "project"
  | "tooMany"
  | "alreadyRevoked"
  | "forbidden"
  | "invalidCode";

const failure = (code: string | undefined): { ok: false; error: ApiError } => ({
  ok: false,
  error: (code && ERRORS[code]) || "forbidden",
});

/**
 * Creates a token. With a code, the second factor is passed again first, so the creation counts as
 * a recent sign-in (the database checks it within 15 minutes).
 */
export const createApiToken = createServerFn({ method: "POST" })
  .validator(
    z.object({
      name: z.string().trim().min(1).max(80),
      analyse: z.boolean(),
      projectIds: z.array(z.uuid()).min(1).max(50).nullable(),
      days: z.number().int().min(1).max(90),
      code: z
        .string()
        .regex(/^\d{6}$/)
        .optional(),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    if (data.code) {
      const factors = await supabase.auth.mfa.listFactors();
      const factor = factors.data?.totp[0];
      if (!factor || (await verifyCode(supabase, factor.id, data.code)) !== null)
        return { ok: false as const, error: "invalidCode" as ApiError };
    }
    const { data: made, error } = await supabase.rpc("create_api_token", {
      p_name: data.name,
      p_scopes: data.analyse ? ["read", "analyse"] : ["read"],
      p_project_ids: data.projectIds as string[],
      p_days: data.days,
    });
    if (error) return failure(error.code);
    const row = made?.[0];
    if (!row) return failure(undefined);
    return { ok: true as const, token: row.token, prefix: row.prefix, expiresAt: row.expires_at };
  });

export const revokeApiToken = createServerFn({ method: "POST" })
  .validator(z.object({ tokenId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("revoke_api_token", { p_token_id: data.tokenId });
    return error ? failure(error.code) : { ok: true as const };
  });

export const setApiEnabled = createServerFn({ method: "POST" })
  .validator(z.object({ enabled: z.boolean(), operatorName: z.string().trim().min(1).max(200) }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("set_api_enabled", {
      p_enabled: data.enabled,
      p_operator_name: data.operatorName,
    });
    return error ? failure(error.code) : { ok: true as const };
  });
