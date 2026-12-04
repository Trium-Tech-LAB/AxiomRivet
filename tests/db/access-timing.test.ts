import { performance } from "node:perf_hooks";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addExternal, piece } from "./access-setup";
import { newUser, ownerSql } from "./helpers";
import { must } from "./register-setup";

// R11: the cost of the access policies on the search (design, "Policy cost"), on about 50,000
// fabricated fragments: half in a CCTP of package A, half in a CCAP common to the contractor.
// The figures are printed for docs/BUILD-STATUS.md; the bound only catches a policy that would run
// per row again (the scalar form took tens of seconds on the shared development database).

const PER_PIECE = 25_000;
const BOUND_MS = 5_000;

let projectId: string;
const accounts: Record<string, Awaited<ReturnType<typeof newUser>>> = {};

beforeAll(async () => {
  const [owner, limited, office] = await Promise.all([newUser(), newUser(), newUser()]);
  Object.assign(accounts, { owner, limited, office });
  projectId = (
    await must(owner.db.from("project").insert({ name: "Timing" }).select("id").single())
  ).id;
  const A = await must(
    owner.db.rpc("create_work_package", {
      p_project_id: projectId,
      p_code: "A",
      p_name: "Lot A",
      p_trade: "hvac",
    }),
  );
  const cctp = await piece(owner.db, projectId, "cctp", [A], "Les gaines sont galvanisees.");
  const ccap = await piece(owner.db, projectId, "ccap", [], "Les penalites sont galvanisees.");
  for (const document of [cctp, ccap])
    ownerSql(`insert into public.fragment (project_id, document_id, ordinal, section_path, page,
        text, phase)
      select '${projectId}', '${document}', g, '{}', 1 + g / 40,
        'Article ' || g || ' : les gaines sont ' ||
          case when g % 50 = 0 then 'galvanisees' else 'peintes' end || ' et calorifugees.',
        'contract'
      from generate_series(1, ${PER_PIECE}) g`);
  const internal = (
    await must(owner.db.from("party").select("id").eq("project_id", projectId).single())
  ).id;
  await must(
    owner.db.rpc("add_party_member", {
      p_party_id: internal,
      p_email: limited.email,
      p_work_package_ids: [A],
    }),
  );
  const party = await must(
    owner.db.rpc("create_party", { p_project_id: projectId, p_name: "BE Mesure" }),
  );
  await addExternal(owner.db, party, office.email, [A]);
  ownerSql("analyze public.fragment");
}, 300_000);

afterAll(async () => {
  // The fragments go with their project; nothing else of the shared database is touched.
  try {
    ownerSql(`delete from public.project where id = '${projectId}'`);
  } catch {
    // Kept if a guard refuses: it is fabricated data of a project nobody else reads.
  }
}, 300_000);

describe("search on 50,000 fragments", () => {
  it("answers within the bound for a full, a limited and an external account", async () => {
    const figures: Record<string, { ms: number; hits: number }> = {};
    for (const [who, account] of Object.entries(accounts)) {
      // Warm once, then take the best of three.
      const run = () =>
        must(
          account.db.rpc("search_project_fragments", {
            p_project_id: projectId,
            p_query: "galvanisees",
            p_limit: 100,
          }),
        );
      await run();
      let best = Number.POSITIVE_INFINITY;
      let hits = 0;
      for (let i = 0; i < 3; i++) {
        const start = performance.now();
        hits = (await run()).length;
        best = Math.min(best, performance.now() - start);
      }
      figures[who] = { ms: Math.round(best), hits };
    }
    console.info(`R11 search timing on ${2 * PER_PIECE} fragments:`, JSON.stringify(figures));
    expect(figures.owner?.hits).toBe(100);
    expect(figures.limited?.hits).toBe(100);
    // DO reads the CCTP only: 500 matching articles plus the first fragment, capped at 100.
    expect(figures.office?.hits).toBe(100);
    for (const { ms } of Object.values(figures)) expect(ms).toBeLessThan(BOUND_MS);
  });

  it("counts what each account reads of the project's fragments", async () => {
    const count = async (who: string) => {
      const start = performance.now();
      const db = accounts[who]?.db;
      if (!db) throw new Error(`no account ${who}`);
      const { count: n, error } = await db
        .from("fragment")
        .select("id", { count: "exact", head: true })
        .eq("project_id", projectId);
      if (error) throw new Error(error.message);
      return { n, ms: Math.round(performance.now() - start) };
    };
    const office = await count("office");
    const owner = await count("owner");
    console.info("R11 fragment count timing:", JSON.stringify({ owner, office }));
    expect(owner.n).toBe(2 * PER_PIECE + 2);
    expect(office.n).toBe(PER_PIECE + 1);
    expect(office.ms).toBeLessThan(BOUND_MS);
  });
});
