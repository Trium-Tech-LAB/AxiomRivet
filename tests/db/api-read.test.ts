import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { READ_ENDPOINTS } from "@/lib/api/read.server";
import { searchProjectWith } from "@/lib/search/screen.server";
import { type AccessProject, accessProject, TERM } from "./access-setup";
import { apiOn, call, createToken, read } from "./api-setup";
import type { Db } from "./helpers";
import { ownerSql } from "./helpers";

// R120: each read endpoint returns what the matching screen shows to the same person, per role.

let t: AccessProject;
let off: () => Promise<void>;
type Role = "owner" | "checker" | "limited" | "do1" | "do2";
const ROLES: Role[] = ["owner", "checker", "limited", "do1", "do2"];
const tokens = new Map<Role, string>();
const db = (role: Role): Db => t[role].db;

beforeAll(async () => {
  t = await accessProject();
  off = await apiOn();
  for (const role of ROLES) tokens.set(role, await createToken(db(role)));
}, 300_000);

afterAll(async () => {
  await off();
});

const token = (role: Role) => tokens.get(role) ?? "";

describe("search", () => {
  it("answers each role with the search screen's own hits", async () => {
    for (const role of ROLES) {
      const screen = await searchProjectWith(
        db(role),
        t.projectId,
        { q: TERM },
        { mode: "full_text" },
      );
      const api = await read<{ items: { fragment_id: string }[]; search: { mode: string } }>(
        `/projects/${t.projectId}/search?q=${TERM}`,
        token(role),
      );
      expect({ role, ids: api.items.map((h) => h.fragment_id) }).toEqual({
        role,
        ids: screen.hits.map((h) => h.id),
      });
    }
    // The roles do not all read the same pieces: the test means something.
    const counts = await Promise.all(
      ROLES.map(
        async (role) =>
          (
            await read<{ items: unknown[] }>(
              `/projects/${t.projectId}/search?q=${TERM}`,
              token(role),
            )
          ).items.length,
      ),
    );
    expect(new Set(counts).size).toBeGreaterThan(1);
  });

  it("refuses a parameter the screen does not know, and names none of its values", async () => {
    const r = await call(`/projects/${t.projectId}/search?q=x&drop=table`, token("owner"));
    expect(r.status).toBe(400);
    expect(await r.json()).toEqual({ error: "bad_request" });
    expect((await call(`/projects/${t.projectId}/search?phase=nope`, token("owner"))).status).toBe(
      400,
    );
  });
});

describe("fragments", () => {
  it("answers a fragment the role reads, and 404 for one it does not", async () => {
    const all = ownerSql(`select id from public.fragment where project_id = '${t.projectId}'
      order by id`).split("\n");
    expect(all.length).toBeGreaterThan(3);
    for (const role of ROLES) {
      const { data } = await db(role).from("fragment").select("id").eq("project_id", t.projectId);
      const readable = new Set((data ?? []).map((f) => f.id));
      for (const id of all) {
        const r = await call(`/projects/${t.projectId}/fragments/${id}`, token(role));
        expect({ role, id, status: r.status }).toEqual({
          role,
          id,
          status: readable.has(id) ? 200 : 404,
        });
        if (r.status === 200) {
          const body = (await r.json()) as { fragment: { id: string }; document: { id: string } };
          expect(body.fragment.id).toBe(id);
        }
      }
    }
  });
});

describe("every read endpoint", () => {
  it("lists only read functions that are stable", () => {
    for (const fn of new Set(READ_ENDPOINTS.flatMap((e) => [...e.allow.rpcs])))
      expect({
        fn,
        volatile: ownerSql(`select provolatile from pg_proc where proname = '${fn}'
          and pronamespace = 'public'::regnamespace`),
      }).toEqual({ fn, volatile: expect.stringMatching(/^[si]$/) });
  });
});
