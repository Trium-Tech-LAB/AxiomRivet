import { performance } from "node:perf_hooks";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addExternal, piece } from "./access-setup";
import { newUser, ownerSql } from "./helpers";
import { must } from "./register-setup";

// R11: the cost of the access policies on the search (design, "Policy cost"), on about 50,000
// fabricated fragments (half in a CCTP of package A, half in a CCAP common to the contractor) and
// 25,000 citations of that CCTP.
// The figures are printed for docs/BUILD-STATUS.md; the bound only catches a policy that would run
// per row again (the scalar form took tens of seconds on the shared development database).

const PER_PIECE = 25_000;
const CITATIONS = 25_000;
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
  // One remark on package A with 25,000 assessments, each citing a fragment of the CCTP. Inserted
  // with triggers off: no audit rows in the shared chain for fabricated timing data.
  ownerSql(`set session_replication_role = replica;
    with c as (
      insert into public.comment (project_id, document_id, ordinal, anchor, original_text,
        work_package_id)
      values ('${projectId}', '${cctp}', 1, '{"kind": "bcf", "guid": "timing"}', 'Remarque.', '${A}')
      returning id
    ), a as (
      insert into public.assessment (project_id, comment_id, technical_merit, contract_status,
        origin, status, author_id)
      select '${projectId}', c.id, 'justified', 'in_scope', 'human', 'proposed', '${owner.userId}'
      from c cross join generate_series(1, ${CITATIONS})
      returning id
    )
    insert into public.citation (assessment_id, ordinal, project_id, fragment_id, passage)
    select a.id, 0, '${projectId}', f.id, 'gaines'
    from a cross join (select id from public.fragment where document_id = '${cctp}'
      order by ordinal limit 1) f`);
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
  ownerSql("analyze public.fragment, public.assessment, public.citation");
}, 300_000);

afterAll(async () => {
  // The fragments go with their project; nothing else of the shared database is touched.
  try {
    // The insert-only rows go with triggers off, as they came; the rest cascades.
    ownerSql(`set session_replication_role = replica;
      delete from public.citation where project_id = '${projectId}';
      delete from public.assessment where project_id = '${projectId}';
      delete from public.comment where project_id = '${projectId}'`);
    ownerSql(`delete from public.project where id = '${projectId}'`);
  } catch {
    // Kept if a guard refuses: it is fabricated data of a project nobody else reads.
  }
}, 300_000);

describe("search on 50,000 fragments", () => {
  it(
    "answers within the bound for a full, a limited and an external account",
    async () => {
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
      // BOUND_MS is what is measured; a slow runner may take up to 4 runs x 3 accounts of it.
    },
    12 * BOUND_MS + 30_000,
  );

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

  it("counts the citations each account reads", async () => {
    const figures: Record<string, { n: number | null; ms: number }> = {};
    for (const [who, account] of Object.entries(accounts)) {
      const start = performance.now();
      const { count: n, error } = await account.db
        .from("citation")
        .select("assessment_id", { count: "exact", head: true })
        .eq("project_id", projectId);
      if (error) throw new Error(error.message);
      figures[who] = { n, ms: Math.round(performance.now() - start) };
    }
    console.info(`R11 citation count timing on ${CITATIONS} citations:`, JSON.stringify(figures));
    expect(figures.owner?.n).toBe(CITATIONS);
    expect(figures.limited?.n).toBe(CITATIONS);
    // A design office never reads our assessments, nor their citations.
    expect(figures.office?.n).toBe(0);
    for (const { ms } of Object.values(figures)) expect(ms).toBeLessThan(BOUND_MS);
  });
});
