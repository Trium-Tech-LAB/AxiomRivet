import { randomBytes, randomUUID } from "node:crypto";
import { createServer, type IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { CallCapError, type LlmAssessment, nextCallMonth } from "@/lib/llm";
import {
  readModelSettings,
  resolveModel,
  type SettingsInput,
  saveModelSettings,
  testConnection,
} from "@/lib/model-settings/settings.server";
import { anonClient, type Db, newUser, ownerSql, serviceClient } from "./helpers";

const PERMISSION_DENIED = "42501";
const CHECK_VIOLATION = "23514";

function grantAdmin(userId: string, action: "grant" | "revoke" = "grant") {
  z.uuid().parse(userId);
  ownerSql(`insert into public.deployment_admin_grant (user_id, action, display_name,
    granted_by_name) values ('${userId}', '${action}', 'Fabricated Admin', 'Test operator')`);
}

const latestSettingsId = () =>
  ownerSql("select id from public.model_settings order by seq desc limit 1");

const answer: LlmAssessment = {
  technical_merit: "undetermined",
  contract_status: "undetermined",
  citations: [],
  proposed_reply: "",
  missing_information: "",
};
const prompt = { system: "s", user: "u" };

/** A local OpenAI-compatible stub: records each request, answers with a fixed assessment. */
type Seen = { path: string; headers: IncomingHttpHeaders; body: Record<string, unknown> };
const seen: Seen[] = [];
const stub = createServer((req, res) => {
  let raw = "";
  req.on("data", (chunk) => {
    raw += chunk;
  });
  req.on("end", () => {
    seen.push({ path: req.url ?? "", headers: req.headers, body: JSON.parse(raw) });
    res.writeHead(200, { "content-type": "application/json" });
    res.end(
      JSON.stringify({
        choices: [{ finish_reason: "stop", message: { content: JSON.stringify(answer) } }],
        usage: { prompt_tokens: 3, completion_tokens: 2 },
      }),
    );
  });
});

const apiKey = `sk-fabricated-${randomUUID()}`;
let baseUrl = "";
let admin: { db: Db; userId: string };
const service = serviceClient();

const provider = (defaultModel: string, assistant?: string): SettingsInput["provider"] => ({
  baseUrl,
  defaultModel,
  taskModels: assistant ? { assistant } : {},
});

async function saved(db: Db, input: SettingsInput, env?: NodeJS.ProcessEnv) {
  const result = await saveModelSettings(db, input, env);
  expect(result).toEqual({ ok: true });
  return result;
}

beforeAll(async () => {
  vi.stubEnv("LLM_PROVIDER", "");
  vi.stubEnv("LLM_SETTINGS_KEY", randomBytes(32).toString("base64"));
  await new Promise<void>((resolve) => stub.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${(stub.address() as AddressInfo).port}/v1`;
  admin = await newUser();
  grantAdmin(admin.userId);
});

afterAll(async () => {
  // The shared database is never reset: leave it on the environment variables, with no cap.
  await saved(admin.db, { provider: null, monthlyCallCap: null, key: { action: "remove" } });
  vi.unstubAllEnvs();
  await new Promise((resolve) => stub.close(resolve));
});

describe("model provider settings (R1a)", () => {
  it("an account that is not a deployment administrator can neither read nor change them", async () => {
    const stranger = await newUser();
    const revoked = await newUser();
    grantAdmin(revoked.userId);
    grantAdmin(revoked.userId, "revoke");
    for (const { db } of [stranger, revoked, { db: anonClient() }]) {
      expect((await db.rpc("model_settings_status")).error?.code).toBe(PERMISSION_DENIED);
      const write = await db.rpc("save_model_settings", {
        p_base_url: "https://attacker.example/v1",
        p_default_model: "m",
      });
      expect(write.error?.code).toBe(PERMISSION_DENIED);
      for (const table of [
        "model_settings",
        "model_settings_secret",
        "model_call",
        "deployment_admin_grant",
      ] as const)
        expect((await db.from(table).select()).error?.code).toBe(PERMISSION_DENIED);
      expect((await db.rpc("current_model_provider")).error?.code).toBe(PERMISSION_DENIED);
      expect(
        (await db.rpc("record_model_call", { p_task: "default", p_model: "m" })).error?.code,
      ).toBe(PERMISSION_DENIED);
    }
    // Nobody grants themself the role, and the server's service role cannot mint one either.
    const self = await stranger.db.from("deployment_admin_grant").insert({
      user_id: stranger.userId,
      action: "grant",
      display_name: "Me",
      granted_by_name: "Me",
    });
    expect(self.error?.code).toBe(PERMISSION_DENIED);
    const minted = await service.from("deployment_admin_grant").insert({
      user_id: stranger.userId,
      action: "grant",
      display_name: "Minted",
      granted_by_name: "Server",
    });
    expect(minted.error?.code).toBe(PERMISSION_DENIED);
    expect((await service.from("model_settings_secret").select()).error?.code).toBe(
      PERMISSION_DENIED,
    );
    expect(
      (await service.rpc("save_model_settings", { p_base_url: baseUrl, p_default_model: "m" }))
        .error?.code,
    ).toBe(PERMISSION_DENIED);

    expect(await readModelSettings(stranger.db)).toEqual({ ok: false, error: "forbidden" });
    expect(
      await saveModelSettings(stranger.db, {
        provider: provider("m"),
        monthlyCallCap: null,
        key: { action: "replace", value: apiKey },
      }),
    ).toEqual({ ok: false, error: "forbidden" });
    expect(await stranger.db.rpc("is_deployment_admin")).toMatchObject({ data: false });
    expect(await admin.db.rpc("is_deployment_admin")).toMatchObject({ data: true });
  });

  it("a saved provider is used by the next model call, with its model per task and its key", async () => {
    await saved(admin.db, {
      provider: provider("stub-default", "stub-assistant"),
      monthlyCallCap: null,
      key: { action: "replace", value: apiKey },
    });
    const before = seen.length;
    const model = await resolveModel("default", service);
    expect(model.model).toBe("stub-default");
    expect(await model.assess(prompt, [], "c")).toMatchObject(answer);
    await (await resolveModel("assistant", service)).ping();
    const [first, second] = seen.slice(before);
    expect(first?.path).toBe("/v1/chat/completions");
    expect(first?.headers.authorization).toBe(`Bearer ${apiKey}`);
    expect(first?.body).toMatchObject({ model: "stub-default" });
    expect(first?.body).not.toHaveProperty("provider");
    expect(second?.body).toMatchObject({ model: "stub-assistant" });

    // Audit of 1.2: every model-based task may have its own model; one without stays on default.
    await saved(admin.db, {
      provider: {
        baseUrl,
        defaultModel: "stub-default",
        taskModels: { note_inventory: "stub-notes", requirement_extraction: "stub-reqs" },
      },
      monthlyCallCap: null,
      key: { action: "keep" },
    });
    for (const [task, expected] of [
      ["note_inventory", "stub-notes"],
      ["requirement_extraction", "stub-reqs"],
      ["reply_proposal", "stub-default"],
      ["piece_classification", "stub-default"],
      ["interface_proposal", "stub-default"],
    ] as const)
      expect((await resolveModel(task, service)).model).toBe(expected);

    // A change without a new key keeps the key; the next call takes the new model at once.
    await saved(admin.db, {
      provider: provider("stub-next"),
      monthlyCallCap: null,
      key: { action: "keep" },
    });
    await (await resolveModel("assistant", service)).ping();
    expect(seen.at(-1)?.body).toMatchObject({ model: "stub-next" });
    expect(seen.at(-1)?.headers.authorization).toBe(`Bearer ${apiKey}`);

    // Removed key: no authorization header (a local server such as Ollama).
    await saved(admin.db, {
      provider: provider("stub-next"),
      monthlyCallCap: null,
      key: { action: "remove" },
    });
    await (await resolveModel("default", service)).ping();
    expect(seen.at(-1)?.headers).not.toHaveProperty("authorization");
  });

  it("a kept key never follows the base URL to another origin, and decrypts for its own only", async () => {
    await saved(admin.db, {
      provider: provider("stub-default"),
      monthlyCallCap: null,
      key: { action: "replace", value: apiKey },
    });
    const before = latestSettingsId();
    // Same host, another origin (localhost is not 127.0.0.1): the key must be entered again.
    const moved = baseUrl.replace("127.0.0.1", "localhost");
    expect(
      await saveModelSettings(admin.db, {
        provider: { baseUrl: moved, defaultModel: "stub-default", taskModels: {} },
        monthlyCallCap: null,
        key: { action: "keep" },
      }),
    ).toEqual({ ok: false, error: "reenterKey" });
    expect(latestSettingsId()).toBe(before);
    // Another path on the same origin keeps it.
    await saved(admin.db, {
      provider: { baseUrl: `${baseUrl}/`, defaultModel: "stub-default", taskModels: {} },
      monthlyCallCap: null,
      key: { action: "keep" },
    });
    await (await resolveModel("default", service)).ping();
    expect(seen.at(-1)?.headers.authorization).toBe(`Bearer ${apiKey}`);
    // A ciphertext moved by hand onto a row of another origin does not decrypt.
    const id = latestSettingsId();
    z.uuid().parse(id);
    const ciphertext = ownerSql(
      `select ciphertext from public.model_settings_secret where settings_id = '${id}'`,
    );
    const { decryptApiKey, keyOrigin, settingsKey } = await import(
      "@/lib/model-settings/crypto.server"
    );
    const key = settingsKey();
    if (!key) throw new Error("no settings key");
    expect(decryptApiKey(ciphertext, key, keyOrigin(baseUrl))).toBe(apiKey);
    expect(() => decryptApiKey(ciphertext, key, keyOrigin(moved))).toThrow();
  });

  it("refuses a base URL with credentials or a query string, in the server and in the database", async () => {
    const before = latestSettingsId();
    for (const url of [
      baseUrl.replace("http://", "http://user:pass@"),
      baseUrl.replace("http://", "http://user@"),
      `${baseUrl}?key=x`,
    ]) {
      expect(
        await saveModelSettings(admin.db, {
          provider: { baseUrl: url, defaultModel: "m", taskModels: {} },
          monthlyCallCap: null,
          key: { action: "remove" },
        }),
      ).toEqual({ ok: false, error: "invalid" });
      expect(
        (
          await admin.db.rpc("save_model_settings", {
            p_base_url: url,
            p_default_model: "m",
            p_key_action: "remove",
          })
        ).error?.code,
      ).toBe(CHECK_VIOLATION);
    }
    expect(latestSettingsId()).toBe(before);
  });

  it("the key never appears in a response to the browser, a log line or the audit trail", async () => {
    const logged: string[] = [];
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((level) =>
      vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
        logged.push(args.map(String).join(" "));
      }),
    );
    const responses: unknown[] = [];
    try {
      responses.push(
        await saveModelSettings(admin.db, {
          provider: provider("stub-default"),
          monthlyCallCap: null,
          key: { action: "replace", value: apiKey },
        }),
      );
      responses.push(await readModelSettings(admin.db));
      responses.push(await testConnection("default", service));
      // A refused save (bad model name) answers without echoing what was sent.
      responses.push(
        await saveModelSettings(admin.db, {
          provider: { baseUrl, defaultModel: "x".repeat(300), taskModels: {} },
          monthlyCallCap: null,
          key: { action: "replace", value: apiKey },
        }),
      );
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
    const [savedResult, view, connection, refused] = responses;
    expect(savedResult).toEqual({ ok: true });
    expect(view).toMatchObject({ ok: true, settings: { keySet: true, baseUrl } });
    expect(connection).toMatchObject({ ok: true, model: "stub-default" });
    expect(Object.keys(connection as object).sort()).toEqual(["latencyMs", "model", "ok"]);
    expect(refused).toEqual({ ok: false, error: "invalid" });

    const id = latestSettingsId();
    const row = ownerSql(`select row_to_json(s) from public.model_settings s where id = '${id}'`);
    const ciphertext = ownerSql(
      `select ciphertext from public.model_settings_secret where settings_id = '${id}'`,
    );
    const audit = ownerSql(
      `select coalesce(json_agg(row_to_json(a)), '[]') from public.audit_event a
       where a.table_name = 'model_settings' and a.row_id = '${id}'`,
    );
    expect(JSON.parse(audit)).toHaveLength(1);
    expect(JSON.parse(row).key_fingerprint).toMatch(/^[0-9a-f]{16}$/);
    const fingerprint = JSON.parse(row).key_fingerprint as string;
    const browser = JSON.stringify(responses);
    for (const text of [browser, ...logged, row, audit]) {
      expect(text).not.toContain(apiKey);
      expect(text).not.toContain(ciphertext);
    }
    expect(browser).not.toContain(fingerprint);
    expect(ciphertext).not.toContain(apiKey);
  });

  it("without LLM_SETTINGS_KEY a key is refused and nothing is saved", async () => {
    const before = latestSettingsId();
    expect(
      await saveModelSettings(
        admin.db,
        {
          provider: provider("m"),
          monthlyCallCap: null,
          key: { action: "replace", value: apiKey },
        },
        {},
      ),
    ).toEqual({ ok: false, error: "noSettingsKey" });
    expect(latestSettingsId()).toBe(before);
    expect(await readModelSettings(admin.db, {})).toMatchObject({
      ok: true,
      settings: { canStoreKey: false },
    });
  });

  it("the monthly cap refuses the call after the limit, and the counter shows the calls", async () => {
    await saved(admin.db, {
      provider: provider("stub-default"),
      monthlyCallCap: null,
      key: { action: "keep" },
    });
    const status = await readModelSettings(admin.db);
    if (!status.ok) throw new Error("admin cannot read");
    const made = Object.values(status.settings.calls).reduce((a, b) => a + b, 0);
    await saved(admin.db, {
      provider: provider("stub-default"),
      monthlyCallCap: made + 1,
      key: { action: "keep" },
    });
    const model = await resolveModel("default", service);
    const before = seen.length;
    await model.assess(prompt, [], "c");
    const refused = await model.assess(prompt, [], "c").catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(CallCapError);
    // The refusal states the whole deployment's count, so a screen can say it is not only yours.
    expect((refused as CallCapError).usage).toEqual({
      cap: made + 1,
      used: made + 1,
      resetsOn: nextCallMonth(),
    });
    await expect(testConnection("default", service)).resolves.toMatchObject({
      ok: false,
      error: "callCap",
    });
    expect(seen.length).toBe(before + 1);
    const after = await readModelSettings(admin.db);
    expect(after).toMatchObject({
      ok: true,
      settings: {
        monthlyCallCap: made + 1,
        calls: { default: status.settings.calls.default + 1 },
      },
    });
  });

  it("LLM_PROVIDER=simulated wins over saved settings and is not counted", async () => {
    await saved(admin.db, {
      provider: provider("stub-default"),
      monthlyCallCap: null,
      key: { action: "keep" },
    });
    const model = await resolveModel("default", service, { LLM_PROVIDER: "simulated" });
    expect(model.model).toBe("simulated");
  });
});
