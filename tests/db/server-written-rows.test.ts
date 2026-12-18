import { beforeAll, describe, expect, it } from "vitest";
import { type AccessProject, accessProject, ok } from "./access-setup";
import { digest, newUser, ownerSql, serviceClient, storedRow } from "./helpers";
import { must } from "./register-setup";

// What only the server writes: the rows of an import and the stored bytes (the import functions
// and the service role), the passages a limited account reads beside a decision, an exchange
// with the assistant as the server computed it, and a session that ended.

let t: AccessProject;

const code = (r: { error: { code?: string } | null }) => r.error?.code;

beforeAll(async () => {
  t = await accessProject();
}, 120_000);

describe("the rows of an import", () => {
  it("are written by no account by hand, the project's owner included", async () => {
    const owner = t.owner.db;
    const document = await owner.from("document").insert({
      project_id: t.projectId,
      piece_kind: "cctp",
      type: "specification",
      file_name: "x.pdf",
      ...storedRow(t.projectId),
    });
    const fragment = await owner.from("fragment").insert({
      project_id: t.projectId,
      document_id: t.docs.cctpA,
      ordinal: 99,
      section_path: ["9"],
      text: "Un passage ecrit a la main.",
    });
    const comment = await owner.from("comment").insert({
      project_id: t.projectId,
      document_id: t.comment.document_id,
      ordinal: 99,
      anchor: { kind: "cell", sheet: "Visa", cell: "C9" },
      original_text: "Une remarque ecrite a la main.",
    });
    const reply = await owner
      .from("reply")
      .insert({ project_id: t.projectId, document_id: t.comment.document_id, ordinal: 1 } as never);
    const reviewReturn = await owner
      .from("review_return")
      .insert({ project_id: t.projectId, document_id: t.comment.document_id } as never);
    const submission = await owner
      .from("submission")
      .insert({ project_id: t.projectId, document_code: "NDC-X", revision: "A" } as never);
    expect(
      [document, fragment, comment, reply, reviewReturn, submission].map((r) => code(r)),
    ).toEqual(Array(6).fill("42501"));
  });

  it("have their bytes stored by the server only", async () => {
    const upload = await t.owner.db.storage
      .from("documents")
      .upload(`${t.projectId}/${digest()}`, new Blob(["by hand"]), {
        contentType: "application/pdf",
      });
    expect(upload.error).not.toBeNull();
  });
});

describe("the passages cited beside a decision", () => {
  it("are read by a limited account only where it reads the piece they come from", async () => {
    const hidden = await must(
      t.owner.db.from("fragment").select("id, text").eq("document_id", t.docs.cctpB).single(),
    );
    await must(
      t.owner.db.rpc("record_assessment", {
        p_comment_id: t.comment.id,
        p_technical_merit: "justified",
        p_contract_status: "in_scope",
        p_proposed_reply: "Voir le lot B.",
        p_origin: "human",
        p_status: "proposed",
        p_citations: [{ fragment_id: hidden.id, passage: hidden.text }],
      }),
    );
    const mine = await must(
      t.limited.db.from("citation").select("fragment_id").eq("project_id", t.projectId),
    );
    // The fixture's first decision cites a piece of its package A: still read.
    expect(mine.length).toBeGreaterThan(0);
    expect(mine.map((c) => c.fragment_id)).not.toContain(hidden.id);
    const all = await must(
      t.owner.db.from("citation").select("fragment_id").eq("project_id", t.projectId),
    );
    expect(all.map((c) => c.fragment_id)).toContain(hidden.id);
  });
});

describe("an exchange with the assistant", () => {
  const exchange = () => ({
    project_id: t.projectId,
    kind: "question",
    question: `Que fixe le lot A ? ${digest().slice(0, 8)}`,
    as_of: new Date().toISOString(),
    recorded_at: new Date().toISOString(),
    filters: {},
    status: "not_found" as const,
    fixed: [],
    model_called: true,
    model: "a-model",
    prompt_version: "assistant-1",
    passages: [],
    sentences: [],
    removed: [],
    contradictions: [],
    searched: {},
  });

  it("is recorded as the server computed it, once", async () => {
    const row = exchange();
    await ok(serviceClient().rpc("stamp_exchange", { p_table: "assistant_exchange", p_row: row }));
    expect(code(await t.owner.db.from("assistant_exchange").insert(row as never))).toBeUndefined();
    // The stamp served: the same row is not recorded a second time.
    expect(code(await t.owner.db.from("assistant_exchange").insert(row as never))).toBe("42501");
  });

  it("is recorded when its project is written in capitals", async () => {
    const row = { ...exchange(), project_id: t.projectId.toUpperCase() };
    await ok(serviceClient().rpc("stamp_exchange", { p_table: "assistant_exchange", p_row: row }));
    expect(code(await t.owner.db.from("assistant_exchange").insert(row as never))).toBeUndefined();
  });

  it("is not recorded from an answer the account wrote itself", async () => {
    expect(code(await t.owner.db.from("assistant_exchange").insert(exchange() as never))).toBe(
      "42501",
    );
    // Nor from a stamped row changed afterwards.
    const row = exchange();
    await ok(serviceClient().rpc("stamp_exchange", { p_table: "assistant_exchange", p_row: row }));
    expect(
      code(
        await t.owner.db
          .from("assistant_exchange")
          .insert({ ...row, model: "another-model" } as never),
      ),
    ).toBe("42501");
  });

  it("covers what was searched, its dates and every column an account may insert", async () => {
    const row = exchange();
    await ok(serviceClient().rpc("stamp_exchange", { p_table: "assistant_exchange", p_row: row }));
    for (const changed of [
      { filters: { phase: ["execution"] } },
      { searched: { variants: ["another"] } },
      { recorded_at: "2020-01-01T00:00:00Z" },
      { as_of: "2020-01-01" },
    ])
      expect(
        code(await t.owner.db.from("assistant_exchange").insert({ ...row, ...changed } as never)),
      ).toBe("42501");
    // The same answer, its dates written another way, is the row that was stamped.
    expect(
      code(
        await t.owner.db.from("assistant_exchange").insert({
          ...row,
          as_of: row.as_of.slice(0, 10),
          recorded_at: new Date(row.recorded_at).toISOString().replace("Z", "+00:00"),
        } as never),
      ),
    ).toBeUndefined();
    // A column granted later and left out of the digest would let a stamp serve another row.
    const body = ownerSql(
      "select pg_get_functiondef('public.exchange_stamp_of(jsonb)'::regprocedure)",
    );
    const columns = ownerSql(
      `select distinct column_name from information_schema.column_privileges
       where table_schema = 'public' and grantee = 'authenticated' and privilege_type = 'INSERT'
         and table_name in ('assistant_exchange', 'tender_assistant_exchange')`,
    )
      .split("\n")
      .map((c) => c.trim())
      .filter(Boolean);
    expect(columns.length).toBeGreaterThan(10);
    expect(columns.filter((c) => !body.includes(`'${c}'`))).toEqual([]);
  });

  it("gives no account the stamp", async () => {
    const asked = await t.owner.db.rpc(
      "stamp_exchange" as never,
      {
        p_table: "assistant_exchange",
        p_row: exchange(),
      } as never,
    );
    expect(asked.error).not.toBeNull();
  });
});

describe("a session that ended", () => {
  it("reads nothing more with the token it still holds", async () => {
    const account = await newUser();
    await ok(account.db.from("project").insert({ name: "Ended session" }));
    expect((await must(account.db.from("project").select("id"))).length).toBe(1);
    // What disabling an account does (record_account_action): its sessions are deleted.
    ownerSql(`delete from auth.sessions where user_id = '${account.userId}'`);
    const after = await account.db.from("project").select("id");
    expect(code(after)).toBe("42501");
  });

  it("reads nothing once the session is past its end", async () => {
    const account = await newUser();
    expect(code(await account.db.from("project").select("id"))).toBeUndefined();
    ownerSql(
      `update auth.sessions set not_after = now() - interval '1 minute' where user_id = '${account.userId}'`,
    );
    expect(code(await account.db.from("project").select("id"))).toBe("42501");
  });

  it("reads nothing once the account is disabled, even with a session left", async () => {
    const account = await newUser();
    expect(code(await account.db.from("project").select("id"))).toBeUndefined();
    ownerSql(
      `update auth.users set banned_until = now() + interval '1 day' where id = '${account.userId}'`,
    );
    expect(code(await account.db.from("project").select("id"))).toBe("42501");
  });
});
