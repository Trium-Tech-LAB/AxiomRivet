import { beforeAll, describe, expect, it } from "vitest";
import { digestProject } from "@/lib/digest/build";
import { lateReturnsOf, readLateReturns } from "@/lib/late-returns/late-returns.server";
import { readCalibration, readRegister } from "@/lib/register/register.server";
import { steeringAlerts, steeringLists } from "@/lib/steering/build";
import { readSteeringInput } from "@/lib/steering/steering.server";
import { addExternal } from "./access-setup";
import { type Db, newUser, ownerSql, storedAt } from "./helpers";
import { event, must, newEntry, registerTeam, TODAY } from "./register-setup";

// R95: the project manager's late review returns. An index deposited longer ago than the
// project's review duration is listed with its days over; one within it is not; one in a project
// with no review duration is listed apart only; a recorded return takes it out; the steering
// figure, its alert and the digest count equal the list; a limited account reads its packages
// only and a design office nothing. Fabricated codes only.

type Team = Awaited<ReturnType<typeof registerTeam>>;
type User = Awaited<ReturnType<typeof newUser>>;

const daysAgo = (n: number) => {
  const d = new Date(`${TODAY}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
};

/**
 * Drafted, verified and approved today, then deposited on `on`. A deposit is never dated before
 * its approval through the tool, so the past deposit is written as the database's owner (as the
 * calibration tests write a history).
 */
async function depositOn(t: Team, entryId: string, index: string, on: string) {
  for (const [db, kind, extra] of [
    [t.owner.db, "drafted", { index }],
    [t.checker.db, "verified", {}],
    [t.approver.db, "approved", {}],
  ] as const) {
    const { error } = await event(db, entryId, kind, extra);
    if (error) throw new Error(`${kind}: ${error.message}`);
  }
  ownerSql(`set session_replication_role = replica;
    insert into public.register_index_event (project_id, entry_id, index_label, kind,
      occurred_on, author_id)
    values ('${t.projectId}', '${entryId}', '${index}', 'deposited', '${on}',
      '${t.owner.userId}');`);
}

const returnOf = (db: Db, projectId: string, code: string, index: string) =>
  must(
    db.rpc("import_review_return", {
      p_project_id: projectId,
      p_file_name: `${code}-${index}.xlsx`,
      ...storedAt(projectId),
      p_source_entry_count: 0,
      p_skipped_entries: [],
      p_comments: [],
      p_document_code: code,
      p_revision: index,
      p_returned_on: TODAY,
      p_type: "review_sheet",
    }),
  );

let t: Team;
let limited: User;
let office: User;
let wp: { cvc: string; elec: string };
let e: Record<"late" | "within" | "elec" | "returned", string>;

beforeAll(async () => {
  t = await registerTeam();
  [limited, office] = await Promise.all([newUser(), newUser()]);
  const create = (code: string, trade: "hvac" | "electrical_power") =>
    must(
      t.owner.db.rpc("create_work_package", {
        p_project_id: t.projectId,
        p_code: code,
        p_name: code,
        p_trade: trade,
      }),
    );
  wp = { cvc: await create("07", "hvac"), elec: await create("12", "electrical_power") };
  const entry = (code: string, workPackageId: string) =>
    newEntry(t.owner.db, t.projectId, code, { work_package_id: workPackageId, kind: "drawing" });
  e = {
    late: await entry("07-LR-1", wp.cvc),
    within: await entry("07-LR-2", wp.cvc),
    elec: await entry("12-LR-3", wp.elec),
    returned: await entry("07-LR-4", wp.cvc),
  };
  await must(
    t.owner.db.rpc("set_project_duration", {
      p_project_id: t.projectId,
      p_duration: "client_review",
      p_days: 14,
    }),
  );
  await depositOn(t, e.late, "A", daysAgo(20)); // due 6 days ago
  await depositOn(t, e.within, "A", daysAgo(10)); // due in 4 days
  await depositOn(t, e.elec, "B", daysAgo(15)); // due yesterday
  await depositOn(t, e.returned, "A", daysAgo(30));
  const internal = (
    await must(
      t.owner.db
        .from("party")
        .select("id")
        .eq("project_id", t.projectId)
        .eq("kind", "internal")
        .single(),
    )
  ).id;
  await must(
    t.owner.db.rpc("add_party_member", {
      p_party_id: internal,
      p_email: limited.email,
      p_work_package_ids: [wp.cvc],
    }),
  );
  await must(
    t.owner.db.rpc("grant_role", {
      p_project_id: t.projectId,
      p_email: limited.email,
      p_role: "producer",
    }),
  );
  const party = await must(
    t.owner.db.rpc("create_party", { p_project_id: t.projectId, p_name: "BE Exemple" }),
  );
  await addExternal(t.owner.db, party, office.email, [wp.cvc]);
});

const present = <T>(value: T | null): T => {
  if (value === null) throw new Error("nothing read");
  return value;
};
const ids = (lines: { entryId: string }[]) => lines.map((l) => l.entryId);

describe("R95 the project manager's late review returns", () => {
  it("lists an index deposited longer ago than the review duration, with its days over", async () => {
    const read = present(await readLateReturns(t.owner.db, t.projectId));
    expect(ids(read.overdue)).toEqual([e.returned, e.late, e.elec]);
    const late = read.overdue.find((r) => r.entryId === e.late);
    expect(late).toMatchObject({
      index: "A",
      depositedOn: daysAgo(20),
      reviewDays: 14,
      source: "entered",
      indicative: false,
      dueOn: daysAgo(6),
      daysOver: 6,
    });
    expect(read.overdue.find((r) => r.entryId === e.elec)?.daysOver).toBe(1);
    // Deposited within the duration: neither overdue nor apart.
    expect(ids([...read.overdue, ...read.apart])).not.toContain(e.within);
    expect(read.apart).toEqual([]);
  });

  it("takes an index out once its return is recorded", async () => {
    await returnOf(t.owner.db, t.projectId, "07-LR-4", "A");
    const read = await readLateReturns(t.owner.db, t.projectId);
    expect(ids(read?.overdue ?? [])).toEqual([e.late, e.elec]);
  });

  it("counts the figure, the alert and the digest as the list", async () => {
    const input = present(await readSteeringInput(t.owner.db, t.projectId));
    const list = steeringLists(input).documents_review_overdue;
    expect(ids(input.lateReturns)).toEqual([e.late, e.elec]);
    expect(list.map((i) => i.id)).toEqual([e.late, e.elec]);
    expect(
      steeringAlerts(input)
        .filter((a) => a.alert === "review_overdue")
        .map((a) => a.id),
    ).toEqual(list.map((i) => i.id));
    const digest = digestProject(t.projectId, input);
    expect(digest.figures.documents_review_overdue).toBe(list.length);
    expect(digest.alerts.review_overdue).toBe(list.length);
  });

  it("shows a limited account its packages only, and a design office nothing", async () => {
    const read = await readLateReturns(limited.db, t.projectId);
    expect(ids(read?.overdue ?? [])).toEqual([e.late]);
    expect(await readLateReturns(office.db, t.projectId)).toBeNull();
    expect(await readSteeringInput(office.db, t.projectId)).toBeNull();
  });

  it("lists apart, never as overdue, an index awaiting its return in a project with no duration", async () => {
    const other = await registerTeam();
    const entry = await newEntry(other.owner.db, other.projectId, "NO-DUR-1", { kind: "drawing" });
    await depositOn(other, entry, "A", daysAgo(60));
    const read = await readLateReturns(other.owner.db, other.projectId);
    expect(read?.overdue).toEqual([]);
    expect(read?.apart.map((a) => [a.entryId, a.reason])).toEqual([[entry, "no_review_duration"]]);
    // The same rows, read through the steering view: nothing counted.
    const calibration = await readCalibration(other.owner.db, other.projectId);
    const register = await readRegister(
      other.owner.db,
      other.projectId,
      Promise.resolve(calibration),
    );
    expect(lateReturnsOf(register, calibration, TODAY).overdue).toEqual([]);
  });
});

describe("R99 the steering view filtered by reviewer", () => {
  it("keeps the late returns still awaited from that reviewer, which returned no file of them", async () => {
    const reviewer = await must(
      t.owner.db.rpc("keep_reviewer", {
        p_project_id: t.projectId,
        p_reviewer_id: null as unknown as string,
        p_label: "MOE Exemple",
        p_kind: "project_manager",
        p_expected: true,
        p_withdrawn: false,
      }),
    );
    // Expected since before the deposits (a keeper's act of today cannot be dated back).
    ownerSql(`set session_replication_role = replica;
      update public.reviewer_version set created_at = '${daysAgo(40)}T00:00:00Z'
      where reviewer_id = '${reviewer}';`);
    const input = present(await readSteeringInput(t.owner.db, t.projectId, TODAY, reviewer));
    expect(ids(input.lateReturns)).toEqual(expect.arrayContaining([e.late, e.elec]));
    expect(input.lateReturns.find((r) => r.entryId === e.late)?.missing).toEqual(["MOE Exemple"]);
    // The other lists keep the entries with a file of that reviewer only: none here.
    expect(input.documents).toEqual([]);
  });
});
