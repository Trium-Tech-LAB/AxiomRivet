import { createHash, randomBytes } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { handleApi } from "@/lib/api/router.server";
import type { Database } from "@/lib/database.types";
import { confirmIntake } from "@/lib/intake/confirm.server";
import { SimulatedModel } from "@/lib/llm";
import { supabasePublishableKey, supabaseUrl } from "@/lib/supabase-config";
import { PART_BYTES, partRange } from "@/lib/upload/limits";
import { type AccessProject, accessProject } from "./access-setup";
import { apiOn, checked, createToken, deps, signer } from "./api-setup";
import { anonClient, type Db, newUser, ownerSql } from "./helpers";
import { dropZip, pdf, stagedRows } from "./intake-fixtures";

// R127 (Done when): with the setting off, every upload endpoint answers as absent; a token without
// `upload`, without the project or past its expiry is refused; a design office token cannot stage
// into the contract baseline intake; an API session can neither confirm nor reach the tender file.
// The API's switch and the uploads' switch are one row each for the whole database: this file runs
// by itself (vitest.config.ts, SETTING). Every file is fabricated.

let t: AccessProject;
let admin: Awaited<ReturnType<typeof newUser>>;
let off: () => Promise<void>;

const uploadsEnabled = async () => {
  const { data, error } = await anonClient().rpc("upload_api_enabled");
  if (error) throw error;
  return data === true;
};
const withUploads = { ...deps, uploadsEnabled, model: async () => new SimulatedModel() };

async function setUploads(on: boolean) {
  const { error } = await admin.db.rpc("set_upload_api_enabled", {
    p_enabled: on,
    p_operator_name: "Upload test",
  });
  if (error) throw error;
}

/** One call to the API with a JSON body, raw bytes or none. */
async function api(
  method: "GET" | "POST" | "PUT",
  path: string,
  token: string,
  body?: unknown,
): Promise<Response> {
  const headers: Record<string, string> = { authorization: `Bearer ${token}` };
  let payload: BodyInit | undefined;
  if (body instanceof Uint8Array) {
    headers["content-type"] = "application/octet-stream";
    payload = body as unknown as BodyInit;
  } else if (body !== undefined) {
    headers["content-type"] = "application/json";
    payload = JSON.stringify(body);
  }
  return checked(
    path,
    method,
    await handleApi(
      new Request(`http://app/api/v1${path}`, { method, headers, body: payload }),
      withUploads,
    ),
  );
}

async function json<T>(response: Promise<Response>): Promise<T> {
  const r = await response;
  const text = await r.text();
  if (r.status !== 200) throw new Error(`${r.status} ${text}`);
  return JSON.parse(text) as T;
}

/** A client with a session's token and no guard: what the database alone allows. */
const raw = (jwt: string): Db =>
  createClient<Database>(supabaseUrl, supabasePublishableKey, { accessToken: async () => jwt });

async function sessionOf(token: string) {
  const session = await signer(token);
  if (!session) throw new Error("no session");
  return raw(session.jwt);
}

const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

type Opened = {
  batch_id: string;
  resumed: boolean;
  files: { ordinal: number; parts: number; received: number[]; skip: string | null }[];
};

/** Sends a folder of files through the API as the push client of R128 will: open, parts, close, advance. */
async function push(
  token: string,
  projectId: string,
  files: { path: string; bytes: Uint8Array }[],
) {
  const base = `/projects/${projectId}/uploads`;
  const opened = await json<Opened>(
    api("POST", base, token, {
      files: files.map((f) => ({ path: f.path, size: f.bytes.length, sha256: sha(f.bytes) })),
    }),
  );
  for (const f of opened.files) {
    if (f.skip) continue;
    const bytes = files[f.ordinal]?.bytes ?? new Uint8Array();
    for (let n = 0; n < f.parts; n++) {
      if (f.received.includes(n)) continue;
      const { start, end } = partRange(bytes.length, n);
      await json(
        api(
          "PUT",
          `${base}/${opened.batch_id}/files/${f.ordinal}/parts/${n}`,
          token,
          bytes.subarray(start, end),
        ),
      );
    }
    await json(api("POST", `${base}/${opened.batch_id}/files/${f.ordinal}/close`, token, {}));
  }
  let report: { complete: boolean } & Record<string, unknown>;
  do report = await json(api("POST", `${base}/${opened.batch_id}/advance`, token, {}));
  while (!report.complete);
  return { batchId: opened.batch_id, report };
}

/** A token as the database stores it, inserted by hand: one already past its expiry. */
function expiredToken(userId: string, projectId: string) {
  const token = `axr_${randomBytes(32).toString("base64url")}`;
  ownerSql(`insert into public.api_token (user_id, name, prefix, hash, scopes, project_ids,
      created_aal, expires_at, created_at)
    values ('${userId}', 'Expired', '${token.slice(4, 12)}',
      decode('${createHash("sha256").update(token).digest("hex")}', 'hex'),
      '{read,upload}', '{${projectId}}', 'aal2', now() - interval '1 day',
      now() - interval '2 days')`);
  return token;
}

beforeAll(async () => {
  [t, admin] = await Promise.all([accessProject(), newUser()]);
  ownerSql(`insert into public.deployment_admin_grant (user_id, action, display_name,
    granted_by_name) values ('${admin.userId}', 'grant', 'Upload Admin', 'Upload test')`);
  off = await apiOn();
}, 300_000);

afterAll(async () => {
  await setUploads(false);
  await off();
  ownerSql(`insert into public.deployment_admin_grant (user_id, action, display_name,
    granted_by_name) values ('${admin.userId}', 'revoke', 'Upload Admin', 'Upload test')`);
});

describe("the upload switch", () => {
  it("is off by default, apart from the API, and set only by a deployment administrator", async () => {
    expect(await uploadsEnabled()).toBe(false);
    await expect(
      createToken(t.owner.db, { scopes: ["read", "upload"], projects: [t.projectId] }),
    ).rejects.toMatchObject({ code: "AR254" });
    const refused = await t.owner.db.rpc("set_upload_api_enabled", {
      p_enabled: true,
      p_operator_name: "Not an administrator",
    });
    expect(refused.error?.code).toBe("42501");
  });

  it("answers as absent on every upload endpoint while off, whatever the token", async () => {
    await setUploads(true);
    const token = await createToken(t.owner.db, {
      scopes: ["read", "upload"],
      projects: [t.projectId],
    });
    const opened = await json<Opened>(
      api("POST", `/projects/${t.projectId}/uploads`, token, {
        files: [{ path: "a.pdf", size: 3, sha256: sha(new Uint8Array([1, 2, 3])) }],
      }),
    );
    await setUploads(false);
    const base = `/projects/${t.projectId}/uploads`;
    const batch = `${base}/${opened.batch_id}`;
    for (const [method, path, body] of [
      ["POST", base, { files: [] }],
      ["PUT", `${batch}/files/0/parts/0`, new Uint8Array([1, 2, 3])],
      ["POST", `${batch}/files/0/close`, {}],
      ["POST", `${batch}/advance`, {}],
      ["GET", batch, undefined],
    ] as const) {
      const r = await api(method, path, token, body);
      expect({ method, path, status: r.status, body: await r.json() }).toEqual({
        method,
        path,
        status: 404,
        body: { error: "not_found" },
      });
    }
    // The OpenAPI document lists none of them.
    const doc = await json<{ paths: Record<string, unknown> }>(api("GET", "/openapi.json", token));
    expect(Object.keys(doc.paths).filter((p) => p.includes("/uploads"))).toEqual([]);
    // The database refuses the token's session on its own, every write and the part's name.
    const db = await sessionOf(token);
    const id = opened.batch_id;
    const direct = [
      await db.rpc("open_upload_batch", {
        p_project_id: t.projectId,
        p_kind: "batch",
        p_files: [{ path: "b.pdf", size: 1, sha256: "0".repeat(64) }],
      }),
      await db.rpc("upload_part_expected", {
        p_batch_id: id,
        p_ordinal: 0,
        p_part_no: 0,
        p_byte_size: 3,
      }),
      await db.rpc("record_upload_part", {
        p_batch_id: id,
        p_ordinal: 0,
        p_part_no: 0,
        p_byte_size: 3,
      }),
      await db.rpc("close_upload_file", {
        p_batch_id: id,
        p_ordinal: 0,
        p_received_sha256: "0".repeat(64),
      }),
      await db.rpc("stage_upload_slice", { p_batch_id: id, p_ordinals: [0], p_files: [] }),
      await db.rpc("upload_batch_open", { p_batch_id: id }),
    ];
    expect(direct.map((r) => r.error?.code)).toEqual(Array(direct.length).fill("42501"));
    await setUploads(true);
  });
});

describe("the tokens that upload", () => {
  it("name their projects and last 30 days at most", async () => {
    await expect(
      createToken(t.owner.db, { scopes: ["read", "upload"], projects: null }),
    ).rejects.toMatchObject({ code: "AR247" });
    await expect(
      createToken(t.owner.db, { scopes: ["read", "upload"], projects: [t.projectId], days: 31 }),
    ).rejects.toMatchObject({ code: "22023" });
  });

  it("refuses a token without `upload`, without the project, or past its expiry", async () => {
    const files = { files: [{ path: "a.pdf", size: 1, sha256: "1".repeat(64) }] };
    const reader = await createToken(t.owner.db, { projects: [t.projectId] });
    expect((await api("POST", `/projects/${t.projectId}/uploads`, reader, files)).status).toBe(403);
    const { id: other } = (
      await t.owner.db.from("project").insert({ name: "Another" }).select("id").single()
    ).data as { id: string };
    const elsewhere = await createToken(t.owner.db, {
      scopes: ["read", "upload"],
      projects: [other],
    });
    expect((await api("POST", `/projects/${t.projectId}/uploads`, elsewhere, files)).status).toBe(
      403,
    );
    const expired = expiredToken(t.owner.userId, t.projectId);
    expect((await api("POST", `/projects/${t.projectId}/uploads`, expired, files)).status).toBe(
      401,
    );
    // A read token's session gains no write of a batch in the database either.
    const db = await sessionOf(reader);
    const direct = await db.rpc("open_upload_batch", {
      p_project_id: t.projectId,
      p_kind: "batch",
      p_files: files.files,
    });
    expect(direct.error?.code).toBe("42501");
  });
});

describe("a push through the API", () => {
  it("stages the files for a person to confirm, and the API session can confirm nothing", async () => {
    const token = await createToken(t.owner.db, {
      scopes: ["read", "upload"],
      projects: [t.projectId],
    });
    const big = await pdf(["Notice de fonctionnement fabriquee.", "x".repeat(10)]);
    const padded = new Uint8Array(PART_BYTES + 100);
    padded.set(big);
    const files = [
      { path: "Dossier/CCTP lot CVC.pdf", bytes: await pdf(["CCTP lot CVC fabrique."]) },
      { path: "Dossier/Plans/Plan RDC.pdf", bytes: await pdf(["Plan RDC fabrique."]) },
      { path: "Dossier/Archive.zip", bytes: await dropZip() },
      { path: "Dossier/Gros.bin", bytes: padded },
    ];
    const before = (await stagedRows(t.owner.db, t.projectId)).length;
    const { batchId, report } = await push(token, t.projectId, files);
    expect(report).toMatchObject({
      declared_files: 4,
      received: 4,
      staged: 4,
      intake_rows: 4,
      complete: true,
      gaps: [],
    });
    // The archive is not unpacked through the API: one row, unreadable.
    expect(report.unreadable).toBeGreaterThanOrEqual(1);
    const rows = (await stagedRows(t.owner.db, t.projectId)).filter((r) => r.batch_id === batchId);
    expect(rows).toHaveLength(4);
    expect(rows.find((r) => r.path.endsWith(".zip"))?.read_error).toBe("unsupportedFormat");
    expect((await stagedRows(t.owner.db, t.projectId)).length).toBe(before + 4);
    // The batch records the token that opened it.
    expect(
      ownerSql(`select api_token_id is not null from public.upload_batch where id = '${batchId}'`),
    ).toBe("t");

    // Confirmation refuses the API session: nothing enters the contract baseline.
    const documents = () =>
      ownerSql(`select count(*) from public.document where project_id = '${t.projectId}'`);
    const held = documents();
    const db = await sessionOf(token);
    const confirmed = await confirmIntake(db, {
      projectId: t.projectId,
      items: rows.slice(0, 2).map((r) => ({ id: r.id, kind: "drawing" as const })),
    }).catch((failure: Error) => failure);
    // Refused by the database before anything is read: the API session may write no document.
    if (Array.isArray(confirmed)) expect(confirmed.filter((o) => o.ok)).toEqual([]);
    else expect(confirmed.message).toMatch(/API session|42501|permission/i);
    expect(documents()).toBe(held);
    // Nor may it write anything else its person may write on the screens.
    const write = await db.rpc("create_work_package", {
      p_project_id: t.projectId,
      p_code: "Z",
      p_name: "Lot Z",
      p_trade: "hvac",
    });
    expect(write.error?.code).toBe("42501");
    // The screen's own drop is out of the API's reach.
    const drop = await db.rpc("open_upload_batch", {
      p_project_id: t.projectId,
      p_kind: "drop",
      p_files: [{ path: "c.pdf", size: 1, sha256: "2".repeat(64) }],
    });
    expect(drop.error?.code).toBe("42501");
    // The person confirms on the screen, as for a drop.
    const outcomes = await confirmIntake(t.owner.db, {
      projectId: t.projectId,
      items: rows
        .filter((r) => r.path.endsWith(".pdf"))
        .map((r) => ({ id: r.id, kind: "drawing" as const })),
    });
    expect(outcomes.filter((o) => !o.ok)).toEqual([]);
  }, 120_000);

  it("resumes the same manifest and sends nothing twice", async () => {
    const token = await createToken(t.owner.db, {
      scopes: ["read", "upload"],
      projects: [t.projectId],
    });
    const bytes = new Uint8Array(PART_BYTES * 2 + 7).fill(7);
    const manifest = {
      files: [{ path: "Reprise/Long.bin", size: bytes.length, sha256: sha(bytes) }],
    };
    const base = `/projects/${t.projectId}/uploads`;
    const first = await json<Opened>(api("POST", base, token, manifest));
    await json(
      api("PUT", `${base}/${first.batch_id}/files/0/parts/0`, token, bytes.subarray(0, PART_BYTES)),
    );
    const again = await json<Opened>(api("POST", base, token, manifest));
    expect(again).toMatchObject({ batch_id: first.batch_id, resumed: true });
    expect(again.files[0]?.received).toEqual([0]);
    // A part of the wrong size, a part that does not exist, a file closed too early.
    expect(
      (await api("PUT", `${base}/${first.batch_id}/files/0/parts/1`, token, new Uint8Array(5)))
        .status,
    ).toBe(409);
    expect(
      (await api("PUT", `${base}/${first.batch_id}/files/0/parts/3`, token, new Uint8Array(5)))
        .status,
    ).toBe(409);
    const early = await api("POST", `${base}/${first.batch_id}/files/0/close`, token, {});
    expect({ status: early.status, body: await early.json() }).toEqual({
      status: 409,
      body: { error: "parts_missing" },
    });
    // Another project in the path, or another person's batch: absent.
    expect(
      (await api("GET", `/projects/${t.projectId}/uploads/${crypto.randomUUID()}`, token)).status,
    ).toBe(404);
    const stranger = await createToken(t.checker.db, {
      scopes: ["read", "upload"],
      projects: [t.projectId],
    });
    expect((await api("GET", `${base}/${first.batch_id}`, stranger)).status).toBe(404);
  });
});

describe("the gaps of a batch", () => {
  it("are shown to whoever confirms it, with the token that sent it", async () => {
    const token = await createToken(t.owner.db, {
      scopes: ["read", "upload"],
      projects: [t.projectId],
    });
    const good = await pdf(["Note fabriquee recue."]);
    const declared = await pdf(["Note fabriquee declaree."]);
    const base = `/projects/${t.projectId}/uploads`;
    const opened = await json<Opened>(
      api("POST", base, token, {
        files: [
          { path: "Lot/Recue.pdf", size: good.length, sha256: sha(good) },
          // Declared with the hash of other bytes of the same size: refused at closing.
          {
            path: "Lot/Alteree.pdf",
            size: declared.length,
            sha256: sha(declared),
          },
        ],
      }),
    );
    const altered = new Uint8Array(declared);
    altered[altered.length - 1] = (altered[altered.length - 1] ?? 0) ^ 1;
    for (const [ordinal, bytes] of [
      [0, good],
      [1, altered],
    ] as const) {
      await json(api("PUT", `${base}/${opened.batch_id}/files/${ordinal}/parts/0`, token, bytes));
      await json(api("POST", `${base}/${opened.batch_id}/files/${ordinal}/close`, token, {}));
    }
    const report = await json<{ complete: boolean; gaps: unknown[] }>(
      api("POST", `${base}/${opened.batch_id}/advance`, token, {}),
    );
    expect(report).toMatchObject({
      complete: true,
      gaps: [{ ordinal: 1, path: "Lot/Alteree.pdf", reason: "hash_mismatch" }],
    });
    // Another member with full access, who confirms on the screen, reads the same gap.
    for (const who of [t.owner.db, t.checker.db]) {
      const { data, error } = await who
        .rpc("upload_batch_summary", { p_batch_id: opened.batch_id })
        .maybeSingle();
      if (error) throw error;
      expect(data).toMatchObject({
        kind: "batch",
        declared_files: 2,
        staged: 1,
        complete: true,
        token_name: "Test token",
        gaps: [{ ordinal: 1, path: "Lot/Alteree.pdf", reason: "hashMismatch" }],
      });
    }
    // A design office scoped to a work package reads no summary.
    const hidden = await t.do1.db
      .rpc("upload_batch_summary", { p_batch_id: opened.batch_id })
      .maybeSingle();
    expect(hidden.data).toBeNull();
  });
});

describe("a design office's token", () => {
  it("cannot stage into the contract baseline intake", async () => {
    const token = await createToken(t.do1.db, {
      scopes: ["read", "upload"],
      projects: [t.projectId],
    });
    const r = await api("POST", `/projects/${t.projectId}/uploads`, token, {
      files: [{ path: "Note de calcul.pdf", size: 1, sha256: "3".repeat(64) }],
    });
    expect(r.status).toBe(403);
    // Its session, straight to the database, opens nothing either.
    const direct = await (await sessionOf(token)).rpc("open_upload_batch", {
      p_project_id: t.projectId,
      p_kind: "batch",
      p_files: [{ path: "Note.pdf", size: 1, sha256: "3".repeat(64) }],
    });
    expect(direct.error?.code).toBe("42501");
    expect(
      ownerSql(`select count(*) from public.upload_batch b join public.api_token k
        on k.id = b.api_token_id where k.user_id = '${t.do1.userId}'`),
    ).toBe("0");
  });
});

describe("the tender file", () => {
  it("stays out of an upload token's reach", async () => {
    ownerSql(`insert into public.tender_piece (project_id, kind, file_name, sha256, storage_path,
      created_by) values ('${t.projectId}', 'pricing_study', 'tender.pdf', repeat('b', 64),
      '${t.projectId}/${"b".repeat(64)}', '${t.owner.userId}')`);
    const token = await createToken(t.owner.db, {
      scopes: ["read", "upload"],
      projects: [t.projectId],
    });
    const db = await sessionOf(token);
    const read = await db.from("tender_piece").select("id");
    expect(read.error?.code === "42501" || read.data?.length === 0).toBe(true);
    expect((await t.owner.db.from("tender_piece").select("id")).data?.length).toBeGreaterThan(0);
    expect((await api("GET", `/projects/${t.projectId}/tender`, token)).status).toBe(404);
    // A file with the tender piece's SHA-256 is not answered as one the project holds.
    const opened = await json<Opened>(
      api("POST", `/projects/${t.projectId}/uploads`, token, {
        files: [{ path: "Offre.pdf", size: 10, sha256: "b".repeat(64) }],
      }),
    );
    expect(opened.files[0]?.skip).toBeNull();
  });
});
