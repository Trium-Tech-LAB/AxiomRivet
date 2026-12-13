import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import type { Endpoint } from "@/lib/api/endpoint";
import { type CallLog, databaseLog } from "@/lib/api/log.server";
import { handleApi } from "@/lib/api/router.server";
import type { Database } from "@/lib/database.types";
import { type ModelClient, SimulatedModel } from "@/lib/llm";
import { supabasePublishableKey, supabaseUrl } from "@/lib/supabase-config";
import { type AccessProject, accessProject, TERM } from "./access-setup";
import { apiOn, call, createToken, deps, signer } from "./api-setup";
import { type Db, newUser, ownerSql, serviceClient } from "./helpers";

// R123: the API's call log and its limits. Each call is a row of counts and times, never its
// content; a token's calls per minute and a person's analyses per day are counted in the
// database, under the token's own session. The limits are one row for the whole database: this
// file runs by itself (vitest.config.ts, SETTING).

const CANARY = "zqxcanaryquartz";

let t: AccessProject;
let admin: Awaited<ReturnType<typeof newUser>>;
let off: () => Promise<void>;

const must = <T>(r: { data: T; error: { message: string } | null }) => {
  if (r.error) throw new Error(r.error.message);
  return r.data as NonNullable<T>;
};

const setLimits = async (perMinute: number, perDay: number) =>
  must(
    await admin.db.rpc("set_api_limits", {
      p_calls_per_minute: perMinute,
      p_analyses_per_day: perDay,
      p_operator_name: "Limits test",
    }),
  );

const setArm = async (enabled: boolean) =>
  must(
    await admin.db.rpc("set_search_arm", {
      p_arm: "reformulation",
      p_enabled: enabled,
      p_operator_name: "Limits test",
    }),
  );

/** A client with a session's token and no guard: what the database alone allows. */
const raw = (jwt: string): Db =>
  createClient<Database>(supabaseUrl, supabasePublishableKey, { accessToken: async () => jwt });

/** The rows of a token's calls, oldest first. */
const rows = (token: string) =>
  ownerSql(`select coalesce(c.refused, '-') || ':' || coalesce(e.status::text, '-') || ':'
      || coalesce(e.model_calls::text, '-')
    from public.api_call c
    join public.api_token k on k.id = c.token_id
    left join public.api_call_end e on e.call_id = c.id
    where k.prefix = '${token.slice(4, 12)}' order by c.seq`)
    .split("\n")
    .filter(Boolean);

/** Endpoints made for these tests: an analysis, and a read that calls the model once. */
const fakes: Endpoint[] = [
  {
    method: "POST",
    path: "/try",
    scope: "analyse",
    allow: { tables: new Set(), rpcs: new Set() },
    operationId: "tryIt",
    summary: "t",
    description: "t",
    body: z.object({ question: z.string() }),
    response: z.unknown(),
    handle: async () => ({ done: true }),
  },
  {
    method: "GET",
    path: "/peek",
    scope: "read",
    allow: { tables: new Set(), rpcs: new Set() },
    operationId: "peek",
    summary: "t",
    description: "t",
    response: z.unknown(),
    handle: async (call) => {
      try {
        const model = (await call.model("reformulation")) as unknown as {
          ping: () => Promise<number>;
        };
        return { called: await model.ping() };
      } catch (failure) {
        return { refused: (failure as Error).constructor.name };
      }
    },
  },
];
let pings = 0;
/** A model whose one call takes a while, so that calls made at once overlap. */
const fakeModel = async () =>
  ({
    model: "fake",
    ping: async () => {
      pings++;
      await new Promise((resolve) => setTimeout(resolve, 300));
      return 1;
    },
  }) as unknown as ModelClient;

const tryIt = (token: string, question = "one question") =>
  handleApi(
    new Request("http://app/api/v1/try", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ question }),
    }),
    { ...deps, model: fakeModel },
    fakes,
  );
const peek = (token: string, log?: CallLog) =>
  handleApi(
    new Request("http://app/api/v1/peek", { headers: { authorization: `Bearer ${token}` } }),
    { ...deps, model: fakeModel, ...(log && { log }) },
    fakes,
  );

beforeAll(async () => {
  [t, admin] = await Promise.all([accessProject(), newUser()]);
  ownerSql(`insert into public.deployment_admin_grant (user_id, action, display_name,
    granted_by_name) values ('${admin.userId}', 'grant', 'Limits Admin', 'API test')`);
  off = await apiOn();
}, 120_000);

afterAll(async () => {
  await setLimits(120, 100);
  await setArm(false);
  await off();
  ownerSql(`insert into public.deployment_admin_grant (user_id, action, display_name,
    granted_by_name) values ('${admin.userId}', 'revoke', 'Limits Admin', 'API test')`);
});

describe("the limits", () => {
  it("answers 429 with Retry-After past a token's calls per minute, and logs the refusal", async () => {
    await setLimits(2, 100);
    // The screen reads them back (one object: out parameters, not a set).
    expect(must(await t.owner.db.rpc("api_limits"))).toEqual({
      calls_per_minute: 2,
      analyses_per_day: 100,
    });
    const token = await createToken(t.owner.db);
    expect((await call("/me", token)).status).toBe(200);
    expect((await call("/me", token)).status).toBe(200);
    const third = await call("/me", token);
    expect(third.status).toBe(429);
    expect(await third.json()).toEqual({ error: "rate_limited" });
    const wait = Number(third.headers.get("retry-after"));
    expect(wait).toBeGreaterThanOrEqual(1);
    expect(wait).toBeLessThanOrEqual(60);
    expect(rows(token)).toEqual(["-:200:0", "-:200:0", "rate:429:0"]);
    // Another token of the same person has its own minute.
    expect((await call("/me", await createToken(t.owner.db))).status).toBe(200);
  });

  it("admits exactly the limit when calls race, and keeps at most ten refusals a minute", async () => {
    await setLimits(5, 100);
    const token = await createToken(t.owner.db);
    const answers = await Promise.all(Array.from({ length: 20 }, () => call("/me", token)));
    const statuses = answers.map((a) => a.status);
    expect(statuses.filter((s) => s === 200)).toHaveLength(5);
    expect(statuses.filter((s) => s === 429)).toHaveLength(15);
    const logged = rows(token);
    expect(logged.filter((r) => r.startsWith("-:"))).toHaveLength(5);
    expect(logged.filter((r) => r.startsWith("rate:"))).toHaveLength(10);
  });

  it("answers 429 past a person's analyses of the day, over all their tokens", async () => {
    await setLimits(120, 1);
    const person = await newUser();
    const first = await createToken(person.db, { scopes: ["read", "analyse"] });
    const second = await createToken(person.db, { scopes: ["read", "analyse"] });
    expect((await tryIt(first)).status).toBe(200);
    const refused = await tryIt(second);
    expect(refused.status).toBe(429);
    expect(await refused.json()).toEqual({ error: "daily_cap_reached" });
    const wait = Number(refused.headers.get("retry-after"));
    expect(wait).toBeGreaterThanOrEqual(1);
    expect(wait).toBeLessThanOrEqual(86_400);
    expect(rows(second)).toEqual(["daily:429:0"]);
    // Reads still answer, without a model call.
    const read = await peek(second);
    expect(read.status).toBe(200);
    expect(await read.json()).toEqual({ refused: "DailyModelCapReached" });
    expect(rows(second)).toEqual(["daily:429:0", "-:200:0"]);
  });

  it("never binds a deployment administrator to the day's analyses or model calls", async () => {
    await setLimits(120, 0);
    const analyses = await createToken(admin.db, { scopes: ["read", "analyse"] });
    for (let i = 0; i < 3; i++) expect((await tryIt(analyses)).status).toBe(200);
    expect(await (await peek(analyses)).json()).toEqual({ called: 1 });
    // A member is still bound: 0 allows none.
    const person = await newUser();
    const theirs = await createToken(person.db, { scopes: ["read", "analyse"] });
    expect((await tryIt(theirs)).status).toBe(429);
    expect(await (await peek(theirs)).json()).toEqual({ refused: "DailyModelCapReached" });
  });

  it("counts a read's model calls, and the search's reformulation among them", async () => {
    await setLimits(120, 100);
    const token = await createToken(t.owner.db);
    const r = await peek(token);
    expect(await r.json()).toEqual({ called: 1 });
    expect(rows(token)).toEqual(["-:200:1"]);
    await setArm(true);
    try {
      const search = await handleApi(
        new Request(`http://app/api/v1/projects/${t.projectId}/search?q=${TERM}+${Date.now()}`, {
          headers: { authorization: `Bearer ${token}` },
        }),
        { ...deps, model: async () => new SimulatedModel() },
      );
      expect(search.status).toBe(200);
    } finally {
      await setArm(false);
    }
    expect(rows(token)).toEqual(["-:200:1", "-:200:1"]);
  });

  it("spends nothing of the day for an analysis refused for lack of its scope", async () => {
    await setLimits(120, 2);
    const person = await newUser();
    const readOnly = await createToken(person.db);
    const analyses = await createToken(person.db, { scopes: ["read", "analyse"] });
    for (let i = 0; i < 3; i++) expect((await tryIt(readOnly)).status).toBe(403);
    expect((await tryIt(analyses)).status).toBe(200);
    expect(await (await peek(readOnly)).json()).toEqual({ called: 1 });
    // Now the day is spent: one analysis and one read's model call.
    expect((await tryIt(analyses)).status).toBe(429);
  });

  it("lets no more reads call the model at once than the day has left", async () => {
    await setLimits(120, 1);
    const person = await newUser();
    const tokens = await Promise.all(Array.from({ length: 2 }, () => createToken(person.db)));
    pings = 0;
    const answers = await Promise.all(
      Array.from({ length: 10 }, (_, i) => peek(tokens[i % 2] as string)),
    );
    const bodies = await Promise.all(answers.map((a) => a.json()));
    expect(pings).toBe(1);
    expect(bodies.filter((b) => b.called === 1)).toHaveLength(1);
    expect(bodies.filter((b) => b.refused === "DailyModelCapReached")).toHaveLength(9);
  });

  it("counts a read's model call even when its end is never written", async () => {
    await setLimits(120, 1);
    const person = await newUser();
    const token = await createToken(person.db);
    const noEnd: CallLog = { ...databaseLog, end: async () => {} };
    expect(await (await peek(token, noEnd)).json()).toEqual({ called: 1 });
    expect(await (await peek(token, noEnd)).json()).toEqual({ refused: "DailyModelCapReached" });
  });

  it("is set by a deployment administrator alone, never from an API session", async () => {
    const person = await newUser();
    const refused = await person.db.rpc("set_api_limits", {
      p_calls_per_minute: 1000,
      p_analyses_per_day: 1000,
      p_operator_name: "Someone",
    });
    expect(refused.error?.code).toBe("42501");
    ownerSql(`insert into public.deployment_admin_grant (user_id, action, display_name,
      granted_by_name) values ('${person.userId}', 'grant', 'Other Admin', 'API test')`);
    try {
      const session = await signer(await createToken(person.db));
      if (!session) throw new Error("no session");
      const fromApi = await raw(session.jwt).rpc("set_api_limits", {
        p_calls_per_minute: 1000,
        p_analyses_per_day: 1000,
        p_operator_name: "Someone",
      });
      expect(fromApi.error).not.toBeNull();
    } finally {
      ownerSql(`insert into public.deployment_admin_grant (user_id, action, display_name,
        granted_by_name) values ('${person.userId}', 'revoke', 'Other Admin', 'API test')`);
    }
    for (const [perMinute, perDay] of [
      [0, 10],
      [10, -1],
      [10_001, 10],
    ])
      expect(
        (
          await admin.db.rpc("set_api_limits", {
            p_calls_per_minute: perMinute as number,
            p_analyses_per_day: perDay as number,
            p_operator_name: "Limits test",
          })
        ).error,
      ).not.toBeNull();
  });
});

describe("the log", () => {
  it("holds no content of a call, in its rows, the limits, the audit chain or the server's output", async () => {
    await setLimits(120, 100);
    const spies = (["log", "warn", "error", "info"] as const).map((level) =>
      vi.spyOn(console, level),
    );
    try {
      const token = await createToken(t.owner.db, { scopes: ["read", "analyse"] });
      expect(
        (await call(`/projects/${t.projectId}/search?q=${CANARY}`, token)).status,
      ).toBeLessThan(500);
      expect((await tryIt(token, `${CANARY} question`)).status).toBe(200);
      expect((await call(`/projects/${t.projectId}/fragments/${CANARY}`, token)).status).toBe(404);
      const stored = ownerSql(`select count(*) from (
          select to_jsonb(c)::text as v from public.api_call c
          union all select to_jsonb(e)::text from public.api_call_end e
          union all select to_jsonb(l)::text from public.api_limit l
          union all select to_jsonb(m)::text from public.api_call_model m
          union all select to_jsonb(a)::text from public.audit_event a) x
        where x.v ilike '%${CANARY}%'`);
      expect(stored).toBe("0");
      const printed = spies.flatMap((spy) => spy.mock.calls.map((args) => JSON.stringify(args)));
      expect(printed.filter((line) => line.includes(CANARY))).toEqual([]);
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  });

  it("has no column that could hold content", () => {
    const columns = ownerSql(`select table_name || '.' || column_name
      from information_schema.columns
      where table_schema = 'public' and table_name in ('api_call', 'api_call_end', 'api_limit',
        'api_call_model')
        and data_type in ('text', 'character varying', 'json', 'jsonb', 'bytea', 'ARRAY',
          'USER-DEFINED')
      order by 1`);
    // The operation's name and the refusal are checked words; the limits' operator is a person's
    // name as on every setting of the deployment; the scope is an enum.
    expect(columns.split("\n")).toEqual([
      "api_call.operation",
      "api_call.refused",
      "api_call.scope",
      "api_limit.operator_name",
    ]);
  });

  it("is kept outside the audit chain, while the tokens and the limits are in it", async () => {
    const count = () => Number(ownerSql("select count(*) from public.audit_event"));
    const before = count();
    const id = await setLimits(120, 100);
    expect(
      ownerSql(
        `select count(*) from public.audit_event where table_name = 'api_limit' and row_id = '${id}'`,
      ),
    ).toBe("1");
    const token = await createToken(t.owner.db);
    const afterCreate = count();
    expect(afterCreate).toBeGreaterThan(before + 1);
    expect((await call("/me", token)).status).toBe(200);
    expect(count()).toBe(afterCreate);
    expect(
      ownerSql(
        "select count(*) from public.audit_event where table_name in ('api_call', 'api_call_end')",
      ),
    ).toBe("0");
    const tokenId = ownerSql(
      `select id from public.api_token where prefix = '${token.slice(4, 12)}'`,
    );
    must(await t.owner.db.rpc("revoke_api_token", { p_token_id: tokenId }));
    expect(count()).toBeGreaterThan(afterCreate);
  });

  it("refuses a start outside an API session, an end from anyone but the server, and any change", async () => {
    const screen = await t.owner.db.rpc("api_call_begin", {
      p_operation: "getMe",
      p_scope: "read",
      p_project_id: null as unknown as string,
    });
    expect(screen.error?.code).toBe("42501");
    const token = await createToken(t.owner.db);
    expect((await call("/me", token)).status).toBe(200);
    const callId = ownerSql(`select c.id from public.api_call c join public.api_token k
      on k.id = c.token_id where k.prefix = '${token.slice(4, 12)}'`);
    const end = {
      p_call_id: callId,
      p_status: 200,
      p_items: 1,
      p_model_calls: 0,
      p_response_bytes: 1,
      p_duration_ms: 1,
    };
    expect((await t.owner.db.rpc("api_call_end", end)).error).not.toBeNull();
    const session = await signer(token);
    if (!session) throw new Error("no session");
    expect((await raw(session.jwt).rpc("api_call_end", end)).error).not.toBeNull();
    // Written once: the router's own end is there already.
    expect((await serviceClient().rpc("api_call_end", end)).error).not.toBeNull();
    expect(() =>
      ownerSql(`update public.api_call set operation = 'x' where id = '${callId}'`),
    ).toThrow();
    expect(() => ownerSql(`delete from public.api_call_end where call_id = '${callId}'`)).toThrow();
    expect((await serviceClient().from("api_call").delete().eq("id", callId)).error).not.toBeNull();
    // Nobody reads the tables directly, not even the token's session.
    expect((await raw(session.jwt).from("api_call").select("id")).data ?? []).toEqual([]);
  });

  it("refuses a call whose token was revoked after the signer saw it, before its endpoint runs", async () => {
    const token = await createToken(t.owner.db);
    const session = await signer(token);
    if (!session) throw new Error("no session");
    const tokenId = ownerSql(
      `select id from public.api_token where prefix = '${token.slice(4, 12)}'`,
    );
    must(await t.owner.db.rpc("revoke_api_token", { p_token_id: tokenId }));
    let ran = false;
    const r = await handleApi(
      new Request("http://app/api/v1/peek", { headers: { authorization: `Bearer ${token}` } }),
      { ...deps, signer: async () => session },
      [
        {
          ...(fakes[1] as Endpoint),
          handle: async () => {
            ran = true;
            return {};
          },
        },
      ],
    );
    expect(r.status).toBe(401);
    expect(ran).toBe(false);
    expect(rows(token)).toEqual([]);
  });
});

describe("the calls a person reads", () => {
  it("lists a person's own calls, every call for an administrator, and none to an API session", async () => {
    await setLimits(120, 100);
    const person = await newUser();
    const token = await createToken(person.db);
    expect((await call("/me", token)).status).toBe(200);
    const own = must(await person.db.rpc("api_calls", {}));
    expect(own.map((c) => [c.operation, c.status, c.owner_name])).toEqual([["getMe", 200, null]]);
    expect((await person.db.rpc("api_calls", { p_all: true })).error?.code).toBe("42501");
    const all = must(await admin.db.rpc("api_calls", { p_all: true, p_limit: 200 }));
    expect(all.some((c) => c.user_id === person.userId && c.owner_name)).toBe(true);
    const session = await signer(token);
    if (!session) throw new Error("no session");
    expect((await raw(session.jwt).rpc("api_calls", {})).error).not.toBeNull();
  });
});
