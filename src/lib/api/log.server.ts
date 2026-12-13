import type { ModelClient } from "../llm";
import { serviceClient } from "../service.server";
import { failureKind } from "./guard";
import type { ApiScope } from "./scopes";
import { type Signer, sessionDb } from "./session.server";
import type { ApiSession } from "./signer";

/**
 * R123: the API's call log and limits (migration 20270211100900). A call starts under the token's
 * own session, so the database takes the token from the session's claim, never from the
 * application, and checks the limits there; the server's client writes how it ended. Never the
 * content: the operation's name, the path's project id, counts and times.
 */

export type CallStart =
  | { kind: "admitted"; id: string; modelAllowed: boolean }
  | { kind: "refused"; id: string | null; refused: "rate" | "daily"; retryAfter: number };

export type CallEnd = {
  status: number;
  items: number;
  modelCalls: number;
  responseBytes: number;
  durationMs: number;
};

export type CallLog = {
  begin: (
    session: ApiSession,
    token: string,
    sign: Signer,
    call: { operation: string; scope: ApiScope; projectId: string | null },
  ) => Promise<CallStart>;
  /** A read is about to call the model: false past the person's day, or when it cannot be told. */
  spend: (id: string) => Promise<boolean>;
  end: (id: string, outcome: CallEnd) => Promise<void>;
};

/** A start the database refused because the token died since the signer saw it. */
export class CallStartRefused extends Error {}
/** A start the database could not record now (a lock wait, a failure): the call is not served. */
export class CallStartFailed extends Error {
  constructor(readonly busy: boolean) {
    super(busy ? "the call log is busy" : "the call log failed");
  }
}

const BEGIN_ONLY = { tables: new Set<string>(), rpcs: new Set(["api_call_begin"]) };

export const databaseLog: CallLog = {
  begin: async (session, token, sign, call) => {
    const db = sessionDb(session, token, sign, BEGIN_ONLY);
    const { data, error } = await db.rpc("api_call_begin", {
      p_operation: call.operation,
      p_scope: call.scope,
      p_project_id: call.projectId as string,
    });
    if (error) {
      // A token that died since the signer saw it: re-signing inside the client says so.
      if (failureKind(error) === "ended") throw new CallStartRefused();
      if (error.code === "42501" || error.code === "PGRST301" || error.code === "PGRST303")
        throw new CallStartRefused();
      throw new CallStartFailed(error.code === "55P03");
    }
    const row = data[0];
    if (!row) throw new CallStartFailed(false);
    if (row.refused === "rate" || row.refused === "daily")
      return { kind: "refused", id: row.id, refused: row.refused, retryAfter: row.retry_after };
    return { kind: "admitted", id: row.id, modelAllowed: row.model_allowed };
  },
  spend: async (id) => {
    try {
      const { data, error } = await withTimeout(
        serviceClient().rpc("api_call_spend", { p_call_id: id }),
      );
      if (error) console.error(`api call log: a model call was not recorded (${error.code})`);
      // Fail closed: a model call the log cannot record is not made.
      return !error && data === true;
    } catch {
      console.error("api call log: a model call was not recorded (client)");
      return false;
    }
  },
  end: async (id, outcome) => {
    const write = serviceClient().rpc("api_call_end", {
      p_call_id: id,
      p_status: outcome.status,
      p_items: outcome.items,
      p_model_calls: outcome.modelCalls,
      p_response_bytes: outcome.responseBytes,
      p_duration_ms: outcome.durationMs,
    });
    const { error } = await withTimeout(write);
    // The code alone: a message of PostgREST may echo the parameters.
    if (error) console.error(`api call log: the end was not written (${error.code})`);
  },
};

/** A write of the server's client, answered `timeout` past two seconds. */
function withTimeout<T>(
  write: PromiseLike<{ data?: T; error: { code: string } | null }>,
): Promise<{ data?: T; error: { code: string } | null }> {
  const timeout = new Promise<{ error: { code: string } }>((resolve) =>
    setTimeout(() => resolve({ error: { code: "timeout" } }), 2_000).unref?.(),
  );
  return Promise.race([Promise.resolve(write), timeout]);
}

/**
 * The same model client, each call going through `before` first (R123): it counts the call, and
 * throws to stop it before it is made. Every method of a model client is asynchronous.
 */
export function counted(client: ModelClient, before: () => Promise<void>): ModelClient {
  return new Proxy(client, {
    get(target, key, receiver) {
      const value = Reflect.get(target, key, receiver);
      if (typeof value !== "function") return value;
      return async (...args: unknown[]) => {
        await before();
        return (value as (...a: unknown[]) => unknown).apply(target, args);
      };
    },
  });
}

/** Past the person's daily cap, a read's model call is not made (R123). */
export class DailyModelCapReached extends Error {
  constructor() {
    super("the person's analyses of the day are used up");
  }
}
