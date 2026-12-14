import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { verifyCode } from "../account.server";
import type { Database } from "../database.types";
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

/** R123: one call of the log, counts and times only (its project as an id, see the screen). */
export type ApiCallRow = {
  seq: number;
  startedAt: string;
  owner: string | null;
  tokenName: string;
  tokenPrefix: string;
  operation: string;
  scope: (typeof API_SCOPES)[number];
  projectId: string | null;
  refused: "rate" | "daily" | null;
  status: number | null;
  items: number | null;
  modelCalls: number | null;
  responseBytes: number | null;
  durationMs: number | null;
};

/** How many calls the screen shows: the latest ones. */
const CALLS_SHOWN = 100;

type CallRow = Database["public"]["Functions"]["api_calls"]["Returns"][number];

const toCall = (r: CallRow): ApiCallRow => ({
  seq: r.seq,
  startedAt: r.started_at,
  owner: r.owner_name,
  tokenName: r.token_name,
  tokenPrefix: r.token_prefix,
  operation: r.operation,
  scope: r.scope,
  projectId: r.project_id,
  refused: r.refused === "rate" || r.refused === "daily" ? r.refused : null,
  status: r.status,
  items: r.items,
  modelCalls: r.model_calls,
  responseBytes: r.response_bytes,
  durationMs: r.duration_ms,
});

export const getApiSettings = createServerFn({ method: "GET" }).handler(async () => {
  const { supabase } = await requireUser();
  const [admin, enabled, own, projects, factors, limits, calls] = await Promise.all([
    isDeploymentAdmin(supabase),
    supabase.rpc("api_enabled"),
    supabase.rpc("api_tokens", { p_all: false }),
    supabase.from("project").select("id, name").order("name").range(0, 999),
    supabase.auth.mfa.listFactors(),
    supabase.rpc("api_limits"),
    supabase.rpc("api_calls", { p_all: false, p_limit: CALLS_SHOWN }),
  ]);
  // R127: uploads through the API, a switch of their own; R129: their limits.
  const [uploads, tenderUploads, batchLimits, personLimits, members] = await Promise.all([
    supabase.rpc("upload_api_enabled"),
    // R137: tender uploads, a third switch.
    supabase.rpc("tender_upload_api_enabled"),
    supabase.rpc("upload_limits"),
    supabase.rpc("upload_person_limits"),
    // Whether the members, and not only the administrators, may hold tokens.
    supabase.rpc("api_members_allowed"),
  ]);
  for (const r of [
    enabled,
    own,
    projects,
    limits,
    uploads,
    tenderUploads,
    batchLimits,
    personLimits,
    members,
  ])
    if (r.error) throw new Error(r.error.message);
  // The log grows without end: should its list fail, the tokens and the switch still show.
  let callsFailed = calls.error !== null;
  let all: ApiTokenRow[] | null = null;
  let allCalls: ApiCallRow[] | null = null;
  if (admin) {
    const [every, everyCall] = await Promise.all([
      supabase.rpc("api_tokens", { p_all: true }),
      supabase.rpc("api_calls", { p_all: true, p_limit: CALLS_SHOWN }),
    ]);
    if (every.error) throw new Error(every.error.message);
    all = (every.data as Row[]).map(toRow);
    if (everyCall.error) callsFailed = true;
    else allCalls = everyCall.data.map(toCall);
  }
  // OUT parameters, not a set: PostgREST answers one object.
  const limit = limits.data as { calls_per_minute: number; analyses_per_day: number } | null;
  const batch = batchLimits.data as { max_files: number; max_bytes: number } | null;
  const person = personLimits.data as {
    files_per_day: number;
    bytes_per_day: number;
    parts_in_flight: number;
  } | null;
  return {
    admin,
    enabled: enabled.data === true,
    uploads: uploads.data === true,
    tenderUploads: tenderUploads.data === true,
    membersAllowed: members.data === true,
    // Whether this server has its signer: without one, a call answers 503 even when turned on.
    signer: signerFromEnv() !== null,
    // Whether the account can confirm with a code before creating a token.
    hasFactor: (factors.data?.totp.length ?? 0) > 0,
    tokens: (own.data as Row[]).map(toRow),
    all,
    projects: projects.data ?? [],
    limits: {
      callsPerMinute: limit?.calls_per_minute ?? 0,
      analysesPerDay: limit?.analyses_per_day ?? 0,
    },
    uploadLimits: {
      filesPerBatch: batch?.max_files ?? 0,
      bytesPerBatch: Number(batch?.max_bytes ?? 0),
      filesPerDay: person?.files_per_day ?? 0,
      bytesPerDay: Number(person?.bytes_per_day ?? 0),
      partsInFlight: person?.parts_in_flight ?? 0,
    },
    calls: (calls.data ?? []).map(toCall),
    allCalls,
    callsFailed,
  };
});

const ERRORS: Record<
  string,
  | "off"
  | "signInAgain"
  | "project"
  | "tooMany"
  | "alreadyRevoked"
  | "limits"
  | "uploadsOff"
  | "tenderUploadsOff"
  | "adminsOnly"
> = {
  // A limit out of its range (the table's checks).
  "23514": "limits",
  AR245: "off",
  AR246: "signInAgain",
  AR247: "project",
  AR248: "tooMany",
  AR249: "alreadyRevoked",
  AR254: "uploadsOff",
  AR258: "adminsOnly",
  AR259: "tenderUploadsOff",
};
type ApiError =
  | "off"
  | "signInAgain"
  | "project"
  | "tooMany"
  | "alreadyRevoked"
  | "limits"
  | "uploadsOff"
  | "tenderUploadsOff"
  | "adminsOnly"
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
      // R127: an upload token names its projects and lives 30 days at most (the database checks).
      upload: z.boolean().default(false),
      // R137: the tender file's uploads, never implied by `upload`; listed projects, 30 days.
      tenderUpload: z.boolean().default(false),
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
      p_scopes: [
        "read",
        ...(data.analyse ? (["analyse"] as const) : []),
        ...(data.upload ? (["upload"] as const) : []),
        ...(data.tenderUpload ? (["tender_upload"] as const) : []),
      ],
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

/** R127: a deployment administrator turns uploads through the API on or off, under a name. */
export const setUploadApiEnabled = createServerFn({ method: "POST" })
  .validator(z.object({ enabled: z.boolean(), operatorName: z.string().trim().min(1).max(200) }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("set_upload_api_enabled", {
      p_enabled: data.enabled,
      p_operator_name: data.operatorName,
    });
    return error ? failure(error.code) : { ok: true as const };
  });

/** R137: a deployment administrator turns tender uploads through the API on or off, under a name. */
export const setTenderUploadApiEnabled = createServerFn({ method: "POST" })
  .validator(z.object({ enabled: z.boolean(), operatorName: z.string().trim().min(1).max(200) }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("set_tender_upload_api_enabled", {
      p_enabled: data.enabled,
      p_operator_name: data.operatorName,
    });
    return error ? failure(error.code) : { ok: true as const };
  });

/** A deployment administrator opens the API to the members or keeps it to administrators. */
export const setApiMembersAllowed = createServerFn({ method: "POST" })
  .validator(z.object({ allowed: z.boolean(), operatorName: z.string().trim().min(1).max(200) }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("set_api_members_allowed", {
      p_allowed: data.allowed,
      p_operator_name: data.operatorName,
    });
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

/** R123: a deployment administrator sets the API's limits, under a name. */
export const setApiLimits = createServerFn({ method: "POST" })
  .validator(
    z.object({
      callsPerMinute: z.number().int().min(1).max(10_000),
      analysesPerDay: z.number().int().min(0).max(100_000),
      operatorName: z.string().trim().min(1).max(200),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("set_api_limits", {
      p_calls_per_minute: data.callsPerMinute,
      p_analyses_per_day: data.analysesPerDay,
      p_operator_name: data.operatorName,
    });
    return error ? failure(error.code) : { ok: true as const };
  });

const GIB = 1024 ** 3;

/**
 * R129: a deployment administrator sets the upload limits, under a name: a batch's files and
 * bytes (R126), and a person's files and bytes a day and a token's parts at once. Two rows, each
 * in the audit trail; should the second be refused, the first stays in force and the screen says so.
 */
export const setUploadLimits = createServerFn({ method: "POST" })
  .validator(
    z.object({
      filesPerBatch: z.number().int().min(1).max(100_000),
      bytesPerBatch: z
        .number()
        .int()
        .min(1)
        .max(1024 * GIB),
      filesPerDay: z.number().int().min(0).max(1_000_000),
      bytesPerDay: z
        .number()
        .int()
        .min(0)
        .max(10 * 1024 * GIB),
      partsInFlight: z.number().int().min(1).max(64),
      operatorName: z.string().trim().min(1).max(200),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const batch = await supabase.rpc("set_upload_limits", {
      p_max_files: data.filesPerBatch,
      p_max_bytes: data.bytesPerBatch,
      p_operator_name: data.operatorName,
    });
    if (batch.error) return failure(batch.error.code);
    const person = await supabase.rpc("set_upload_person_limits", {
      p_files_per_day: data.filesPerDay,
      p_bytes_per_day: data.bytesPerDay,
      p_parts_in_flight: data.partsInFlight,
      p_operator_name: data.operatorName,
    });
    return person.error ? failure(person.error.code) : { ok: true as const };
  });
