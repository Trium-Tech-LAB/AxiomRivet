import { randomBytes } from "node:crypto";
import { type ApiDeps, findEndpoint, handleApi } from "@/lib/api/router.server";
import type { Signer } from "@/lib/api/session.server";
import { type ApiSession, resolveToken, signerHandler } from "@/lib/api/signer";
import { type ModelClient, SimulatedModel } from "@/lib/llm";
import type { ModelTask } from "@/lib/model-settings/tasks";
import { supabasePublishableKey, supabaseUrl } from "@/lib/supabase-config";
import { anonClient, type Db, newUser, ownerSql } from "./helpers";

// R120: the API as a test reaches it, for the files that read through its endpoints. The API's
// switch is one row for the whole database: a file using this runs by itself (vitest.config.ts,
// SETTING).

const SECRET = ownerSql("select current_setting('app.settings.jwt_secret')");
const KEY = randomBytes(32).toString("hex");

/** The signer as the application reaches it, run in this process with the local stack's secret. */
const handler = signerHandler({
  secret: SECRET,
  key: KEY,
  resolve: (token) => resolveToken(supabaseUrl, supabasePublishableKey, token),
});
export const signer: Signer = async (token) => {
  const response = await handler(
    new Request("http://signer/session", {
      method: "POST",
      headers: { "x-axr-signer-key": KEY, "content-type": "application/json" },
      body: JSON.stringify({ token }),
    }),
  );
  if (response.status === 401) return null;
  if (!response.ok) throw new Error(`signer ${response.status}`);
  return (await response.json()) as ApiSession;
};

const enabled = async () => {
  const { data, error } = await anonClient().rpc("api_enabled");
  if (error) throw error;
  return data === true;
};
export const deps: ApiDeps = { enabled, signer };

/**
 * R122: every answer 200 of a test is read through its endpoint's response schema, so the OpenAPI
 * document and the typed client state what the endpoints really answer.
 */
export async function checked(path: string, method: string, response: Response): Promise<Response> {
  if (response.status !== 200) return response;
  const url = new URL(`http://app/api/v1${path}`);
  if (url.pathname === "/api/v1/openapi.json") return response;
  const found = findEndpoint(method, url.pathname.replace(/^\/api\/v1/, ""));
  if (!found) throw new Error(`no endpoint for ${method} ${path}`);
  const parsed = found.endpoint.response.safeParse(await response.clone().json());
  if (!parsed.success)
    throw new Error(
      `${found.endpoint.operationId} answered outside its schema: ${JSON.stringify(parsed.error.issues.slice(0, 5))}`,
    );
  return response;
}

/** One call to the API, as a program holding the token makes it. */
export const call = async (path: string, token: string | null, method = "GET") =>
  checked(
    path,
    method,
    await handleApi(
      new Request(`http://app/api/v1${path}`, {
        method,
        headers: token ? { authorization: `Bearer ${token}` } : {},
      }),
      deps,
    ),
  );

/** A POST with a JSON body, the deployment's model replaced by `model` (R121). */
export const post = (
  path: string,
  token: string,
  body: unknown,
  model: (task: ModelTask) => Promise<ModelClient> = async () => new SimulatedModel(),
) =>
  handleApi(
    new Request(`http://app/api/v1${path}`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
    { ...deps, model },
  ).then((response) => checked(path, "POST", response));

/** The body of a call that must answer 200. */
export async function read<T>(path: string, token: string): Promise<T> {
  const response = await call(path, token);
  if (response.status !== 200)
    throw new Error(`${path}: ${response.status} ${await response.text()}`);
  return (await response.json()) as T;
}

export async function createToken(
  who: Db,
  options: {
    scopes?: ("read" | "analyse" | "upload" | "tender_upload")[];
    projects?: string[] | null;
    days?: number;
  } = {},
) {
  const { data, error } = await who.rpc("create_api_token", {
    p_name: "Test token",
    p_scopes: options.scopes ?? ["read"],
    p_project_ids: (options.projects ?? null) as string[],
    p_days: options.days ?? 30,
  });
  if (error) throw error;
  const row = data[0];
  if (!row) throw new Error("no token");
  return row.token;
}

/** Turns the API on for a file, under a deployment administrator made for it; returns the way off. */
export async function apiOn(): Promise<() => Promise<void>> {
  const admin = await newUser();
  ownerSql(`insert into public.deployment_admin_grant (user_id, action, display_name,
    granted_by_name) values ('${admin.userId}', 'grant', 'API Admin', 'API test')`);
  const set = async (on: boolean) => {
    const { error } = await admin.db.rpc("set_api_enabled", {
      p_enabled: on,
      p_operator_name: "API test",
    });
    if (error) throw error;
  };
  // The API is reserved to administrators by default; these tests hold members' tokens.
  const members = async (allowed: boolean) => {
    const { error } = await admin.db.rpc("set_api_members_allowed", {
      p_allowed: allowed,
      p_operator_name: "API test",
    });
    if (error) throw error;
  };
  await set(true);
  await members(true);
  return async () => {
    await members(false);
    await set(false);
    ownerSql(`insert into public.deployment_admin_grant (user_id, action, display_name,
      granted_by_name) values ('${admin.userId}', 'revoke', 'API Admin', 'API test')`);
  };
}
