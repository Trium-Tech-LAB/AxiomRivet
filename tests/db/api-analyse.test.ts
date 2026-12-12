import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sessionDb } from "@/lib/api/session.server";
import { askQuestion } from "@/lib/assistant/assistant.server";
import { readExchanges } from "@/lib/assistant/exchanges.server";
import { runCheck } from "@/lib/checks/run.server";
import { CallCapError, MeteredModel, type ModelClient, SimulatedModel } from "@/lib/llm";
import { OCR_ENGINE } from "@/lib/ocr/context.server";
import { type BenchProject, setupBenchProject } from "../../evals/lib/assistant/setup";
import { type AccessProject, accessProject } from "./access-setup";
import { apiOn, call, createToken, post, signer } from "./api-setup";
import { currentResult, ductCheck, projectWithAirVelocity } from "./checks-setup";
import { newUser, ownerSql, serviceClient } from "./helpers";

// R121: the analysis endpoints run the screens' own code with the token's session, count against
// the deployment's model cap and store what the screens store; nothing is validated, and the
// database refuses any other write of an API session.

const QUESTION = "Quel est le débit nominal de la CTA-01 ?";
const AS_OF = "2025-09-01";

let b: BenchProject;
let t: AccessProject;
let off: () => Promise<void>;

beforeAll(async () => {
  [b, t] = await Promise.all([setupBenchProject(`api-analyse-${Date.now()}`), accessProject()]);
  off = await apiOn();
}, 300_000);

afterAll(async () => {
  await off();
});

type Exchange = {
  id: string;
  status: string;
  sentences: { citations: { fragment_id: string; passage: string }[] }[];
};

describe("a question to the assistant", () => {
  it("holds the same citations as the same question asked on the screen", async () => {
    const token = await createToken(b.owner.db, { scopes: ["read", "analyse"] });
    const r = await post(`/projects/${b.projectId}/assistant/questions`, token, {
      question: QUESTION,
      as_of: AS_OF,
    });
    expect(r.status).toBe(200);
    const api = ((await r.json()) as { exchange: Exchange }).exchange;
    // The screen's own path, same person, same model.
    const id = await askQuestion(b.owner.db, async () => new SimulatedModel(), {
      reformulate: async () => new SimulatedModel(),
      projectId: b.projectId,
      question: QUESTION,
      asOf: AS_OF,
      filters: {},
    });
    const screen = (await readExchanges(b.owner.db, b.projectId, b.owner.userId, id)).exchanges[0];
    const cited = (e: { sentences: Exchange["sentences"] }) =>
      e.sentences.flatMap((s) => s.citations.map((c) => [c.fragment_id, c.passage]));
    expect(screen).toBeDefined();
    expect(api.status).toBe(screen?.status);
    expect(cited(api)).toEqual(cited(screen as Exchange));
    expect(cited(api).length).toBeGreaterThan(0);
    // Stored as the screen stores it: the asker reads both exchanges back.
    const { count } = await b.owner.db
      .from("assistant_exchange")
      .select("id", { count: "exact", head: true })
      .in("id", [api.id, id]);
    expect(count).toBe(2);
  });

  it("refuses a read-only token, a bad body, and a question beyond the model cap", async () => {
    const reader = await createToken(b.owner.db);
    expect(
      (await post(`/projects/${b.projectId}/assistant/questions`, reader, { question: QUESTION }))
        .status,
    ).toBe(403);
    const token = await createToken(b.owner.db, { scopes: ["read", "analyse"] });
    for (const bad of [{}, { question: "", as_of: AS_OF }, { question: "x", as_of: "x" }, []])
      expect((await post(`/projects/${b.projectId}/assistant/questions`, token, bad)).status).toBe(
        400,
      );
    const before = Number(
      ownerSql(
        `select count(*) from public.assistant_exchange where project_id = '${b.projectId}'`,
      ),
    );
    // The deployment's cap, as resolveModel meters it: the meter refuses before any call.
    const capped = async (): Promise<ModelClient> =>
      new MeteredModel(new SimulatedModel(), async () => {
        throw new CallCapError("the monthly call cap is reached", null);
      });
    const r = await post(
      `/projects/${b.projectId}/assistant/questions`,
      token,
      { question: QUESTION, as_of: AS_OF },
      capped,
    );
    expect([r.status, await r.json()]).toEqual([429, { error: "model_cap_reached" }]);
    expect(
      Number(
        ownerSql(
          `select count(*) from public.assistant_exchange where project_id = '${b.projectId}'`,
        ),
      ),
    ).toBe(before);
  });
});

describe("an assessment of a remark", () => {
  it("stores a model proposal, never a decision, for an account that follows every remark", async () => {
    const remark = ownerSql(`select id from public.comment where document_id = '${t.returns.a2}'
      order by ordinal limit 1`);
    const token = await createToken(t.owner.db, { scopes: ["read", "analyse"] });
    const r = await post(`/projects/${t.projectId}/remarks/${remark}/assessment`, token, {});
    expect(r.status).toBe(200);
    const body = (await r.json()) as {
      outcome: string;
      assessment: { origin: string; status: string; label: string | null };
    };
    expect(["assessed", "undetermined"]).toContain(body.outcome);
    expect([body.assessment.origin, body.assessment.status]).toEqual(["llm", "proposed"]);
    expect(body.assessment.label).toEqual(expect.any(String));
    // A remark a person decided stays as it is.
    const decided = await post(
      `/projects/${t.projectId}/remarks/${t.comment.id}/assessment`,
      token,
      {},
    );
    expect(((await decided.json()) as { outcome: string }).outcome).toBe("skipped_human");
    // A design office reads remarks but never spends a call on them.
    const office = await createToken(t.do1.db, { scopes: ["read", "analyse"] });
    const refused = await post(`/projects/${t.projectId}/remarks/${remark}/assessment`, office, {});
    expect([403, 404]).toContain(refused.status);
    // A remark of another project answers as one that does not exist.
    expect(
      (await post(`/projects/${t.projectId}/remarks/${t.projectId}/assessment`, token, {})).status,
    ).toBe(404);
  });
});

describe("an assessment of a remark pinned on a drawing", () => {
  it("uses the drawing's stored words only, reading no file and storing no reading", async () => {
    const remark = ownerSql(`select id from public.comment where document_id = '${t.returns.a2}'
      order by ordinal offset 1 limit 1`);
    // A remark anchored on an annotated drawing: the screen would read the file; the API does not.
    ownerSql(`set session_replication_role = replica;
      update public.comment set anchor = '{"kind": "pdf", "page": 1, "rect": [10, 10, 50, 50]}'
      where id = '${remark}'`);
    const token = await createToken(t.owner.db, { scopes: ["read", "analyse"] });
    const path = `/projects/${t.projectId}/remarks/${remark}/assessment`;
    expect((await post(path, token, {})).status).toBe(200);
    expect(ownerSql(`select count(*) from public.comment_ocr where comment_id = '${remark}'`)).toBe(
      "0",
    );
    // Once a screen read it, its stored words go with the remark.
    ownerSql(`insert into public.comment_ocr (comment_id, project_id, zone, origin, words,
      word_count, engine) values ('${remark}', '${t.projectId}', '[0, 0, 60, 60]', 'rectangle',
      'Gaine 400x200', 2, '${OCR_ENGINE}')`);
    expect((await post(path, token, {})).status).toBe(200);
  });
});

describe("a check run", () => {
  it("gives the screen's result, with the label of R5a", async () => {
    const who = await newUser();
    const { projectId, requirementId } = await projectWithAirVelocity(who.db);
    const [viaApi, viaScreen] = [
      await ductCheck(who.db, projectId, requirementId),
      await ductCheck(who.db, projectId, requirementId),
    ];
    const screenRun = await runCheck(who.db, serviceClient(), who.userId, viaScreen.checkId);
    expect(screenRun.ok).toBe(true);
    const token = await createToken(who.db, { scopes: ["read", "analyse"] });
    const r = await post(`/projects/${projectId}/checks/${viaApi.checkId}/run`, token, {});
    expect(r.status).toBe(200);
    const api = (await r.json()) as {
      ok: boolean;
      result: Record<string, unknown> & { label: string | null };
    };
    const screen = (await currentResult(who.db, viaScreen.checkId)).data;
    const keys = ["displayed_state", "assurance", "validation_status", "value_num", "value_den"];
    expect(api.ok).toBe(true);
    expect(Object.fromEntries(keys.map((k) => [k, api.result[k]]))).toEqual(
      Object.fromEntries(keys.map((k) => [k, (screen as Record<string, unknown>)[k]])),
    );
    expect(api.result.label).toEqual(expect.any(String));
    // A read token runs nothing.
    const reader = await createToken(who.db);
    expect(
      (await post(`/projects/${projectId}/checks/${viaApi.checkId}/run`, reader, {})).status,
    ).toBe(403);
  }, 120_000);
});

describe("the database, whatever the application sends", () => {
  it("lets no volatile function an account runs skip require_aal2, but a reviewed few", () => {
    // Each of these reaches require_aal2 another way, or is a trigger function, or (the TOTP
    // claim, how a session reaches aal2) refuses an API session itself.
    const reviewed = [
      "claim_totp_code",
      "import_review_return",
      "request_upgrade",
      "require_person_act",
      "save_mail_settings",
    ];
    const skipping = ownerSql(`select string_agg(p.proname, ',' order by p.proname)
      from pg_proc p where p.pronamespace = 'public'::regnamespace and p.provolatile = 'v'
        and has_function_privilege('authenticated', p.oid, 'execute')
        and p.prosrc not like '%require_aal2%'`).split(",");
    expect(skipping).toEqual(reviewed);
    expect(
      ownerSql(
        "select prosrc like '%is_api_session%' from pg_proc where proname = 'claim_totp_code'",
      ),
    ).toBe("t");
  });

  it("refuses every other write of an API session", async () => {
    const who = await newUser();
    const { projectId, air, validatedVersionId } = await projectWithAirVelocity(who.db);
    const token = await createToken(who.db, { scopes: ["read", "analyse"] });
    const session = await signer(token);
    if (!session) throw new Error("no session");
    // A client with every relation listed: only the database stands in the way.
    const any = { has: () => true } as unknown as Set<string>;
    const db = sessionDb(session, token, signer, { tables: any, rpcs: any, inserts: any });
    const decision = {
      p_revises_id: validatedVersionId as string,
      p_status: "rejected" as const,
      p_text: air.text as string,
      p_passage: air.passage as string,
    };
    const decided = await db.rpc("decide_requirement", decision);
    expect([decided.error?.code, decided.error?.message]).toEqual([
      "42501",
      "an API session writes nothing here",
    ]);
    // A write by GET runs in a read-only transaction.
    const byGet = await db.rpc("decide_requirement", decision, { get: true });
    expect(byGet.error).not.toBeNull();
    // The same decision from the person's own screen session goes through: the refusal is the
    // API's, not the person's.
    expect((await who.db.rpc("decide_requirement", decision)).error).toBeNull();
    const inserted = await db.from("project").insert({ name: "From the API" });
    expect(inserted.error?.code).toBe("42501");
    const human = await db.rpc("record_assessment", {
      p_comment_id: projectId, // refused before the remark is even looked for
      p_technical_merit: "justified",
      p_contract_status: "in_scope",
      p_proposed_reply: "x",
      p_origin: "human",
      p_status: "validated",
    });
    expect(human.error?.code).toBe("42501");
    // A token without the scope `analyse` makes neither of its two writes.
    const reader = await createToken(who.db);
    const readerSession = await signer(reader);
    if (!readerSession) throw new Error("no session");
    const readOnly = sessionDb(readerSession, reader, signer, {
      tables: any,
      rpcs: any,
      inserts: any,
    });
    const asked = await readOnly.from("assistant_exchange").insert({
      project_id: projectId,
      kind: "question",
      question: "x",
      as_of: AS_OF,
      status: "not_found",
      prompt_version: "x",
    } as never);
    expect(asked.error?.code).toBe("42501");
    // Reads, by GET and by a stable function, still answer.
    expect((await db.from("project").select("id").eq("id", projectId)).data).toHaveLength(1);
    expect((await db.rpc("access_level", { p_project_id: projectId })).data).toBe("full");
    expect((await call(`/projects/${projectId}/requirements`, token)).status).toBe(200);
  });
});
