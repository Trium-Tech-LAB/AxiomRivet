// R115 (docs/ROADMAP.md, 1.11): the deployment's search switches, one row per change for the whole
// database. This file switches them, so it runs by itself (vitest.config.ts) and leaves the
// glossary on, as a deployment where nobody changed it (maintainer's decision, 2026-12-12).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { searchCandidates } from "@/lib/assessment/assess.server";
import { searchArmsInForce } from "@/lib/search/arms.server";
import { type Db, newUser, ownerSql, storedAt } from "./helpers";

type Account = Awaited<ReturnType<typeof newUser>>;
let owner: Account;
let admin: Account;
let projectId: string;
let fullId: string;

const must = <T>(r: { data: T; error: { message: string } | null }) => {
  if (r.error) throw new Error(r.error.message);
  return r.data as NonNullable<T>;
};
const setArm = async (db: Db, enabled: boolean) =>
  db.rpc("set_search_arm", { p_arm: "glossary", p_enabled: enabled, p_operator_name: "Tester" });

beforeAll(async () => {
  owner = await newUser();
  admin = await newUser();
  ownerSql(`insert into public.deployment_admin_grant (user_id, action, display_name,
    granted_by_name) values ('${admin.userId}', 'grant', 'Fabricated Admin', 'Test operator')`);
  projectId = must(
    await owner.db.from("project").insert({ name: "Search arms test" }).select().single(),
  ).id;
  const document = must(
    await owner.db.rpc("import_specification", {
      p_project_id: projectId,
      p_file_name: "cctp.pdf",
      ...storedAt(projectId),
      p_fragments: [
        {
          ordinal: 0,
          section_path: ["Section 1"],
          article: "1",
          page: 1,
          text: "La centrale de traitement d'air assure un soufflage de 4 200 m3/h.",
        },
      ],
    }),
  );
  fullId = must(
    await owner.db.from("fragment").select("id").eq("document_id", document).single(),
  ).id;
}, 120_000);

afterAll(async () => {
  must(await setArm(admin.db, true));
});

describe("the search switches", () => {
  it("follow their default while nobody changed them: glossary and reformulation on, questions per passage and piece cap off", () => {
    // A deployment where nobody switched anything, seen in a transaction the owner rolls back:
    // the rows refuse a delete otherwise, and the other files never see this state.
    const seen = ownerSql(`begin; set local session_replication_role = replica;
      delete from public.search_arm_setting;
      select public.search_arm_on('glossary'), public.search_arm_on('reformulation'),
        public.search_arm_on('reverse_questions'), public.search_arm_on('piece_cap');
      rollback;`);
    expect(seen.split("\n")).toContain("t|t|f|f");
  });

  it("are set by a deployment administrator, either way over the default, and read by the server's searches", async () => {
    must(await setArm(admin.db, false));
    expect(await searchArmsInForce(owner.db)).not.toContain("glossary");
    const ask = async () =>
      (await searchCandidates(owner.db, projectId, "Quel débit pour la CTA ?")).candidates.map(
        (c) => c.id,
      );
    expect(await ask()).not.toContain(fullId);

    expect((await setArm(owner.db, true)).error?.code).toBe("42501");
    must(await setArm(admin.db, true));
    expect(await searchArmsInForce(owner.db)).toContain("glossary");
    expect(await ask()).toContain(fullId);
    // An administrator reads the changes; another account does not.
    const changes = must(await admin.db.from("search_arm_setting").select("arm, enabled"));
    expect(changes.length).toBeGreaterThanOrEqual(2);
    expect(must(await owner.db.from("search_arm_setting").select("arm"))).toEqual([]);

    must(await setArm(admin.db, false));
    expect(await searchArmsInForce(owner.db)).not.toContain("glossary");
    expect(await ask()).not.toContain(fullId);
  });
});
