import { beforeAll, describe, expect, it } from "vitest";
import { DurationTable, forEntry } from "@/lib/register/calibration";
import { rank } from "@/lib/register/rank";
import { readCalibration, readRegister } from "@/lib/register/register.server";
import { type AccessProject, accessProject, piece } from "./access-setup";
import { type Db, digest, ownerSql } from "./helpers";
import { must } from "./register-setup";

// R40 (step 49 of docs/PLAN-v3.md; decision D8): durations calibrated from a fabricated history of
// three work packages, each value checked against the median computed by hand in the comments.
// The history is written with triggers off (fabricated dates in the past, no audit rows), as the
// timing test does; everything a person decides goes through the functions.

const code = (r: { error: { code?: string } | null }) => r.error?.code;
// A fixed "today" for the statistic: the open cycle below has then lasted 42 days.
const TODAY = "2026-05-01";

let p: AccessProject;
type Cycle = { index: string; deposited: string; returned?: string; code?: string };

async function entry(db: Db, codeText: string, kind: "drawing" | "datasheet", wp: string) {
  return (
    await must(
      db
        .from("register_entry")
        .insert({
          project_id: p.projectId,
          code: codeText,
          title: codeText,
          kind,
          work_package_id: wp,
        })
        .select("id")
        .single(),
    )
  ).id;
}

/** Deposits and returns of one entry, one statement each so that their order is kept. */
function history(entryId: string, entryCode: string, wp: string, cycles: Cycle[]) {
  for (const c of cycles) {
    ownerSql(`set session_replication_role = replica;
      insert into public.register_index_event (project_id, entry_id, index_label, kind,
        occurred_on, author_id)
      values ('${p.projectId}', '${entryId}', '${c.index}', 'deposited', '${c.deposited}',
        '${p.owner.userId}');`);
    if (!c.returned) continue;
    const sha = digest();
    ownerSql(`set session_replication_role = replica;
      with s as (
        insert into public.submission (project_id, document_code, revision, work_package_id)
        values ('${p.projectId}', '${entryCode}', '${c.index}', '${wp}') returning id
      ), d as (
        insert into public.document (project_id, type, file_name, sha256, source_entry_count,
          storage_path)
        values ('${p.projectId}', 'review_sheet', '${entryCode}-${c.index}.xlsx', '${sha}', 0,
          '${p.projectId}/${sha}')
        returning id
      )
      insert into public.review_return (project_id, submission_id, document_id, review_code,
        returned_on)
      select '${p.projectId}', s.id, d.id, '${c.code}', '${c.returned}' from s, d;`);
  }
}

const resolved = async (db: Db) =>
  must(db.rpc("resolved_durations", { p_project_id: p.projectId, p_today: TODAY }));
const scopeRow = (
  rows: Awaited<ReturnType<typeof resolved>>,
  wp: string | null,
  kind: string,
  duration: string,
) => rows.find((r) => r.work_package_id === wp && r.kind === kind && r.duration === duration);

let wp: { A: string; B: string; C: string };
let A1: string;

beforeAll(async () => {
  p = await accessProject();
  wp = p.wp;
  for (const [c, meaning] of [
    ["VSO", "accepted"],
    ["VAO", "resubmit"],
    ["REF", "refused"],
  ] as const)
    await must(
      p.owner.db
        .from("review_code_meaning")
        .insert({ project_id: p.projectId, code: c, meaning })
        .select("id"),
    );
  // Package A, drawings. Review delays (deposit to return): A1 10 then 14, A2 12 then 16, A3 14,
  // A4 20 then 10, A5 12; A6 deposited 2026-03-20 and not back. Replies (return to the next
  // deposit): A1 5, A2 7, A4 8. Cycles up to the first accepted return: A1 2, A2 2, A3 1, A4 2,
  // A5 1 (A6 open).
  A1 = await entry(p.owner.db, "A-DRW-1", "drawing", wp.A);
  history(A1, "A-DRW-1", wp.A, [
    { index: "A", deposited: "2026-01-05", returned: "2026-01-15", code: "VAO" },
    { index: "B", deposited: "2026-01-20", returned: "2026-02-03", code: "VSO" },
  ]);
  const A2 = await entry(p.owner.db, "A-DRW-2", "drawing", wp.A);
  history(A2, "A-DRW-2", wp.A, [
    { index: "A", deposited: "2026-01-10", returned: "2026-01-22", code: "VAO" },
    { index: "B", deposited: "2026-01-29", returned: "2026-02-14", code: "VSO" },
  ]);
  const A3 = await entry(p.owner.db, "A-DRW-3", "drawing", wp.A);
  history(A3, "A-DRW-3", wp.A, [
    { index: "A", deposited: "2026-02-01", returned: "2026-02-15", code: "VSO" },
  ]);
  const A4 = await entry(p.owner.db, "A-DRW-4", "drawing", wp.A);
  history(A4, "A-DRW-4", wp.A, [
    { index: "A", deposited: "2026-02-05", returned: "2026-02-25", code: "REF" },
    { index: "B", deposited: "2026-03-05", returned: "2026-03-15", code: "VSO" },
  ]);
  const A5 = await entry(p.owner.db, "A-DRW-5", "drawing", wp.A);
  history(A5, "A-DRW-5", wp.A, [
    { index: "A", deposited: "2026-03-01", returned: "2026-03-13", code: "VSO" },
  ]);
  const A6 = await entry(p.owner.db, "A-DRW-6", "drawing", wp.A);
  history(A6, "A-DRW-6", wp.A, [{ index: "A", deposited: "2026-03-20" }]);
  // Datasheets: package B 21, 25, 18, 30; package A 15, 40; all accepted at the first index.
  for (const [i, days, pkg] of [
    [1, 21, wp.B],
    [2, 25, wp.B],
    [3, 18, wp.B],
    [4, 30, wp.B],
    [5, 15, wp.A],
    [6, 40, wp.A],
  ] as const) {
    const c = `DS-${i}`;
    const id = await entry(p.owner.db, c, "datasheet", pkg);
    const returned = new Date(Date.UTC(2026, 0, 1 + days)).toISOString().slice(0, 10);
    history(id, c, pkg, [{ index: "A", deposited: "2026-01-01", returned, code: "VSO" }]);
  }
});

describe("R40 durations calibrated on the project's history", () => {
  it("equals the hand-computed upper median of each scope and shows its basis", async () => {
    const rows = await resolved(p.owner.db);
    // A drawings, review: completed 10, 10, 12, 12, 14, 14, 16, 20 (8, window 10); the open A6
    // (42 days, above the median 14, started after the window's first start) is added once:
    // element 4 of nine is 14.
    expect(scopeRow(rows, wp.A, "drawing", "client_review")).toMatchObject({
      value: 14,
      level: "scope",
      n: 8,
      total: 8,
      open_counted: 1,
      window_k: 10,
      minimum_m: 5,
    });
    // Cycles: 1, 1, 2, 2, 2: element 2 is 2.
    expect(scopeRow(rows, wp.A, "drawing", "review_cycles")).toMatchObject({
      value: 2,
      level: "scope",
      total: 5,
    });
    // Replies: 5, 7, 8, three below M = 5, in package A and over the project: no value yet.
    expect(scopeRow(rows, wp.A, "drawing", "reply_time")).toMatchObject({
      value: null,
      level: "none",
      total: 3,
      kind_total: 3,
    });
    // Margin: the reply has no value, nothing entered: none.
    expect(scopeRow(rows, wp.A, "drawing", "resubmission_margin")).toMatchObject({
      value: null,
      level: "none",
    });
    // Package B datasheets: 4 below M; the kind over the project, 15, 18, 21, 25, 30, 40:
    // element 3 is 25, said as the fallback.
    expect(scopeRow(rows, wp.B, "datasheet", "client_review")).toMatchObject({
      value: 25,
      level: "kind",
      total: 4,
      kind_n: 6,
      kind_total: 6,
    });
    // Package C drawings: none of its own, the drawings of the project.
    expect(scopeRow(rows, wp.C, "drawing", "client_review")).toMatchObject({
      value: 14,
      level: "kind",
      total: 0,
    });
    // A limited account (package A) gets the same values for its package and the common one,
    // and no other package's scopes; an external office nothing.
    const limitedRows = await resolved(p.limited.db);
    expect(limitedRows).toEqual(
      rows.filter((r) => r.work_package_id === wp.A || r.work_package_id === null),
    );
    expect(limitedRows.length).toBeGreaterThan(0);
    expect(await resolved(p.do1.db)).toEqual([]);
  });

  it("takes a report on a calibrated value, keeps what was shown, refuses what is not one", async () => {
    const send = (db: Db, wpId: string | null, kind: string, duration: string) =>
      db.rpc("send_item_feedback", {
        p_subject_kind: "duration_value",
        p_anchor_id: p.projectId,
        p_locator: { duration, kind, work_package_id: wpId },
        p_category: "wrong",
      });
    const id = await must(send(p.owner.db, wp.A, "drawing", "client_review"));
    // Computed again by the database for today (Paris), not taken from the caller.
    const shown = scopeRow(
      await must(p.owner.db.rpc("resolved_durations", { p_project_id: p.projectId })),
      wp.A,
      "drawing",
      "client_review",
    );
    const row = await must(
      p.owner.db
        .from("feedback")
        .select("subject_kind, subject_id, subject_key, subject_version, detail")
        .eq("id", id)
        .single(),
    );
    expect(row).toMatchObject({
      subject_kind: "duration_value",
      subject_id: p.projectId,
      subject_key: "duration_calibration",
      subject_version: 1,
      detail: {
        duration: "client_review",
        kind: "drawing",
        work_package_id: wp.A,
        value: shown?.value,
        level: "scope",
        window_k: 10,
        minimum_m: 5,
      },
    });
    // The fallback to the kind is a calibrated value too; a duration with no value is not.
    await must(send(p.owner.db, wp.B, "datasheet", "client_review"));
    expect(code(await send(p.owner.db, wp.A, "drawing", "reply_time"))).toBe("42501");
    // A limited account (package A) reports on its package, not on another; an office nothing.
    await must(send(p.limited.db, wp.A, "drawing", "client_review"));
    expect(code(await send(p.limited.db, wp.B, "datasheet", "client_review"))).toBe("42501");
    expect(code(await send(p.do1.db, wp.A, "drawing", "client_review"))).toBe("42501");
    // A locator that is not one, and the stored path, are refused alike.
    expect(code(await send(p.owner.db, "not-a-uuid", "drawing", "client_review"))).toBe("42501");
    expect(
      code(
        await p.owner.db.rpc("send_feedback", {
          p_subject_kind: "duration_value",
          p_subject_id: p.projectId,
          p_category: "wrong",
        }),
      ),
    ).toBe("42501");
  });

  it("follows the window K and the minimum M a manager records", async () => {
    expect(
      code(
        await p.checker.db.rpc("set_calibration_setting", {
          p_project_id: p.projectId,
          p_window_k: 3,
          p_minimum_m: 3,
        }),
      ),
    ).toBe("42501");
    await must(
      p.owner.db.rpc("set_calibration_setting", {
        p_project_id: p.projectId,
        p_window_k: 3,
        p_minimum_m: 3,
      }),
    );
    const rows = await resolved(p.owner.db);
    // Window: the 3 latest ends, A4 B (10, 03-15), A5 (12, 03-13), A4 A (20, 02-25): median 12;
    // A6 (42 > 12, started 03-20) is added: 10, 12, 20, 42, element 2 is 20.
    expect(scopeRow(rows, wp.A, "drawing", "client_review")).toMatchObject({
      value: 20,
      n: 3,
      open_counted: 1,
    });
    // Replies now reach M = 3: 5, 7, 8, element 1 is 7. Cycles: the 3 latest ends are A4 (2),
    // A5 (1), A3 (1): element 1 is 1, so the margin is (1 - 1) x (20 + 7) = 0.
    expect(scopeRow(rows, wp.A, "drawing", "reply_time")).toMatchObject({
      value: 7,
      level: "scope",
    });
    expect(scopeRow(rows, wp.A, "drawing", "review_cycles")).toMatchObject({ value: 1 });
    expect(scopeRow(rows, wp.A, "drawing", "resubmission_margin")).toMatchObject({
      value: 0,
      level: "computed",
      components: { cycles: 1, review: 20, reply: 7 },
    });
    await must(
      p.owner.db.rpc("set_calibration_setting", {
        p_project_id: p.projectId,
        p_window_k: 10,
        p_minimum_m: 5,
      }),
    );
  });

  it("falls back to the value entered with the contract's citation, then wins with an override", async () => {
    await piece(
      p.owner.db,
      p.projectId,
      "ccap",
      [],
      "Le maitre d'oeuvre dispose de 21 jours pour viser chaque document.",
    );
    const fragment = ownerSql(`select f.id from public.fragment f
      where f.project_id = '${p.projectId}' and f.text like '%dispose de 21 jours%'`);
    // The passage must be in the fragment, word for word.
    expect(
      code(
        await p.owner.db.rpc("set_project_duration", {
          p_project_id: p.projectId,
          p_duration: "client_review",
          p_days: 21,
          p_fragment_id: fragment,
          p_passage: "dispose de 22 jours",
        }),
      ),
    ).toBe("23514");
    await must(
      p.owner.db.rpc("set_project_duration", {
        p_project_id: p.projectId,
        p_duration: "client_review",
        p_days: 21,
        p_fragment_id: fragment,
        p_passage: "dispose de 21 jours",
      }),
    );
    await must(
      p.owner.db.rpc("set_remark_due_rule", {
        p_project_id: p.projectId,
        p_basis: "calibrated",
        p_delay_days: 10,
      }),
    );
    let rows = await resolved(p.owner.db);
    // No method statement anywhere: the value the contract sets, with its passage.
    expect(scopeRow(rows, wp.A, "method_statement", "client_review")).toMatchObject({
      value: 21,
      level: "entered",
      entered_source: "contract",
      entered_passage: "dispose de 21 jours",
    });
    // The reply now falls back to the rule's 10 days; the margin is (2 - 1) x (14 + 10).
    expect(scopeRow(rows, wp.A, "drawing", "reply_time")).toMatchObject({
      value: 10,
      level: "entered",
    });
    expect(scopeRow(rows, wp.A, "drawing", "resubmission_margin")).toMatchObject({
      value: 24,
      level: "computed",
    });

    // An override of package A's drawings wins, recorded with its author and reason.
    const overrideId = await must(
      p.owner.db.rpc("set_duration_override", {
        p_project_id: p.projectId,
        p_duration: "client_review",
        p_value: 28,
        p_reason: "Client closed in August",
        p_work_package_id: wp.A,
        p_kind: "drawing",
      }),
    );
    const row = await must(
      p.owner.db.from("duration_override").select("*").eq("id", overrideId).single(),
    );
    expect(row).toMatchObject({ decided_by: p.owner.userId, reason: "Client closed in August" });
    rows = await resolved(p.owner.db);
    expect(scopeRow(rows, wp.A, "drawing", "client_review")).toMatchObject({
      value: 28,
      level: "override",
      calibrated_value: 14,
      override_reason: "Client closed in August",
    });
    expect(scopeRow(rows, wp.A, "drawing", "resubmission_margin")).toMatchObject({ value: 38 });
    // Package B is untouched; a limited account may not set a project scope.
    expect(scopeRow(rows, wp.B, "drawing", "client_review")).toMatchObject({ value: 14 });
    expect(
      code(
        await p.limited.db.rpc("set_duration_override", {
          p_project_id: p.projectId,
          p_duration: "client_review",
          p_value: 1,
          p_reason: "x",
          p_work_package_id: wp.A,
        }),
      ),
    ).toBe("42501");
    // A limited account (package A) never reads another package's override, nor its reason.
    await must(
      p.owner.db.rpc("set_duration_override", {
        p_project_id: p.projectId,
        p_duration: "client_review",
        p_value: 35,
        p_reason: "Package B reviewed by the fire officer",
        p_work_package_id: wp.B,
        p_kind: "drawing",
      }),
    );
    expect(scopeRow(await resolved(p.owner.db), wp.B, "drawing", "client_review")).toMatchObject({
      value: 35,
      override_reason: "Package B reviewed by the fire officer",
    });
    expect(
      (await resolved(p.limited.db)).some(
        (r) => r.override_reason === "Package B reviewed by the fire officer",
      ),
    ).toBe(false);
    // A passage cited from a piece of package B only: its reader gets the days, not the passage.
    await piece(
      p.owner.db,
      p.projectId,
      "ccap",
      [wp.B],
      "Une marge de reprise de 7 jours est prevue au lot B.",
    );
    const fragmentB = ownerSql(`select f.id from public.fragment f
      where f.project_id = '${p.projectId}' and f.text like '%marge de reprise de 7 jours%'`);
    await must(
      p.owner.db.rpc("set_project_duration", {
        p_project_id: p.projectId,
        p_duration: "resubmission_margin",
        p_days: 7,
        p_fragment_id: fragmentB,
        p_passage: "marge de reprise de 7 jours",
      }),
    );
    expect(
      scopeRow(await resolved(p.owner.db), null, "drawing", "resubmission_margin"),
    ).toMatchObject({ entered_days: 7, entered_passage: "marge de reprise de 7 jours" });
    expect(
      scopeRow(await resolved(p.limited.db), null, "drawing", "resubmission_margin"),
    ).toMatchObject({ entered_days: 7, entered_source: "contract", entered_passage: null });
    expect(
      code(
        await p.limited.db
          .from("project_duration_value")
          .select("citation_passage")
          .eq("project_id", p.projectId),
      ),
    ).toBe("42501");
    // Withdrawn: back to the calibrated value.
    await must(
      p.owner.db.rpc("set_duration_override", {
        p_project_id: p.projectId,
        p_duration: "client_review",
        p_value: null as unknown as number,
        p_reason: "Holidays over",
        p_work_package_id: wp.A,
        p_kind: "drawing",
      }),
    );
    expect(scopeRow(await resolved(p.owner.db), wp.A, "drawing", "client_review")).toMatchObject({
      value: 14,
      level: "scope",
    });
  });

  it("shows the observations behind a value, each with its entry, as far as the reader reads", async () => {
    const all = await must(
      p.owner.db.rpc("duration_observations", {
        p_project_id: p.projectId,
        p_duration: "client_review",
        p_kind: "datasheet",
        p_all_packages: true,
        p_today: TODAY,
      }),
    );
    expect(all.map((o) => o.value).sort((a, b) => a - b)).toEqual([15, 18, 21, 25, 30, 40]);
    // The limited account reads package A only: two of the six.
    const mine = await must(
      p.limited.db.rpc("duration_observations", {
        p_project_id: p.projectId,
        p_duration: "client_review",
        p_kind: "datasheet",
        p_all_packages: true,
        p_today: TODAY,
      }),
    );
    expect(mine.map((o) => o.code).sort()).toEqual(["DS-5", "DS-6"]);
    expect(
      await must(
        p.do1.db.rpc("duration_observations", {
          p_project_id: p.projectId,
          p_duration: "client_review",
          p_kind: "drawing",
          p_work_package_id: wp.A,
          p_today: TODAY,
        }),
      ),
    ).toEqual([]);
  });

  it("ranks by the latest date to send counted with the calibrated delays", async () => {
    // P: package A drawing, needed 2026-06-30: 14 d review and (2 - 1) x (14 + 10) = 24 d
    // margin, send by 2026-05-23. Q: package B datasheet, needed 2026-06-20: 25 d review (the
    // kind), cycles 1 so no margin, send by 2026-05-26. With the 21 d entered for both and no
    // margin, Q (05-30) would come before P (06-09).
    const P = await entry(p.owner.db, "A-DRW-P", "drawing", wp.A);
    const Q = await entry(p.owner.db, "B-DS-Q", "datasheet", wp.B);
    for (const [id, on] of [
      [P, "2026-06-30"],
      [Q, "2026-06-20"],
    ] as const)
      await must(
        p.owner.db.rpc("set_needed_by", { p_entry_id: id, p_needed_on: on, p_need: "site" }),
      );
    const rows = await readRegister(p.owner.db, p.projectId);
    const byId = new Map(rows.map((r) => [r.entryId, r]));
    expect(byId.get(P)?.latestSubmit).toMatchObject({
      on: "2026-05-23",
      reviewDays: 14,
      reviewLevel: "scope",
      marginDays: 24,
      marginLevel: "computed",
    });
    expect(byId.get(Q)?.latestSubmit).toMatchObject({
      on: "2026-05-26",
      reviewDays: 25,
      reviewLevel: "kind",
      marginDays: 0,
    });
    const order = rank(rows.filter((r) => r.entryId === P || r.entryId === Q)).map((r) => r.code);
    expect(order).toEqual(["A-DRW-P", "B-DS-Q"]);
    // One entry's own value wins for it alone and moves its margin: (2 - 1) x (30 + 10).
    // Whoever may set its needed-by date, which is a lead's: not the limited contributor.
    const entryOverride = (db: Db) =>
      db.rpc("set_duration_override", {
        p_project_id: p.projectId,
        p_duration: "client_review",
        p_value: 30,
        p_reason: "Fire safety review by a second office",
        p_entry_id: P,
      });
    expect(code(await entryOverride(p.limited.db))).toBe("42501");
    await must(entryOverride(p.owner.db));
    const calibration = await readCalibration(p.owner.db, p.projectId);
    const own = forEntry(
      new DurationTable(calibration.rows),
      wp.A,
      "drawing",
      calibration.entryOverrides[P] ?? [],
    );
    expect(own.client_review).toEqual({ value: 30, level: "entry" });
    expect(own.resubmission_margin).toEqual({ value: 40, level: "computed" });
    const again = await readRegister(p.owner.db, p.projectId);
    // 2026-06-30 minus 30 + 40 days.
    expect(again.find((r) => r.entryId === P)?.latestSubmit?.on).toBe("2026-04-21");
  });

  it("never moves a communicated due date: the new date is proposed, accepted only by a person", async () => {
    // A remark of A1's index B, returned 2026-02-03: the calibrated reply falls back to 10 days.
    const returnDoc = ownerSql(`select r.document_id from public.review_return r
      join public.submission s on s.id = r.submission_id
      where s.project_id = '${p.projectId}' and s.document_code = 'A-DRW-1' and s.revision = 'B'`);
    const newRemark = (ordinal: number): string =>
      ownerSql(`set session_replication_role = replica;
        insert into public.comment (project_id, document_id, ordinal, anchor, original_text,
          work_package_id)
        values ('${p.projectId}', '${returnDoc}', ${ordinal},
          '{"kind": "cell", "sheet": "Visa", "cell": "C${ordinal}"}', 'Remarque ${ordinal}.',
          '${wp.A}')
        returning id`).match(/[0-9a-f-]{36}/)?.[0] as string;
    const remark = newRemark(1);
    const other = newRemark(2);
    const follow = async (id: string) =>
      (await must(p.owner.db.rpc("remark_follow_up", { p_project_id: p.projectId }))).find(
        (r) => r.comment_id === id,
      );
    expect(await follow(remark)).toMatchObject({
      due_on: "2026-02-13",
      due_source: "calibrated",
      due_days: 10,
      due_from: "2026-02-03",
      proposed_on: null,
    });
    // The export communicates it; the other is confirmed by a person.
    expect(
      await must(
        p.owner.db.rpc("freeze_exported_due", {
          p_project_id: p.projectId,
          p_comment_ids: [remark],
        }),
      ),
    ).toBe(1);
    await must(p.owner.db.rpc("confirm_remark_due", { p_comment_id: other }));
    expect(code(await p.owner.db.rpc("confirm_remark_due", { p_comment_id: other }))).toBe("AR111");
    // The history moves: a person sets package A's drawing reply to 14 days.
    await must(
      p.owner.db.rpc("set_duration_override", {
        p_project_id: p.projectId,
        p_duration: "reply_time",
        p_value: 14,
        p_reason: "Replies take two weeks here",
        p_work_package_id: wp.A,
        p_kind: "drawing",
      }),
    );
    for (const [id, origin] of [
      [remark, "exported"],
      [other, "confirmed"],
    ] as const)
      expect(await follow(id)).toMatchObject({
        due_on: "2026-02-13",
        due_source: "frozen",
        due_origin: origin,
        proposed_on: "2026-02-17",
        proposed_days: 14,
        proposed_from: "2026-02-03",
      });
    // Accepting a date that is no longer the proposal is refused; the shown one is recorded.
    expect(
      code(
        await p.owner.db.rpc("accept_due_proposal", {
          p_comment_id: remark,
          p_expected_on: "2026-02-16",
        }),
      ),
    ).toBe("AR111");
    expect(
      code(
        await p.do1.db.rpc("accept_due_proposal", {
          p_comment_id: remark,
          p_expected_on: "2026-02-17",
        }),
      ),
    ).toBe("42501");
    await must(
      p.owner.db.rpc("accept_due_proposal", { p_comment_id: remark, p_expected_on: "2026-02-17" }),
    );
    expect(await follow(remark)).toMatchObject({
      due_on: "2026-02-17",
      due_source: "frozen",
      due_origin: "accepted",
      proposed_on: null,
    });
    const stored = await must(
      p.owner.db
        .from("remark_due")
        .select("due_on, origin, decided_by")
        .eq("comment_id", remark)
        .order("seq"),
    );
    expect(stored).toEqual([
      { due_on: "2026-02-13", origin: "exported", decided_by: p.owner.userId },
      { due_on: "2026-02-17", origin: "accepted", decided_by: p.owner.userId },
    ]);
  });
});
