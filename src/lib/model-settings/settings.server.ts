// Model provider settings (R1a). The database decides who may read and change them; this module
// encrypts the key before it leaves for the database and decrypts it only to make a call.

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../database.types";
import {
  CallCapError,
  callCapUsage,
  effortsFromEnv,
  getAssessmentModel,
  loadLocalEnv,
  MeteredModel,
  type ModelClient,
  NoProviderError,
  nextCallMonth,
  OpenAiCompatibleModel,
  SimulatedModel,
} from "../llm";
import { serviceClient } from "../service.server";
import {
  apiKeyFingerprint,
  decryptApiKey,
  encryptApiKey,
  keyOrigin,
  settingsKey,
} from "./crypto.server";
import { MODEL_TASKS, type ModelTask, OVERRIDE_TASKS, plainBaseUrl } from "./tasks";

type Db = SupabaseClient<Database>;

/** What the browser receives: never the key, nor its fingerprint, only whether one is set. */
export type ModelSettingsView = {
  saved: boolean;
  baseUrl: string | null;
  defaultModel: string | null;
  taskModels: Partial<Record<ModelTask, string>>;
  monthlyCallCap: number | null;
  keySet: boolean;
  savedAt: string | null;
  calls: Record<ModelTask, number>;
  /** First day of the next UTC month (YYYY-MM-DD): the calls are counted from zero again. */
  callsResetOn: string;
  /** LLM_SETTINGS_KEY is set: a key can be saved. */
  canStoreKey: boolean;
};

export type SettingsError = "forbidden" | "invalid" | "noSettingsKey" | "reenterKey";

const failure = (error: SettingsError) => ({ ok: false as const, error });
const PERMISSION_DENIED = "42501";
/** A kept key may not follow the base URL to another origin (save_model_settings). */
const KEY_ORIGIN_CHANGED = "AR011";

export async function isDeploymentAdmin(db: Db): Promise<boolean> {
  const { data, error } = await db.rpc("is_deployment_admin");
  if (error) throw new Error(error.message);
  return data === true;
}

export async function readModelSettings(
  db: Db,
  env: NodeJS.ProcessEnv = process.env,
): Promise<{ ok: true; settings: ModelSettingsView } | { ok: false; error: SettingsError }> {
  const { data, error } = await db.rpc("model_settings_status");
  if (error?.code === PERMISSION_DENIED) return failure("forbidden");
  if (error) throw new Error(error.message);
  const row = data as {
    saved: boolean;
    base_url: string | null;
    default_model: string | null;
    task_models: Partial<Record<ModelTask, string>>;
    monthly_call_cap: number | null;
    key_set: boolean;
    saved_at: string | null;
    calls: Partial<Record<ModelTask, number>>;
  };
  loadLocalEnv();
  return {
    ok: true,
    settings: {
      saved: row.saved,
      baseUrl: row.base_url,
      defaultModel: row.default_model,
      taskModels: row.task_models,
      monthlyCallCap: row.monthly_call_cap,
      keySet: row.key_set,
      savedAt: row.saved_at,
      calls: Object.fromEntries(MODEL_TASKS.map((t) => [t, row.calls[t] ?? 0])) as Record<
        ModelTask,
        number
      >,
      callsResetOn: nextCallMonth(),
      canStoreKey: settingsKey(env) !== null,
    },
  };
}

export type SettingsInput = {
  /** Null: back to the environment variables. */
  provider: {
    baseUrl: string;
    defaultModel: string;
    taskModels: Partial<Record<Exclude<ModelTask, "default">, string>>;
  } | null;
  monthlyCallCap: number | null;
  key: { action: "keep" } | { action: "remove" } | { action: "replace"; value: string };
};

export async function saveModelSettings(
  db: Db,
  input: SettingsInput,
  env: NodeJS.ProcessEnv = process.env,
): Promise<{ ok: true } | { ok: false; error: SettingsError }> {
  loadLocalEnv();
  if (input.provider && !plainBaseUrl(input.provider.baseUrl)) return failure("invalid");
  let ciphertext: string | undefined;
  let fingerprint: string | undefined;
  if (input.key.action === "replace") {
    const key = settingsKey(env);
    if (!key) return failure("noSettingsKey");
    // Without a provider the database discards the key: no origin to bind it to.
    ciphertext = encryptApiKey(
      input.key.value,
      key,
      input.provider ? keyOrigin(input.provider.baseUrl) : "",
    );
    fingerprint = apiKeyFingerprint(input.key.value, key);
  }
  const taskModels = Object.fromEntries(
    OVERRIDE_TASKS.flatMap((task) => {
      const model = input.provider?.taskModels[task]?.trim();
      return model ? [[task, model]] : [];
    }),
  );
  const { error } = await db.rpc("save_model_settings", {
    // An explicit null selects the "environment" row; the database refuses a half-set provider.
    p_base_url: (input.provider?.baseUrl.trim() ?? null) as string,
    p_default_model: (input.provider?.defaultModel.trim() ?? null) as string,
    p_task_models: taskModels,
    p_monthly_call_cap: (input.monthlyCallCap ?? null) as number,
    p_key_action: input.key.action,
    ...(ciphertext &&
      fingerprint && { p_key_ciphertext: ciphertext, p_key_fingerprint: fingerprint }),
  });
  if (error?.code === PERMISSION_DENIED) return failure("forbidden");
  if (error?.code === KEY_ORIGIN_CHANGED) return failure("reenterKey");
  // The message of a refused row may quote a parameter: it is never passed on.
  if (error) return failure("invalid");
  return { ok: true };
}

type SavedProvider = {
  baseUrl: string;
  models: Record<ModelTask, string>;
  apiKey: string;
};

/** The saved provider with its key in clear, or null when the environment applies. */
async function savedProvider(service: Db, env: NodeJS.ProcessEnv): Promise<SavedProvider | null> {
  const { data, error } = await service.rpc("current_model_provider");
  if (error) throw new Error(error.message);
  const row = data?.[0];
  if (!row?.base_url || !row.default_model) return null;
  let apiKey = "";
  if (row.key_ciphertext) {
    const key = settingsKey(env);
    if (!key)
      throw new NoProviderError(
        "No LLM provider: the saved API key cannot be read without LLM_SETTINGS_KEY",
      );
    try {
      apiKey = decryptApiKey(row.key_ciphertext, key, keyOrigin(row.base_url));
    } catch {
      throw new NoProviderError(
        "No LLM provider: the saved API key does not decrypt with this LLM_SETTINGS_KEY",
      );
    }
  }
  const overrides = row.task_models as Partial<Record<ModelTask, string>>;
  return {
    baseUrl: row.base_url,
    models: Object.fromEntries(
      MODEL_TASKS.map((task) => [task, overrides[task] ?? row.default_model]),
    ) as Record<ModelTask, string>,
    apiKey,
  };
}

/**
 * The model for one task, read at each call: LLM_PROVIDER=simulated first (tests, demonstrations),
 * then the saved provider, then the environment variables. Every call of a provider is counted
 * and refused once the month's cap is reached.
 */
export async function resolveModel(
  task: ModelTask,
  db?: Db,
  env: NodeJS.ProcessEnv = process.env,
): Promise<ModelClient> {
  loadLocalEnv();
  if (env.LLM_PROVIDER === "simulated") return new SimulatedModel();
  const service = db ?? serviceClient();
  const saved = await savedProvider(service, env);
  const model = saved
    ? new OpenAiCompatibleModel(
        saved.models[task],
        saved.baseUrl,
        saved.apiKey,
        undefined,
        undefined,
        effortsFromEnv(env),
      )
    : getAssessmentModel();
  return new MeteredModel(model, async () => {
    const { error } = await service.rpc("record_model_call", {
      p_task: task,
      p_model: model.model,
    });
    if (error?.code === "AR010")
      throw new CallCapError("the monthly call cap is reached", callCapUsage(error.details));
    if (error) throw new Error(error.message);
  });
}

export type ConnectionResult =
  | { ok: true; model: string; latencyMs: number }
  | { ok: false; model: string | null; error: "noProvider" | "callCap" | "failed" };

/** One minimal call: success or failure, the model id and the latency, never the answer. */
export async function testConnection(task: ModelTask, service?: Db): Promise<ConnectionResult> {
  let model: ModelClient;
  try {
    model = await resolveModel(task, service);
  } catch (error) {
    if (error instanceof NoProviderError) return { ok: false, model: null, error: "noProvider" };
    throw error;
  }
  const started = performance.now();
  try {
    await model.ping();
  } catch (error) {
    // The provider's message is not passed on: it might quote the request.
    return {
      ok: false,
      model: model.model,
      error: error instanceof CallCapError ? "callCap" : "failed",
    };
  }
  return { ok: true, model: model.model, latencyMs: Math.round(performance.now() - started) };
}
