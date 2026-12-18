import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { handleApi } from "@/lib/api/router.server";
import type { Database } from "@/lib/database.types";
import { SimulatedModel } from "@/lib/llm";
import { depositSent } from "@/lib/office/deposit-sent.server";
import { supabasePublishableKey, supabaseUrl } from "@/lib/supabase-config";
import {
  examineTenderUploads,
  importTenderUploads,
  type TenderDecision,
  tenderUploadsWaiting,
} from "@/lib/tender/import.server";
import { partRange } from "@/lib/upload/limits";
import { parseManifest, push } from "../../api-client/push";
import { type AccessProject, accessProject } from "./access-setup";
import { apiOn, checked, createToken, deps, signer } from "./api-setup";
import { anonClient, type Db, newUser, ownerSql } from "./helpers";
import { pdf } from "./intake-fixtures";
import { must, newEntry } from "./register-setup";

// R137 (Done when): with any of the three switches off, every tender upload endpoint answers as
// absent; a token without `tender_upload`, without the project, or of a person who does not write
// the tender file is refused; an `upload` token cannot open a tender batch and a `tender_upload`
// token cannot open a contract or deposit batch; an API session still reads no tender table; a
// tender batch is invisible to the import screen and to another member; a file sent becomes a
// piece only once its sender confirms it.
// R138 (Done when): a file sent for an entry the person does not deposit on, or not awaiting an
// index, is refused at opening; nothing is deposited before the person's action; the deposit
// records the index as the screen does, with the bytes sent.
// The switches are one row each for the whole database: this file runs by itself
// (vitest.config.ts, SETTING). Every file is fabricated.

let t: AccessProject;
let admin: Awaited<ReturnType<typeof newUser>>;
/** Full access, administrator of the project: writes the tender file without being named. */
let writer: Awaited<ReturnType<typeof newUser>>;
let off: () => Promise<void>;
let entry: string;
let entryB: string;
let ours: string;

const enabled = async (fn: "upload_api_enabled" | "tender_upload_api_enabled") => {
  const { data, error } = await anonClient().rpc(fn);
  if (error) throw error;
  return data === true;
};
const withUploads = {
  ...deps,
  uploadsEnabled: () => enabled("upload_api_enabled"),
  tenderUploadsEnabled: () => enabled("tender_upload_api_enabled"),
  model: async () => new SimulatedModel(),
};

async function setSwitch(
  fn: "set_upload_api_enabled" | "set_tender_upload_api_enabled",
  on: boolean,
) {
  const { error } = await admin.db.rpc(fn, { p_enabled: on, p_operator_name: "Targets test" });
  if (error) throw error;
}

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
  files: { ordinal: number; parts: number; received: number[]; skip: string | null }[];
};
type Report = { complete: boolean; received: number; known: number; staged: number };

type Sent = { path: string; bytes: Uint8Array; deposit?: Record<string, unknown> };

/** Sends files as the push client does on a target nothing classifies: open, parts, close, report. */
async function send(token: string, segment: "tender-uploads" | "deposits", files: Sent[]) {
  const base = `/projects/${t.projectId}/${segment}`;
  const opened = await json<Opened>(
    api("POST", base, token, {
      files: files.map((f) => ({
        path: f.path,
        size: f.bytes.length,
        sha256: sha(f.bytes),
        ...(f.deposit ? { deposit: f.deposit } : {}),
      })),
    }),
  );
  for (const f of opened.files) {
    if (f.skip) continue;
    const bytes = files[f.ordinal]?.bytes ?? new Uint8Array();
    for (let n = 0; n < f.parts; n++) {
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
  const report = await json<Report>(api("GET", `${base}/${opened.batch_id}`, token));
  return { batchId: opened.batch_id, opened, report };
}

const tenderPieces = () =>
  Number(ownerSql(`select count(*) from public.tender_piece where project_id = '${t.projectId}'`));

beforeAll(async () => {
  [t, admin, writer] = await Promise.all([accessProject(), newUser(), newUser()]);
  ownerSql(`insert into public.deployment_admin_grant (user_id, action, display_name,
    granted_by_name) values ('${admin.userId}', 'grant', 'Targets Admin', 'Targets test')`);
  await must(
    t.owner.db.rpc("add_party_member", { p_party_id: t.parties.internal, p_email: writer.email }),
  );
  await must(
    t.owner.db.rpc("grant_role", {
      p_project_id: t.projectId,
      p_email: writer.email,
      p_role: "administrator",
    }),
  );
  // R12: the design office X (do1, work package A) produces `entry`; Y (do2, B) produces `entryB`;
  // `ours` is the contractor's own.
  entry = await newEntry(t.owner.db, t.projectId, "NDC-API-A", { work_package_id: t.wp.A });
  entryB = await newEntry(t.owner.db, t.projectId, "NDC-API-B", { work_package_id: t.wp.B });
  ours = await newEntry(t.owner.db, t.projectId, "NDC-API-US", { work_package_id: t.wp.A });
  await must(
    t.owner.db.rpc("assign_register_entry", { p_entry_id: entry, p_party_id: t.parties.X }),
  );
  await must(
    t.owner.db.rpc("assign_register_entry", { p_entry_id: entryB, p_party_id: t.parties.Y }),
  );
  off = await apiOn();
}, 300_000);

afterAll(async () => {
  await setSwitch("set_tender_upload_api_enabled", false);
  await setSwitch("set_upload_api_enabled", false);
  await off();
  ownerSql(`insert into public.deployment_admin_grant (user_id, action, display_name,
    granted_by_name) values ('${admin.userId}', 'revoke', 'Targets Admin', 'Targets test')`);
});

describe("the tender uploads switch", () => {
  it("is off by default, apart from uploads, and set only by a deployment administrator", async () => {
    expect(await enabled("tender_upload_api_enabled")).toBe(false);
    await setSwitch("set_upload_api_enabled", true);
    await expect(
      createToken(t.owner.db, { scopes: ["read", "tender_upload"], projects: [t.projectId] }),
    ).rejects.toMatchObject({ code: "AR259" });
    const refused = await t.owner.db.rpc("set_tender_upload_api_enabled", {
      p_enabled: true,
      p_operator_name: "Not an administrator",
    });
    expect(refused.error?.code).toBe("42501");
    // An `upload` token never implies the tender scope.
    const upload = await createToken(t.owner.db, {
      scopes: ["read", "upload"],
      projects: [t.projectId],
    });
    expect(
      (await api("POST", `/projects/${t.projectId}/tender-uploads`, upload, { files: [] })).status,
    ).toBe(404);
  });

  it("answers as absent on every tender endpoint while any of the three switches is off", async () => {
    await setSwitch("set_tender_upload_api_enabled", true);
    const token = await createToken(t.owner.db, {
      scopes: ["read", "tender_upload"],
      projects: [t.projectId],
    });
    const bytes = await pdf(["Absent (fixture)"]);
    const { batchId } = await send(token, "tender-uploads", [{ path: "Absent.pdf", bytes }]);
    const base = `/projects/${t.projectId}/tender-uploads`;
    const calls = [
      ["POST", base, { files: [{ path: "x.pdf", size: 1, sha256: "1".repeat(64) }] }],
      ["PUT", `${base}/${batchId}/files/0/parts/0`, bytes],
      ["POST", `${base}/${batchId}/files/0/close`, {}],
      ["GET", `${base}/${batchId}`, undefined],
    ] as const;
    const doc = async () =>
      Object.keys(
        (await json<{ paths: Record<string, unknown> }>(api("GET", "/openapi.json", token))).paths,
      ).filter((p) => p.includes("/tender-uploads"));
    expect((await doc()).length).toBeGreaterThan(0);
    for (const fn of ["set_tender_upload_api_enabled", "set_upload_api_enabled"] as const) {
      await setSwitch(fn, false);
      for (const [method, path, body] of calls) {
        const r = await api(method, path, token, body);
        expect({ fn, method, path, status: r.status }).toEqual({ fn, method, path, status: 404 });
      }
      expect(await doc()).toEqual([]);
      // The database refuses the token's session on its own too.
      const db = await sessionOf(token);
      const direct = await db.rpc("open_upload_batch", {
        p_project_id: t.projectId,
        p_kind: "batch",
        p_files: [{ path: "y.pdf", size: 1, sha256: "2".repeat(64) }],
        p_target: "tender",
      });
      expect(direct.error?.code).toBe("42501");
      await setSwitch(fn, true);
    }
  });
});

describe("a tender_upload token", () => {
  it("names its projects, lasts 30 days at most, and opens neither a contract nor a deposit batch", async () => {
    await expect(
      createToken(t.owner.db, { scopes: ["read", "tender_upload"], projects: null }),
    ).rejects.toMatchObject({ code: "AR247" });
    await expect(
      createToken(t.owner.db, {
        scopes: ["read", "tender_upload"],
        projects: [t.projectId],
        days: 31,
      }),
    ).rejects.toBeTruthy();
    const token = await createToken(t.owner.db, {
      scopes: ["read", "tender_upload"],
      projects: [t.projectId],
    });
    const file = { path: "a.pdf", size: 1, sha256: "4".repeat(64) };
    expect(
      (await api("POST", `/projects/${t.projectId}/uploads`, token, { files: [file] })).status,
    ).toBe(403);
    expect(
      (
        await api("POST", `/projects/${t.projectId}/deposits`, token, {
          files: [{ ...file, deposit: { entry_id: entry, index: "A" } }],
        })
      ).status,
    ).toBe(403);
    // Another project it does not name.
    const other = await must(
      t.owner.db.from("project").insert({ name: "Not named" }).select("id").single(),
    );
    expect(
      (await api("POST", `/projects/${other.id}/tender-uploads`, token, { files: [file] })).status,
    ).toBe(403);
  });

  it("is refused for a person who does not write the tender file, at every write", async () => {
    // A full member who reads no tender file: the token is made, every write is refused.
    const checker = await createToken(t.checker.db, {
      scopes: ["read", "tender_upload"],
      projects: [t.projectId],
    });
    const file = { path: "b.pdf", size: 3, sha256: sha(new Uint8Array([1, 2, 3])) };
    expect(
      (await api("POST", `/projects/${t.projectId}/tender-uploads`, checker, { files: [file] }))
        .status,
    ).toBe(403);
    // A writer who stops writing it mid-batch: the next part is refused.
    const token = await createToken(writer.db, {
      scopes: ["read", "tender_upload"],
      projects: [t.projectId],
    });
    const opened = await json<Opened>(
      api("POST", `/projects/${t.projectId}/tender-uploads`, token, { files: [file] }),
    );
    const revoked = await t.owner.db.rpc("revoke_role", {
      p_project_id: t.projectId,
      p_user_id: writer.userId,
      p_role: "administrator",
    });
    if (revoked.error) throw revoked.error;
    const part = await api(
      "PUT",
      `/projects/${t.projectId}/tender-uploads/${opened.batch_id}/files/0/parts/0`,
      token,
      new Uint8Array([1, 2, 3]),
    );
    // Its batch is no longer one it may write: refused, as absent.
    expect([403, 404]).toContain(part.status);
    expect(
      ownerSql(`select count(*) from public.upload_part where batch_id = '${opened.batch_id}'`),
    ).toBe("0");
    await must(
      t.owner.db.rpc("grant_role", {
        p_project_id: t.projectId,
        p_email: writer.email,
        p_role: "administrator",
      }),
    );
  });

  it("takes no hint and no archive", async () => {
    const token = await createToken(t.owner.db, {
      scopes: ["read", "tender_upload"],
      projects: [t.projectId],
    });
    const base = `/projects/${t.projectId}/tender-uploads`;
    const file = { path: "c.pdf", size: 1, sha256: "5".repeat(64) };
    expect(
      (await api("POST", base, token, { files: [{ ...file, hint: { kind: "x" } }] })).status,
    ).toBe(400);
    expect(
      (await api("POST", base, token, { files: [{ ...file, path: "Offre.zip" }] })).status,
    ).toBe(400);
    const direct = await (await sessionOf(token)).rpc("open_upload_batch", {
      p_project_id: t.projectId,
      p_kind: "batch",
      p_files: [{ ...file, path: "Offre.zip" }],
      p_target: "tender",
    });
    expect(direct.error?.code).toBe("22023");
  });
});

describe("tender pieces sent through the API", () => {
  let files: Sent[];
  let token: string;
  let sent: string;

  it("stay out of every other reach until the sender confirms them", async () => {
    files = [
      {
        path: "Etude/Etude de prix CVC.pdf",
        bytes: await pdf(["Etude de prix CVC (fixture)", "Article 2.1 gaines"]),
      },
      {
        path: "Devis/Devis CTA.pdf",
        bytes: await pdf(["Devis FAB-3001 (fixture)", "Centrale double flux"]),
      },
    ];
    token = await createToken(t.owner.db, {
      scopes: ["read", "tender_upload"],
      projects: [t.projectId],
    });
    const before = tenderPieces();
    const { batchId, report } = await send(token, "tender-uploads", files);
    sent = batchId;
    expect(report).toMatchObject({ complete: true, received: 2, known: 0, staged: 0 });
    expect(tenderPieces()).toBe(before);

    // The API session reads no tender table, nor what it sent.
    const db = await sessionOf(token);
    for (const table of ["tender_piece", "tender_fragment", "tender_reader"] as const) {
      const read = await db.from(table).select("project_id");
      expect(read.error?.code === "42501" || read.data?.length === 0).toBe(true);
    }
    expect(
      (await db.rpc("tender_uploads_waiting", { p_project_id: t.projectId })).error?.code,
    ).toBe("42501");
    // The import screen and another member see nothing of the batch.
    for (const who of [t.owner.db, t.checker.db, writer.db]) {
      const summary = await who.rpc("upload_batch_summary", { p_batch_id: batchId }).maybeSingle();
      expect(summary.data).toBeNull();
    }
    for (const who of [t.checker.db, t.do1.db]) {
      const rows = await who.from("upload_file").select("path").eq("batch_id", batchId);
      expect(rows.data ?? []).toEqual([]);
    }
    // Another writer of the tender file does not see it; a non-writer is refused.
    expect(await tenderUploadsWaiting(writer.db, t.projectId)).toEqual([]);
    expect(await tenderUploadsWaiting(t.checker.db, t.projectId)).toBeNull();
    const waiting = (await tenderUploadsWaiting(t.owner.db, t.projectId))?.filter(
      (w) => w.batchId === batchId,
    );
    expect(waiting?.map((w) => w.path).sort()).toEqual(files.map((f) => f.path).sort());
    expect(waiting?.every((w) => w.tokenName === "Test token")).toBe(true);
  });

  it("become pieces once the sender examines and imports them, and are then known", async () => {
    const waiting = ((await tenderUploadsWaiting(t.owner.db, t.projectId)) ?? []).filter(
      (w) => w.batchId === sent,
    );
    const picked = waiting.map((w) => ({ batchId: w.batchId, ordinal: w.ordinal }));
    // Another writer cannot examine or import the sender's files.
    expect(await examineTenderUploads(writer.db, t.projectId, picked)).toMatchObject({ ok: false });
    const examined = await examineTenderUploads(t.owner.db, t.projectId, picked);
    if (!examined.ok) throw new Error(examined.error);
    expect(examined.files).toHaveLength(2);
    const decisions: TenderDecision[] = examined.files.map((f) => ({
      sha256: f.sha256,
      kind: f.proposal.kind ?? "other",
      kindLabel: f.proposal.kind ? null : "Divers",
      standing: "internal",
      pieceKind: f.proposal.pieceKind,
      index: null,
      workPackageIds: [],
      rows: null,
    }));
    const before = tenderPieces();
    const imported = await importTenderUploads(t.owner.db, t.projectId, picked, decisions);
    if (!imported.ok) throw new Error(imported.error);
    expect(imported.outcomes.filter((o) => !o.ok)).toEqual([]);
    expect(tenderPieces()).toBe(before + 2);
    expect(
      (await tenderUploadsWaiting(t.owner.db, t.projectId))?.filter((w) => w.batchId === sent),
    ).toEqual([]);
    // The same bytes again are answered `known`, and nothing else of the tender file.
    const again = await send(token, "tender-uploads", files);
    expect(again.opened.files.map((f) => f.skip)).toEqual(["known", "known"]);
  });

  it("are examined one at a time when two of them carry the same path", async () => {
    const path = "Etude/Estimation.pdf";
    const first = await send(token, "tender-uploads", [
      { path, bytes: await pdf(["Estimation (fixture)", "Version A"]) },
    ]);
    const second = await send(token, "tender-uploads", [
      { path, bytes: await pdf(["Estimation (fixture)", "Version B"]) },
    ]);
    const picked = ((await tenderUploadsWaiting(t.owner.db, t.projectId)) ?? [])
      .filter((w) => w.batchId === first.batchId || w.batchId === second.batchId)
      .map((w) => ({ batchId: w.batchId, ordinal: w.ordinal }));
    expect(picked).toHaveLength(2);
    expect(await examineTenderUploads(t.owner.db, t.projectId, picked)).toEqual({
      ok: false,
      error: "samePathTwice",
    });
    for (const one of picked) {
      const examined = await examineTenderUploads(t.owner.db, t.projectId, [one]);
      expect(examined.ok && examined.files.map((f) => f.path)).toEqual([path]);
    }
  });
});

describe("a design office's deposits sent through the API", () => {
  let token: string;
  let bytes: Uint8Array;

  it("are refused for an entry the office does not deposit on, and by our own accounts", async () => {
    token = await createToken(t.do1.db, { scopes: ["read", "upload"], projects: [t.projectId] });
    bytes = await pdf(["Note de calcul indice A (fixture)", "Debit 1 200 m3/h"]);
    const base = `/projects/${t.projectId}/deposits`;
    const file = (entryId: string) => ({
      path: "Note A.pdf",
      size: bytes.length,
      sha256: sha(bytes),
      deposit: { entry_id: entryId, index: "A" },
    });
    for (const other of [entryB, ours])
      expect((await api("POST", base, token, { files: [file(other)] })).status).toBe(403);
    // The owner, internal, deposits nothing of the office's; a manifest without deposit, a hint
    // or an archive is malformed.
    const owner = await createToken(t.owner.db, {
      scopes: ["read", "upload"],
      projects: [t.projectId],
    });
    expect((await api("POST", base, owner, { files: [file(entry)] })).status).toBe(403);
    const { deposit: _, ...bare } = file(entry);
    expect((await api("POST", base, token, { files: [bare] })).status).toBe(400);
    expect(
      (await api("POST", base, token, { files: [{ ...file(entry), hint: { a: "b" } }] })).status,
    ).toBe(400);
    expect(
      (await api("POST", base, token, { files: [{ ...file(entry), path: "Notes.zip" }] })).status,
    ).toBe(400);
    // Two files for the same entry and index.
    expect(
      (
        await api("POST", base, token, {
          files: [file(entry), { ...file(entry), path: "Autre.pdf" }],
        })
      ).status,
    ).toBe(400);
  });

  it("deposit nothing until the person deposits each file on the office screen", async () => {
    const { batchId, report } = await send(token, "deposits", [
      { path: "Notes/Note A.pdf", bytes, deposit: { entry_id: entry, index: "A" } },
    ]);
    expect(report).toMatchObject({ complete: true, received: 1, staged: 0 });
    const files = () =>
      Number(ownerSql(`select count(*) from public.index_file where entry_id = '${entry}'`));
    expect(files()).toBe(0);
    // Waiting for its sender only, under its entry.
    const waiting = await must(t.do1.db.rpc("deposits_waiting", { p_project_id: t.projectId }));
    expect(waiting.map((w) => [w.entry_id, w.index_label, w.path])).toEqual([
      [entry, "A", "Notes/Note A.pdf"],
    ]);
    expect(
      (await t.do2.db.rpc("deposits_waiting", { p_project_id: t.projectId })).data ?? [],
    ).toEqual([]);
    expect(
      (await t.owner.db.rpc("deposits_waiting", { p_project_id: t.projectId })).data ?? [],
    ).toEqual([]);
    // The API session deposits nothing itself, nor does another account.
    const db = await sessionOf(token);
    expect(
      (await db.rpc("deposit_uploaded_file", { p_batch_id: batchId, p_ordinal: 0 })).error?.code,
    ).toBe("42501");
    expect(await depositSent(t.do2.db, t.do2.userId, t.projectId, batchId, 0)).toEqual({
      ok: false,
      error: "wrongStage",
    });
    expect(files()).toBe(0);

    // The person deposits it: R12's deposit, with the bytes sent.
    expect(await depositSent(t.do1.db, t.do1.userId, t.projectId, batchId, 0)).toEqual({
      ok: true,
    });
    expect(
      ownerSql(`select index_label || ' ' || sha256 || ' ' || byte_size from public.index_file
        where entry_id = '${entry}'`),
    ).toBe(`A ${sha(bytes)} ${bytes.length}`);
    expect(
      ownerSql(`select string_agg(kind::text || ' ' || index_label, ',') from public.register_index_event
        where entry_id = '${entry}'`),
    ).toBe("drafted A");
    expect(
      (await t.do1.db.rpc("deposits_waiting", { p_project_id: t.projectId })).data ?? [],
    ).toEqual([]);
    expect((await depositSent(t.do1.db, t.do1.userId, t.projectId, batchId, 0)).ok).toBe(false);
  });

  it("are refused at opening once the entry no longer awaits an index", async () => {
    const r = await api("POST", `/projects/${t.projectId}/deposits`, token, {
      files: [
        {
          path: "Note B.pdf",
          size: 3,
          sha256: sha(new Uint8Array([7, 8, 9])),
          deposit: { entry_id: entry, index: "B" },
        },
      ],
    });
    expect(r.status).toBe(409);
    expect(await r.json()).toEqual({ error: "not_awaiting_index" });
  });
});

describe("the files waiting on the office screen", () => {
  it("are listed within the time of a request with 3,000 of them for one entry", async () => {
    // A batch as the API leaves it, written by hand: 3,000 files received for `entry`, each under
    // another index, none deposited. The right to read the entry is asked once, not per file.
    const batch = ownerSql(`set session_replication_role = replica;
      with b as (insert into public.upload_batch (project_id, kind, created_by, manifest_sha256,
          declared_files, declared_bytes, part_bytes, api_token_id, target)
        select '${t.projectId}', 'batch', '${t.do1.userId}', repeat('c', 64), 3000, 3000, 8388608,
          (select id from public.api_token where user_id = '${t.do1.userId}' limit 1), 'deposit'
        returning id),
      f as (insert into public.upload_file (project_id, batch_id, ordinal, path, byte_size, sha256,
          entry_id, index_label)
        select '${t.projectId}', b.id, g, 'Note ' || g || '.pdf', 1, md5(g::text) || md5(g::text),
          '${entry}', 'X' || g from b, generate_series(0, 2999) g returning batch_id, ordinal)
      insert into public.upload_file_end (project_id, batch_id, ordinal, received_sha256)
        select '${t.projectId}', f.batch_id, f.ordinal, repeat('d', 64) from f;
      select id from public.upload_batch where manifest_sha256 = repeat('c', 64)
        and project_id = '${t.projectId}';`)
      .trim()
      .split("\n")
      .pop();
    try {
      const started = Date.now();
      const rows: unknown[] = [];
      for (let from = 0; ; from += 1000) {
        const page = await must(
          t.do1.db.rpc("deposits_waiting", { p_project_id: t.projectId }).range(from, from + 999),
        );
        rows.push(...page);
        if (page.length < 1000) break;
      }
      expect(rows.length).toBeGreaterThanOrEqual(3000);
      // Three pages under authenticated's 8 s statement timeout each, with room to spare.
      expect(Date.now() - started).toBeLessThan(6000);
      const one = await must(
        t.do1.db.rpc("deposits_waiting", {
          p_project_id: t.projectId,
          p_batch_id: batch ?? "",
          p_ordinal: 7,
        }),
      );
      expect(one.map((r) => r.index_label)).toEqual(["X7"]);
    } finally {
      ownerSql(`set session_replication_role = replica;
        delete from public.upload_file_end where batch_id = '${batch}';
        delete from public.upload_file where batch_id = '${batch}';
        delete from public.upload_batch where id = '${batch}';`);
    }
  });
});

describe("the push client, to the tender file or a design office's deposits", () => {
  /** The deployment as the client's `fetch` reaches it. */
  const send = (async (url: string | URL | Request, init?: RequestInit) => {
    const request = new Request(url, init);
    const path = new URL(request.url);
    return checked(
      `${path.pathname.replace(/^\/api\/v1/, "")}${path.search}`,
      request.method,
      await handleApi(request, withUploads),
    );
  }) as typeof fetch;
  const quiet = { fetch: send, log: () => {}, sleep: async () => {} };
  let folder: string;

  beforeAll(async () => {
    folder = await mkdtemp(join(tmpdir(), "axr-targets-"));
  });
  afterAll(() => rm(folder, { recursive: true, force: true }));

  it("reads a deposit in a manifest, and refuses a hint or an archive off the import screen", async () => {
    expect(
      parseManifest(
        `{"files":[{"path":"n.pdf","deposit":{"entry_id":"${entryB}","index":"A","hours":2.5}}]}`,
      ),
    ).toEqual([{ path: "n.pdf", deposit: { entry_id: entryB, index: "A", hours: 2.5 } }]);
    for (const bad of [
      '{"files":[{"path":"n.pdf","deposit":{"entry_id":"x"}}]}',
      '{"files":[{"path":"n.pdf","deposit":{"entry_id":"x","index":"A","price":1}}]}',
    ])
      expect(() => parseManifest(bad)).toThrow(/manifest/);
    const base = {
      server: "http://app",
      projectId: t.projectId,
      root: folder,
      token: "axr_x",
      yes: true,
    };
    await expect(
      push({ ...base, to: "tender", manifest: [{ path: "a.pdf", hint: { kind: "x" } }] }, quiet),
    ).rejects.toThrow(/hint/);
    await expect(
      push({ ...base, to: "deposit", manifest: [{ path: "a.pdf" }] }, quiet),
    ).rejects.toThrow(/deposit/);
    await expect(
      push(
        {
          ...base,
          to: "deposit",
          manifest: [{ path: "a.zip", deposit: { entry_id: entryB, index: "A" } }],
        },
        quiet,
      ),
    ).rejects.toThrow(/archive/);
  });

  it("sends a design office's index for the person to deposit, and a tender piece for its sender to confirm", async () => {
    const dir = join(folder, "push");
    await mkdir(dir);
    await writeFile(
      join(dir, "Note B.pdf"),
      await pdf(["Note de calcul lot B indice A (fixture)"]),
    );
    await writeFile(join(dir, "Offre.pdf"), await pdf(["Memoire technique (fixture)"]));
    const office = await createToken(t.do2.db, {
      scopes: ["read", "upload"],
      projects: [t.projectId],
    });
    const deposited = await push(
      {
        server: "http://app",
        projectId: t.projectId,
        root: dir,
        token: office,
        yes: true,
        to: "deposit",
        manifest: [{ path: "Note B.pdf", deposit: { entry_id: entryB, index: "A" } }],
      },
      quiet,
    );
    expect(deposited?.report).toMatchObject({ complete: true, received: 1, gaps: [] });
    const waiting = await must(t.do2.db.rpc("deposits_waiting", { p_project_id: t.projectId }));
    expect(waiting.map((w) => [w.entry_id, w.index_label, w.path])).toEqual([
      [entryB, "A", "Note B.pdf"],
    ]);

    const tender = await createToken(t.owner.db, {
      scopes: ["read", "tender_upload"],
      projects: [t.projectId],
    });
    const sent = await push(
      {
        server: "http://app",
        projectId: t.projectId,
        root: dir,
        token: tender,
        yes: true,
        to: "tender",
        manifest: [{ path: "Offre.pdf" }],
      },
      quiet,
    );
    expect(sent?.report).toMatchObject({ complete: true, received: 1, gaps: [] });
    expect((await tenderUploadsWaiting(t.owner.db, t.projectId))?.map((w) => w.path)).toContain(
      "Offre.pdf",
    );
  });
});
