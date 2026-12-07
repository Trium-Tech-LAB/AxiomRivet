import { beforeAll, describe, expect, it } from "vitest";
import { DEADLINE_FIGURES, type DeadlineLine } from "@/lib/deadlines/build";
import { readDeadlines } from "@/lib/deadlines/deadlines.server";
import { readSteering } from "@/lib/steering/steering.server";
import { addExternal } from "./access-setup";
import { type Db, newUser } from "./helpers";
import { must, newEntry } from "./register-setup";

// R46 (step 65 of docs/PLAN-v3.md): one person's deadlines across every project they read are
// exactly the union of the deadline lists and alerts of that person's own steering views (R41),
// each line naming its project; what that person may not read appears nowhere: another package
// of a project where they are limited, a project they are not in; a design office's account
// reads no steering, so it gets no steering line.

type User = Awaited<ReturnType<typeof newUser>>;
let me: User;
let office: User;
const late: Record<string, string> = {};
const projects: Record<string, string> = {};

async function project(owner: User, name: string) {
  const id = (await must(owner.db.from("project").insert({ name }).select("id").single())).id;
  const wp = async (code: string) =>
    must(
      owner.db.rpc("create_work_package", {
        p_project_id: id,
        p_code: code,
        p_name: code,
        p_trade: "hvac",
      }),
    );
  const A = await wp("A");
  const B = await wp("B");
  return { id, A, B };
}

async function lateEntry(db: Db, projectId: string, code: string, wp: string) {
  late[code] = await newEntry(db, projectId, code, {
    planned_on: "2026-01-05",
    work_package_id: wp,
  });
}

const key = (l: { projectId: string; source: unknown; id: string }) =>
  `${l.projectId}|${JSON.stringify(l.source)}|${l.id}`;

beforeAll(async () => {
  const [other, outsider] = await Promise.all([newUser(), newUser()]);
  office = await newUser();
  me = await newUser();
  // P1: mine, every package.
  const p1 = await project(me, "Deadlines P1");
  await lateEntry(me.db, p1.id, "P1-LATE-A", p1.A);
  await lateEntry(me.db, p1.id, "P1-LATE-B", p1.B);
  // P2: another owner's; I am limited to package A.
  const p2 = await project(other, "Deadlines P2");
  await lateEntry(other.db, p2.id, "P2-LATE-A", p2.A);
  await lateEntry(other.db, p2.id, "P2-LATE-B", p2.B);
  const internal = (
    await must(
      other.db.from("party").select("id").eq("project_id", p2.id).eq("kind", "internal").single(),
    )
  ).id;
  await must(
    other.db.rpc("add_party_member", {
      p_party_id: internal,
      p_email: me.email,
      p_work_package_ids: [p2.A],
    }),
  );
  // P3: another owner's; a design office's account on package A (an account is internal or
  // external for the whole deployment, so it is another person).
  const p3 = await project(other, "Deadlines P3");
  await lateEntry(other.db, p3.id, "P3-LATE-A", p3.A);
  const partyId = await must(other.db.rpc("create_party", { p_project_id: p3.id, p_name: "BE" }));
  await addExternal(other.db, partyId, office.email, [p3.A]);
  // P4: an outsider's project I am not in.
  const p4 = await project(outsider, "Deadlines P4");
  await lateEntry(outsider.db, p4.id, "P4-LATE-A", p4.A);
  Object.assign(projects, { p1: p1.id, p2: p2.id, p3: p3.id, p4: p4.id });
}, 180_000);

describe("R46 my deadlines", () => {
  it("are exactly the union of my steering lists and alerts, each naming its project", async () => {
    const lines = await readDeadlines(me.db);
    const expected = new Set<string>();
    for (const projectId of [projects.p1, projects.p2, projects.p3, projects.p4] as string[]) {
      const s = await readSteering(me.db, projectId);
      if (!s) continue;
      for (const figure of DEADLINE_FIGURES)
        for (const i of s.lists[figure])
          expected.add(key({ projectId, source: { figure }, id: i.id }));
      for (const a of s.alerts)
        expected.add(key({ projectId, source: { alert: a.alert }, id: a.id }));
    }
    expect(new Set(lines.map(key))).toEqual(expected);
    expect(lines.length).toBe(expected.size);
    const names = new Map([
      [projects.p1, "Deadlines P1"],
      [projects.p2, "Deadlines P2"],
    ]);
    for (const l of lines) expect(l.projectName).toBe(names.get(l.projectId));
  });

  it("show nothing I may not read", async () => {
    const lines: DeadlineLine[] = await readDeadlines(me.db);
    const ids = new Set(lines.map((l) => l.id));
    for (const code of ["P1-LATE-A", "P1-LATE-B", "P2-LATE-A"])
      expect(ids.has(late[code] as string)).toBe(true);
    for (const code of ["P2-LATE-B", "P3-LATE-A", "P4-LATE-A"])
      expect(ids.has(late[code] as string)).toBe(false);
    expect(lines.some((l) => l.projectId === projects.p3 || l.projectId === projects.p4)).toBe(
      false,
    );
  });

  it("give a design office's account no steering line, and another person nothing", async () => {
    // A design office reads no steering (R41); it has no overdue question here.
    expect(await readDeadlines(office.db)).toEqual([]);
    const stranger = await newUser();
    expect(await readDeadlines(stranger.db)).toEqual([]);
  });
});
