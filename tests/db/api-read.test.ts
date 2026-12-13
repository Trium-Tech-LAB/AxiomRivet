import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { bannedVerdictWords } from "@/i18n/banned-words";
import { en } from "@/i18n/en";
import { READ_ENDPOINTS } from "@/lib/api/read.server";
import { readChecks } from "@/lib/checks/list.server";
import { runCheck } from "@/lib/checks/run.server";
import { readFollowUp } from "@/lib/follow-up/follow-up.server";
import { resolveModel } from "@/lib/model-settings/settings.server";
import { readRegister } from "@/lib/register/register.server";
import { readRequirements } from "@/lib/requirements/list.server";
import { readReview } from "@/lib/review.server";
import { searchProjectWith } from "@/lib/search/screen.server";
import { readSteering } from "@/lib/steering/steering.server";
import { type AccessProject, accessProject, TERM } from "./access-setup";
import { apiOn, call, createToken, read } from "./api-setup";
import { ductCheck, projectWithAirVelocity } from "./checks-setup";
import type { Db } from "./helpers";
import { newUser, ownerSql, serviceClient } from "./helpers";

// R120: each read endpoint returns what the matching screen shows to the same person, per role.

let t: AccessProject;
let off: () => Promise<void>;
// Owner, member, member limited to a work package, two design offices, a reader of the tender
// file (an internal member who reads the whole project, named by the owner), and a member whose
// account a deployment administrator gave another trade's domain (trade access).
type Role = "owner" | "checker" | "limited" | "do1" | "do2" | "tender" | "trade";
const ROLES: Role[] = ["owner", "checker", "limited", "do1", "do2", "tender", "trade"];
const tokens = new Map<Role, string>();
let tender: Db;
let trade: Db;
const db = (role: Role): Db => (role === "tender" ? tender : role === "trade" ? trade : t[role].db);

beforeAll(async () => {
  t = await accessProject();
  off = await apiOn();
  const reader = await newUser();
  tender = reader.db;
  const added = await t.owner.db.rpc("add_party_member", {
    p_party_id: t.parties.internal,
    p_email: reader.email,
  });
  if (added.error) throw added.error;
  const named = await t.owner.db.rpc("grant_tender_reader", {
    p_project_id: t.projectId,
    p_user_id: reader.userId,
  });
  if (named.error) throw named.error;
  // Trade access: every package of the fixture is HVAC; this account works in electrical power.
  const electrician = await newUser();
  trade = electrician.db;
  const joined = await t.owner.db.rpc("add_party_member", {
    p_party_id: t.parties.internal,
    p_email: electrician.email,
  });
  if (joined.error) throw joined.error;
  const admin = await newUser();
  ownerSql(`insert into public.deployment_admin_grant (user_id, action, display_name,
    granted_by_name) values ('${admin.userId}', 'grant', 'Trades Admin', 'API test')`);
  const domains = await admin.db.rpc("set_account_domains", {
    p_user_id: electrician.userId,
    p_domains: ["electrical_power"],
  });
  if (domains.error) throw domains.error;
  ownerSql(`insert into public.deployment_admin_grant (user_id, action, display_name,
    granted_by_name) values ('${admin.userId}', 'revoke', 'Trades Admin', 'API test')`);
  // A requirement per piece of the contract: each role reads those of the pieces it reads.
  for (const doc of [t.docs.cctpA, t.docs.cctpB, t.docs.cctpC, t.docs.cctpCommon]) {
    const { data: f } = await t.owner.db
      .from("fragment")
      .select("id, text")
      .eq("document_id", doc)
      .single();
    if (!f) throw new Error("no fragment");
    const proposed = await t.owner.db.rpc("propose_requirement", {
      p_fragment_id: f.id,
      p_text: `Requirement of ${f.id}`,
      p_passage: f.text,
      p_origin: "human",
    });
    if (proposed.error) throw proposed.error;
  }
  for (const role of ROLES) tokens.set(role, await createToken(db(role)));
}, 300_000);

afterAll(async () => {
  await off();
});

const token = (role: Role) => tokens.get(role) ?? "";

describe("search", () => {
  it("answers each role with the search screen's own hits", async () => {
    for (const role of ROLES) {
      // The deployment's own mode and arms, as the screen and the API run them: the hybrid suite
      // runs this test in hybrid, and the reformulation is on by default.
      const screen = await searchProjectWith(
        db(role),
        t.projectId,
        { q: TERM },
        { reformulate: () => resolveModel("reformulation") },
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

describe("checks", () => {
  it("answers the checks screen's own rows with the label of R5a, and 404 to anyone else", async () => {
    const who = await newUser();
    const { projectId, requirementId } = await projectWithAirVelocity(who.db);
    const { checkId } = await ductCheck(who.db, projectId, requirementId);
    const run = await runCheck(who.db, serviceClient(), who.userId, checkId);
    expect(run.ok).toBe(true);
    const mine = await createToken(who.db);
    const body = await read<{
      items: {
        id: string;
        result: { state: string; validation_status: string; label: string | null } | null;
      }[];
    }>(`/projects/${projectId}/checks`, mine);
    const screen = await readChecks(who.db, projectId);
    expect(body.items.map((c) => c.id)).toEqual(
      screen.deliverables.flatMap((d) => d.checks.map((c) => c.id)),
    );
    const item = body.items.find((c) => c.id === checkId);
    expect(item?.result?.validation_status).toBe("not_validated");
    expect(item?.result?.label).toEqual(expect.any(String));
    // The text the API writes itself carries no verdict word; the result's own state is the one
    // exception of invariant 1, under its own field.
    const label = (item?.result?.label ?? "").toLowerCase();
    for (const word of Object.values(bannedVerdictWords).flat())
      expect({ word, found: label.includes(word.toLowerCase()) }).toEqual({ word, found: false });
    // A member of none of its projects reads it as a project that does not exist.
    for (const role of ROLES) {
      const r = await call(`/projects/${projectId}/checks`, token(role));
      expect({ role, status: r.status }).toEqual({ role, status: 404 });
    }
    // A token limited to another project of the same person is refused before any read.
    const { data: second } = await who.db
      .from("project")
      .insert({ name: "Other" })
      .select()
      .single();
    const other = await createToken(who.db, { projects: [second?.id ?? ""] });
    expect((await call(`/projects/${projectId}/checks`, other)).status).toBe(403);
    // A design office of a project is refused its checks, as on the screen (R124: was a 500).
    expect((await call(`/projects/${t.projectId}/checks`, token("do1"))).status).toBe(403);
  }, 120_000);
});

describe("requirements", () => {
  it("answers each role with the requirements screen's own rows, in pages of at most 100", async () => {
    const seen = new Set<number>();
    for (const role of ROLES) {
      const screen = await readRequirements(db(role), t.projectId);
      const api = await read<{
        items: { version_id: string; passage: string | null; status: string }[];
        total: number;
        next_offset: number | null;
      }>(`/projects/${t.projectId}/requirements`, token(role));
      expect({ role, rows: api.items.map((r) => [r.version_id, r.passage, r.status]) }).toEqual({
        role,
        rows: screen.requirements.map((r) => [r.versionId, r.passage, r.status]),
      });
      expect(api.next_offset).toBeNull();
      seen.add(api.total);
    }
    expect(seen.size).toBeGreaterThan(1);
    const first = await read<{ items: unknown[]; next_offset: number | null }>(
      `/projects/${t.projectId}/requirements?limit=1`,
      token("owner"),
    );
    expect([first.items.length, first.next_offset]).toEqual([1, 1]);
    for (const bad of ["limit=101", "limit=0", "offset=-1", "as_of=yesterday", "x=1"])
      expect(
        (await call(`/projects/${t.projectId}/requirements?${bad}`, token("owner"))).status,
      ).toBe(400);
  });
});

describe("remarks, register and steering", () => {
  it("answers each role with the remarks the review screen shows, follow-up for our own", async () => {
    for (const role of ROLES) {
      const screen = await readReview(db(role), t.projectId, async () => null);
      const followUp = await readFollowUp(db(role), t.projectId);
      const api = await read<{
        items: {
          id: string;
          assessment: {
            proposed_reply: string;
            citations: { fragment_id: string; document_id: string | null }[];
          } | null;
          follow_up: { status: string } | null;
        }[];
      }>(`/projects/${t.projectId}/remarks`, token(role));
      expect({ role, ids: api.items.map((r) => r.id) }).toEqual({
        role,
        ids: screen.comments.map((c) => c.id),
      });
      for (const r of api.items)
        expect({ role, follow: r.follow_up !== null }).toEqual({ role, follow: followUp.internal });
      const assessed = api.items.find((r) => r.id === t.comment.id);
      if (assessed) {
        expect(assessed.assessment?.proposed_reply).toBe("Voir article 1.");
        expect(assessed.assessment?.citations[0]?.document_id).toBe(t.docs.cctpA);
      }
    }
    // The design offices read only the returns of their own entries.
    expect(
      (await read<{ items: unknown[] }>(`/projects/${t.projectId}/remarks`, token("do1"))).items
        .length,
    ).toBeLessThan(
      (await read<{ items: unknown[] }>(`/projects/${t.projectId}/remarks`, token("owner"))).items
        .length,
    );
  });

  it("answers each role with the register's own rows", async () => {
    for (const role of ROLES) {
      const rows = await readRegister(db(role), t.projectId);
      const api = await read<{ items: { entry_id: string; status: string }[] }>(
        `/projects/${t.projectId}/register`,
        token(role),
      );
      expect({ role, ids: api.items.map((r) => r.entry_id) }).toEqual({
        role,
        ids: rows.map((r) => r.entryId),
      });
    }
  });

  it("answers the steering counts to our own accounts, 404 to a design office", async () => {
    for (const role of ROLES) {
      const view = await readSteering(db(role), t.projectId);
      const r = await call(`/projects/${t.projectId}/steering`, token(role));
      if (!view) {
        expect({ role, status: r.status }).toEqual({ role, status: 404 });
        continue;
      }
      expect({ role, status: r.status }).toEqual({ role, status: 200 });
      const api = (await r.json()) as {
        figures: Record<string, { total: number }>;
        alerts: Record<string, number>;
      };
      expect({ role, figures: api.figures }).toEqual({
        role,
        figures: Object.fromEntries(
          Object.entries(view.lists).map(([k, v]) => [
            k,
            expect.objectContaining({ total: v.length }),
          ]),
        ),
      });
      expect(Object.values(api.alerts).reduce((a, b) => a + b, 0)).toBe(view.alerts.length);
    }
    expect((await call(`/projects/${t.projectId}/steering`, token("do1"))).status).toBe(404);
  });

  it("writes no verdict word in any label of its own", async () => {
    const labels: string[] = [];
    const collect = (v: unknown): void => {
      if (Array.isArray(v)) v.forEach(collect);
      else if (v && typeof v === "object")
        for (const [k, x] of Object.entries(v))
          if (k === "label" && typeof x === "string") labels.push(x);
          else collect(x);
    };
    for (const path of ["remarks", "register", "requirements", "checks", "steering"])
      collect(await (await call(`/projects/${t.projectId}/${path}`, token("owner"))).json());
    // Every label the API writes comes from these two, found in the data or not.
    labels.push(en.validation.ruleIndicative, en.validation.featureIndicative);
    const words = Object.values(bannedVerdictWords).flat();
    for (const label of labels)
      for (const word of words)
        expect({ label, word, found: label.toLowerCase().includes(word.toLowerCase()) }).toEqual({
          label,
          word,
          found: false,
        });
  });
});

describe("every read endpoint", () => {
  it("gives no member's e-mail, no file address and no storage path", async () => {
    const emails = [t.owner, t.checker, t.limited, t.do1, t.do2].map((u) => u.email);
    for (const role of ROLES)
      for (const path of [
        "remarks",
        "register",
        "requirements",
        "checks",
        "steering",
        "search?q=x",
      ]) {
        const text = await (await call(`/projects/${t.projectId}/${path}`, token(role))).text();
        for (const banned of [...emails, "storage_path", "snapshot_path", "/storage/v1/", "token="])
          expect({ role, path, banned, found: text.includes(banned) }).toEqual({
            role,
            path,
            banned,
            found: false,
          });
      }
  }, 180_000);

  it("lists relations whose names PostgREST cannot read as a foreign key's column, a key or a function", () => {
    const names = [...new Set(READ_ENDPOINTS.flatMap((e) => [...e.allow.tables]))];
    const list = names.map((n) => `'${n}'`).join(",");
    // An embed names a table; PostgREST would also take a foreign key's column or constraint, or a
    // function, by that name: none may share one with a listed relation.
    expect(
      ownerSql(`select string_agg(distinct name, ',') from (
        select a.attname::text as name from pg_constraint c
          join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any (c.conkey)
          where c.contype = 'f' and c.connamespace = 'public'::regnamespace
            and a.attname::text in (${list})
        union all select conname::text from pg_constraint
          where connamespace = 'public'::regnamespace and conname in (${list})
        union all select proname::text from pg_proc
          where pronamespace = 'public'::regnamespace and proname in (${list})) n`),
    ).toBe("");
  });

  it("lists only read functions that are stable", () => {
    for (const fn of new Set(READ_ENDPOINTS.flatMap((e) => [...e.allow.rpcs])))
      expect({
        fn,
        volatile: ownerSql(`select provolatile from pg_proc where proname = '${fn}'
          and pronamespace = 'public'::regnamespace`),
      }).toEqual({ fn, volatile: expect.stringMatching(/^[si]$/) });
  });
});
