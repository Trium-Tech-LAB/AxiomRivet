import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { handleApi } from "@/lib/api/router.server";
import { SimulatedModel } from "@/lib/llm";
import { PART_BYTES, partCount } from "@/lib/upload/limits";
import { isTemporary, listFolder, main, parseManifest, push } from "../../api-client/push";
import { loadDemo } from "../../scripts/demo-load";
import { totp } from "../totp";
import { apiOn, checked, createToken, deps } from "./api-setup";
import { anonClient, newUser, ownerSql, serviceClient } from "./helpers";
import { newProject, pdf, stagedRows } from "./intake-fixtures";

// R128 (Done when): a fabricated folder is pushed, interrupted and resumed with nothing sent
// twice; the example of an agent writing a manifest then running the client works against the
// fabricated demonstration project. The uploads' switch is one row for the whole database: this
// file runs by itself (vitest.config.ts, SETTING). Every file is fabricated.

const uploadsEnabled = async () => {
  const { data, error } = await anonClient().rpc("upload_api_enabled");
  if (error) throw error;
  return data === true;
};

/** The deployment as the client's `fetch` reaches it; counts the parts that reached it. */
function server(failAfterParts = Number.POSITIVE_INFINITY) {
  const seen = { parts: 0 };
  const send = (async (url: string | URL | Request, init?: RequestInit) => {
    const request = new Request(url, init);
    if (request.method === "PUT") {
      // The network goes down after so many parts: nothing more reaches the server.
      if (seen.parts >= failAfterParts) throw new TypeError("fetch failed");
      seen.parts++;
    }
    const path = new URL(request.url);
    return checked(
      `${path.pathname.replace(/^\/api\/v1/, "")}${path.search}`,
      request.method,
      await handleApi(request, {
        ...deps,
        uploadsEnabled,
        model: async () => new SimulatedModel(),
      }),
    );
  }) as typeof fetch;
  return { send, seen };
}

let admin: Awaited<ReturnType<typeof newUser>>;
let off: () => Promise<void>;
let folder: string;

async function setUploads(on: boolean) {
  const { error } = await admin.db.rpc("set_upload_api_enabled", {
    p_enabled: on,
    p_operator_name: "Push test",
  });
  if (error) throw error;
}

beforeAll(async () => {
  admin = await newUser();
  ownerSql(`insert into public.deployment_admin_grant (user_id, action, display_name,
    granted_by_name) values ('${admin.userId}', 'grant', 'Push Admin', 'Push test')`);
  off = await apiOn();
  await setUploads(true);
  folder = await mkdtemp(join(tmpdir(), "axr-push-"));
}, 120_000);

afterAll(async () => {
  await setUploads(false);
  await off();
  ownerSql(`insert into public.deployment_admin_grant (user_id, action, display_name,
    granted_by_name) values ('${admin.userId}', 'revoke', 'Push Admin', 'Push test')`);
  await rm(folder, { recursive: true, force: true });
});

describe("the push client", () => {
  it("leaves out the system's and editors' leftovers only", () => {
    for (const path of [
      ".DS_Store",
      "a/.hidden.pdf",
      "__MACOSX/x.pdf",
      "~$CCTP.docx",
      "Thumbs.db",
      "desktop.ini",
      "plan.pdf.crdownload",
      "note.tmp",
      "note.docx~",
    ])
      expect({ path, temporary: isTemporary(path) }).toEqual({ path, temporary: true });
    for (const path of ["CCTP.pdf", "Plans/R+1.dwg", "DPGF.xlsx", "Notes/tmp plan.pdf"])
      expect({ path, temporary: isTemporary(path) }).toEqual({ path, temporary: false });
  });

  it("reads a manifest of paths and hints only, never a size, a hash or a token", () => {
    expect(parseManifest('{"files":[{"path":"a.pdf","hint":{"kind":"cctp"}}]}')).toEqual([
      { path: "a.pdf", hint: { kind: "cctp" } },
    ]);
    for (const bad of [
      '{"files":[{"path":"a.pdf","sha256":"00"}]}',
      '{"files":[{"path":"a.pdf"}],"token":"axr_x"}',
      '{"files":[]}',
      '{"files":[{"path":"a.pdf","hint":{"kind":3}}]}',
    ])
      expect(() => parseManifest(bad)).toThrow(/manifest/);
  });

  it("sends nothing before the person agrees", async () => {
    const { db } = await newUser();
    const { projectId } = await newProject(db);
    const dir = join(folder, "unasked");
    await mkdir(dir);
    await writeFile(join(dir, "a.pdf"), await pdf(["Fabricated A."]));
    const { send, seen } = server();
    let asked = "";
    const done = await push(
      { server: "http://app", projectId, root: dir, token: "axr_unused" },
      {
        fetch: send,
        ask: async (q) => {
          asked = q;
          return false;
        },
        log: () => {},
      },
    );
    expect(done).toBeNull();
    expect(asked).toMatch(/^1 files, 0\.0 MB, to http:\/\/app\/api\/v1/);
    expect(seen.parts).toBe(0);
  });

  it("pushes a folder, interrupted then resumed, with nothing sent twice", async () => {
    const { db } = await newUser();
    const { projectId } = await newProject(db);
    const token = await createToken(db, { scopes: ["read", "upload"], projects: [projectId] });
    const dir = join(folder, "pushed");
    await mkdir(join(dir, "Plans"), { recursive: true });
    const big = new Uint8Array(PART_BYTES * 2 + 123).fill(9);
    big.set(new TextEncoder().encode("AC1027 fabricated drawing"));
    const files: Record<string, Uint8Array> = {
      "CCTP lot CVC.pdf": await pdf(["CCTP lot CVC fabrique."]),
      "Plans/Plan R+1.pdf": await pdf(["Plan R+1 fabrique."]),
      "Plans/Fond de plan.dwg": big,
      "Notice.pdf": await pdf(["Notice fabriquee."]),
    };
    for (const [path, bytes] of Object.entries(files)) await writeFile(join(dir, path), bytes);
    // Leftovers that are never sent.
    await writeFile(join(dir, ".DS_Store"), "x");
    await writeFile(join(dir, "~$CCTP lot CVC.docx"), "x");
    expect(await listFolder(dir)).toEqual(Object.keys(files).sort());
    const parts = Object.values(files).reduce((n, b) => n + partCount(b.length), 0);
    expect(parts).toBe(6);

    const lines: string[] = [];
    const options = { server: "http://app", projectId, root: dir, token, yes: true };
    const quiet = { log: (l: string) => lines.push(l), sleep: async () => {} };
    // The network fails after two parts: the client stops and says how to resume.
    const first = server(2);
    expect(
      await main(
        ["--server", "http://app", "--project", projectId, "--yes", dir],
        { AXR_TOKEN: token },
        { ...quiet, fetch: first.send },
      ),
    ).toBe(1);
    expect(first.seen.parts).toBe(2);
    expect(lines.join("\n")).toMatch(/Run the same command again to resume/);

    const second = server();
    const done = await push(options, { ...quiet, fetch: second.send });
    // Every part reached the server exactly once over the two runs.
    expect(first.seen.parts + second.seen.parts).toBe(parts);
    expect(done?.report).toMatchObject({
      declaredFiles: 4,
      received: 4,
      staged: 4,
      complete: true,
      gaps: [],
    });
    const rows = await stagedRows(db, projectId);
    expect(rows.map((r) => r.path).sort()).toEqual(Object.keys(files).sort());
  }, 120_000);
});

describe("a part the server never got", () => {
  it("leaves its file listed and the others staged, and the next run sends it", async () => {
    const { db } = await newUser();
    const { projectId } = await newProject(db);
    const token = await createToken(db, { scopes: ["read", "upload"], projects: [projectId] });
    const dir = join(folder, "lost");
    await mkdir(dir);
    await writeFile(join(dir, "Notice lost.pdf"), await pdf(["Notice fabriquee, part perdue."]));
    await writeFile(join(dir, "Plan kept.pdf"), await pdf(["Plan fabrique, bien recu."]));
    const options = { server: "http://app", projectId, root: dir, token, yes: true };
    const quiet = { log: () => {}, sleep: async () => {} };
    // The part of the first file (ordinal 0) is answered as received, and never reaches the server.
    const { send } = server();
    const losing = (async (url: string | URL | Request, init?: RequestInit) => {
      const request = new Request(url, init);
      if (request.method === "PUT" && /\/files\/0\/parts\//.test(request.url))
        return new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
      return send(request);
    }) as typeof fetch;
    const first = await push(options, { ...quiet, fetch: losing });
    expect(first?.report).toMatchObject({ declaredFiles: 2, staged: 1, complete: false });
    expect(first?.report.gaps.map((g) => [g.path, g.reason])).toEqual([
      ["Notice lost.pdf", "notReceived"],
    ]);
    const second = server();
    const done = await push(options, { ...quiet, fetch: second.send });
    expect(second.seen.parts).toBe(1);
    expect(done?.report).toMatchObject({ staged: 2, complete: true, gaps: [] });
  }, 60_000);
});

describe("an agent writing a manifest, then running the client", () => {
  it("stages the demonstration project's new files for the person to confirm", async () => {
    const loaded = await loadDemo(`push-demo-${randomUUID()}@example.test`, serviceClient());
    if (loaded.state !== "loaded") throw new Error("the demonstration did not load");
    const db = anonClient();
    const signedIn = await db.auth.signInWithPassword({
      email: loaded.email,
      password: loaded.password,
    });
    if (signedIn.error) throw signedIn.error;
    const factor = await db.auth.mfa.enroll({ factorType: "totp" });
    if (factor.error) throw factor.error;
    const verified = await db.auth.mfa.challengeAndVerify({
      factorId: factor.data.id,
      code: totp(factor.data.totp.secret),
    });
    if (verified.error) throw verified.error;
    const token = await createToken(db, {
      scopes: ["read", "upload"],
      projects: [loaded.projectId],
    });

    // The folder on the person's computer, and the manifest the agent wrote for it (examples/api/
    // push-agent.md): two documents with hints, a personal file left out.
    const dir = join(folder, "demo");
    await mkdir(join(dir, "DCE"), { recursive: true });
    await writeFile(join(dir, "DCE", "Notice CTA.pdf"), await pdf(["Notice CTA fabriquee."]));
    await writeFile(join(dir, "DCE", "Plan R+2.pdf"), await pdf(["Plan R+2 fabrique."]));
    await writeFile(join(dir, "personnel.txt"), "not to send");
    const manifest = join(dir, "manifest.json");
    await writeFile(
      manifest,
      JSON.stringify({
        files: [
          { path: "DCE/Notice CTA.pdf", hint: { kind: "datasheet" } },
          { path: "DCE/Plan R+2.pdf", hint: { kind: "drawing", work_package: "CVC" } },
        ],
      }),
    );
    const lines: string[] = [];
    const code = await main(
      ["--server", "http://app", "--project", loaded.projectId, "--manifest", manifest, "--yes"],
      { AXR_TOKEN: token },
      { fetch: server().send, log: (l) => lines.push(l), sleep: async () => {} },
    );
    expect({ code, out: lines.at(-2) }).toMatchObject({ code: 0 });
    expect(lines.join("\n")).toMatch(/declared 2, received 2, .*staged 2/);
    const rows = await stagedRows(db, loaded.projectId);
    expect(rows.map((r) => r.path).sort()).toEqual(["DCE/Notice CTA.pdf", "DCE/Plan R+2.pdf"]);
    // A manifest that names a file outside the folder is refused before anything is sent.
    await writeFile(join(folder, "outside.pdf"), await pdf(["Outside the folder."]));
    await writeFile(manifest, JSON.stringify({ files: [{ path: "../outside.pdf" }] }));
    const refused: string[] = [];
    expect(
      await main(
        ["--server", "http://app", "--project", loaded.projectId, "--manifest", manifest, "--yes"],
        { AXR_TOKEN: token },
        { fetch: server().send, log: (l) => refused.push(l) },
      ),
    ).toBe(1);
    expect(refused.join("\n")).toMatch(/outside the folder: \.\.\/outside\.pdf/);
  }, 240_000);
});
