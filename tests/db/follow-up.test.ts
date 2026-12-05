import { beforeAll, describe, expect, it } from "vitest";
import { type AccessProject, accessProject } from "./access-setup";
import { done, ok } from "./checks-setup";
import { type Db, digest, newUser, serviceClient } from "./helpers";

// R37 (step 47 of docs/PLAN-v3.md, decisions D4 and D5): remark follow-up. Fabricated remarks.

const CHECK_VIOLATION = "23514";
const PERMISSION_DENIED = "42501";
const code = (r: { error: { code?: string } | null }) => r.error?.code;

let p: AccessProject;
let stranger: Awaited<ReturnType<typeof newUser>>;
/** A remark of package B, which the limited account does not read. */
let remarkB: string;

const followRows = async (db: Db) =>
  ok(await db.rpc("remark_follow_up", { p_project_id: p.projectId }));
const follow = async (db: Db, commentId: string) =>
  (await followRows(db)).find((r) => r.comment_id === commentId);

const status = (
  db: Db,
  commentId: string,
  s: "open" | "answered" | "closed" | "reopened",
  source: "review_code" | "written_acceptance" | "meeting_minutes" | "note",
  extra: { code?: string; documentId?: string; note?: string } = {},
) =>
  db.rpc("record_remark_status", {
    p_comment_id: commentId,
    p_status: s,
    p_source: source,
    ...(extra.code && { p_review_code: extra.code }),
    ...(extra.documentId && { p_source_document_id: extra.documentId }),
    ...(extra.note && { p_note: extra.note }),
  });

beforeAll(async () => {
  [p, stranger] = await Promise.all([accessProject(), newUser()]);
  const returnB = p.returns.b;
  remarkB = ok(
    await p.owner.db.from("comment").select("id").eq("document_id", returnB).single(),
  ).id;
  done(
    await p.owner.db.rpc("set_work_package", {
      p_table: "comment",
      p_row_id: remarkB,
      p_work_package_id: p.wp.B,
    }),
  );
});

describe("a follow-up status is a person's act (R37)", () => {
  it("is never written without a signed-in person", async () => {
    const service = serviceClient();
    const row = {
      project_id: p.projectId,
      comment_id: p.comment.id,
      status: "closed" as const,
      source: "note" as const,
      note: "Written by no one.",
      decided_by: p.owner.userId,
    };
    // Not by the service role, neither directly nor through the function; not by a direct insert.
    expect(code(await service.from("remark_status").insert(row))).toBe(PERMISSION_DENIED);
    expect(code(await status(service, p.comment.id, "closed", "note", { note: "x" }))).toBe(
      PERMISSION_DENIED,
    );
    for (const call of [
      service.rpc("assign_remark", { p_comment_id: p.comment.id, p_assignee_id: p.owner.userId }),
      service.rpc("set_remark_due", { p_comment_id: p.comment.id, p_due_on: "2026-01-01" }),
      service.rpc("set_remark_due_rule", { p_project_id: p.projectId, p_basis: "sheet" }),
    ])
      expect(code(await call)).toBe(PERMISSION_DENIED);
    expect(code(await p.owner.db.from("remark_status").insert(row))).toBe(PERMISSION_DENIED);
    expect(
      code(
        await p.owner.db.from("remark_assignment").insert({
          project_id: p.projectId,
          comment_id: p.comment.id,
          assignee_id: p.owner.userId,
          decided_by: p.owner.userId,
        }),
      ),
    ).toBe(PERMISSION_DENIED);
    expect((await follow(p.owner.db, p.comment.id))?.status).toBe("open");
  });

  it("follows the transitions, each with its source, as inserted rows", async () => {
    const id = p.comment.id;
    // A source without what proves it.
    expect(code(await status(p.owner.db, id, "answered", "review_code"))).toBe(CHECK_VIOLATION);
    expect(code(await status(p.owner.db, id, "answered", "note"))).toBe(CHECK_VIOLATION);
    ok(await status(p.owner.db, id, "answered", "note", { note: "Reply sent with index B." }));
    expect(code(await status(p.owner.db, id, "answered", "note", { note: "again" }))).toBe(
      CHECK_VIOLATION,
    );
    expect(code(await status(p.owner.db, id, "open", "note", { note: "again" }))).toBe(
      CHECK_VIOLATION,
    );
    const closed = ok(await status(p.checker.db, id, "closed", "review_code", { code: "VSO" }));
    expect(code(await status(p.owner.db, id, "answered", "note", { note: "x" }))).toBe(
      CHECK_VIOLATION,
    );
    // Reopened from meeting minutes of the project only.
    const notMinutes = p.docs.cctpA;
    expect(
      code(await status(p.owner.db, id, "reopened", "meeting_minutes", { documentId: notMinutes })),
    ).toBe(CHECK_VIOLATION);
    const sha = digest();
    const minutes = ok(
      await p.owner.db.rpc("import_site_minutes", {
        p_project_id: p.projectId,
        p_file_name: "minutes-12.pdf",
        p_sha256: sha,
        p_storage_path: `${p.projectId}/${sha}`,
        p_fragments: [{ ordinal: 0, section_path: [], article: null, page: 1, text: "Point 4." }],
        p_meeting_number: "12",
        p_meeting_on: "2025-12-02",
      }),
    );
    ok(await status(p.owner.db, id, "reopened", "meeting_minutes", { documentId: minutes }));

    const row = await follow(p.checker.db, id);
    expect(row).toMatchObject({
      status: "reopened",
      status_source: "meeting_minutes",
      status_document_id: minutes,
      status_by: p.owner.userId,
    });
    const history = ok(
      await p.owner.db
        .from("remark_status")
        .select("status, source, review_code, decided_by")
        .eq("comment_id", id)
        .order("seq"),
    );
    expect(history.map((h) => h.status)).toEqual(["answered", "closed", "reopened"]);
    expect(history[1]).toMatchObject({ review_code: "VSO", decided_by: p.checker.userId });
    expect(
      code(await p.owner.db.from("remark_status").update({ note: "changed" }).eq("id", closed)),
    ).toBeDefined();
    expect(code(await p.owner.db.from("remark_status").delete().eq("id", closed))).toBeDefined();
    expect(
      ok(await p.owner.db.from("remark_status").select("id").eq("comment_id", id)),
    ).toHaveLength(3);
  });
});

describe("who follows a remark (R37)", () => {
  it("assigns a remark to an internal account that reads it", async () => {
    const assign = (db: Db, commentId: string, assignee: string | null) =>
      db.rpc("assign_remark", {
        p_comment_id: commentId,
        ...(assignee && { p_assignee_id: assignee }),
      });
    ok(await assign(p.owner.db, p.comment.id, p.limited.userId));
    expect((await follow(p.owner.db, p.comment.id))?.assignee_id).toBe(p.limited.userId);
    // The limited account does not read package B; a design office, a stranger, a revoked
    // account are no assignees.
    expect(code(await assign(p.owner.db, remarkB, p.limited.userId))).toBe(CHECK_VIOLATION);
    for (const who of [p.do1, stranger, p.revoked])
      expect(code(await assign(p.owner.db, p.comment.id, who.userId))).toBe(CHECK_VIOLATION);
    ok(await assign(p.owner.db, remarkB, p.checker.userId));
    done(await assign(p.owner.db, p.comment.id, null));
    expect((await follow(p.owner.db, p.comment.id))?.assignee_id).toBeNull();
  });

  it("lets internal accounts that read the remark record; design offices read nothing", async () => {
    // The limited account reads and follows package A, not B.
    expect(await follow(p.limited.db, p.comment.id)).toBeDefined();
    expect(await follow(p.limited.db, remarkB)).toBeUndefined();
    expect(code(await status(p.limited.db, remarkB, "answered", "note", { note: "x" }))).toBe(
      PERMISSION_DENIED,
    );
    // A design office that reads the remark of its package reads no follow-up and records none.
    expect(await followRows(p.do1.db)).toEqual([]);
    expect(ok(await p.do1.db.from("remark_status").select("id"))).toEqual([]);
    expect(ok(await p.do1.db.from("remark_assignment").select("id"))).toEqual([]);
    for (const who of [p.do1, stranger])
      expect(
        code(await status(who.db, p.comment.id, "answered", "note", { note: "Not ours." })),
      ).toBe(PERMISSION_DENIED);
    expect(ok(await stranger.db.from("remark_status").select("id"))).toEqual([]);
  });
});

describe("due dates and their source (R37, decision D5)", () => {
  it("reads the sheet's date, a delay after the return, or the remark's own date", async () => {
    const id = remarkB;
    // Default: the sheet's date; this remark's sheet gave none.
    expect(await follow(p.owner.db, id)).toMatchObject({ due_on: null, due_source: null });
    // Only a full account with the role sets the project's default.
    const rule = (db: Db, basis: "sheet" | "delay", days?: number) =>
      db.rpc("set_remark_due_rule", {
        p_project_id: p.projectId,
        p_basis: basis,
        ...(days && { p_delay_days: days }),
      });
    expect(code(await rule(p.limited.db, "delay", 10))).toBe(PERMISSION_DENIED);
    expect(code(await rule(p.checker.db, "delay", 10))).toBe(PERMISSION_DENIED);
    expect(code(await rule(p.owner.db, "delay"))).toBe(CHECK_VIOLATION);
    ok(await rule(p.owner.db, "delay", 10));
    // The return of package B is dated 2025-11-20 (register-setup).
    expect(await follow(p.owner.db, id)).toMatchObject({
      due_on: "2025-11-30",
      due_source: "delay",
      due_from: "2025-11-20",
    });
    ok(await p.owner.db.rpc("set_remark_due", { p_comment_id: id, p_due_on: "2026-01-15" }));
    expect(await follow(p.checker.db, id)).toMatchObject({
      due_on: "2026-01-15",
      due_source: "manual",
      due_from: null,
    });
    // Back to the project's default.
    ok(await p.owner.db.rpc("set_remark_due", { p_comment_id: id }));
    expect((await follow(p.owner.db, id))?.due_source).toBe("delay");
    // A return without a date: the delay gives no due date and says so (no date is made up).
    const plain = ok(
      await p.owner.db.rpc("import_comments", {
        p_project_id: p.projectId,
        p_type: "review_sheet",
        p_file_name: "visa-undated.xlsx",
        p_sha256: digest(),
        p_storage_path: `${p.projectId}/${digest()}`,
        p_source_entry_count: 1,
        p_skipped_entries: [],
        p_comments: [
          {
            ordinal: 0,
            anchor: { kind: "cell", sheet: "Visa", cell: "C2" },
            original_text: "Remarque sans date de retour.",
          },
        ],
      }),
    );
    const undated = ok(
      await p.owner.db.from("comment").select("id").eq("document_id", plain).single(),
    ).id;
    expect(await follow(p.owner.db, undated)).toMatchObject({
      due_on: null,
      due_source: "delay",
      due_from: null,
    });
    ok(await rule(p.owner.db, "sheet"));
    expect(await follow(p.owner.db, id)).toMatchObject({ due_on: null, due_source: null });
  });

  it("maps the work package and the due date of a review sheet at import", async () => {
    const documentId = ok(
      await p.owner.db.rpc("import_comments", {
        p_project_id: p.projectId,
        p_type: "review_sheet",
        p_file_name: "visa-mapped.xlsx",
        p_sha256: digest(),
        p_storage_path: `${p.projectId}/${digest()}`,
        p_source_entry_count: 4,
        p_skipped_entries: [],
        p_comments: [
          ["Preciser les debits.", " b ", "2026-02-01", "01/02/2026"],
          ["Coter les gaines.", "Lot A", null, null],
          ["Ajouter la legende.", "ZZ", null, "fin janvier"],
          ["Completer le cartouche.", null, null, null],
        ].map(([text, wp, dueOn, dueText], i) => ({
          ordinal: i,
          anchor: { kind: "cell", sheet: "Visa", cell: `C${i + 2}` },
          original_text: text,
          mapped_work_package: wp,
          mapped_due_on: dueOn,
          mapped_due_text: dueText,
        })),
      }),
    );
    const rows = ok(
      await p.owner.db
        .from("comment")
        .select("ordinal, work_package_id, mapped_work_package, mapped_due_on, mapped_due_text")
        .eq("document_id", documentId)
        .order("ordinal"),
    );
    expect(rows).toEqual([
      {
        ordinal: 0,
        work_package_id: p.wp.B,
        mapped_work_package: "b",
        mapped_due_on: "2026-02-01",
        mapped_due_text: "01/02/2026",
      },
      {
        ordinal: 1,
        work_package_id: p.wp.A,
        mapped_work_package: "Lot A",
        mapped_due_on: null,
        mapped_due_text: null,
      },
      {
        ordinal: 2,
        work_package_id: null,
        mapped_work_package: "ZZ",
        mapped_due_on: null,
        mapped_due_text: "fin janvier",
      },
      {
        ordinal: 3,
        work_package_id: null,
        mapped_work_package: null,
        mapped_due_on: null,
        mapped_due_text: null,
      },
    ]);
    const first = ok(
      await p.owner.db
        .from("comment")
        .select("id")
        .eq("document_id", documentId)
        .eq("ordinal", 0)
        .single(),
    ).id;
    expect(await follow(p.owner.db, first)).toMatchObject({
      due_on: "2026-02-01",
      due_source: "sheet",
    });
  });
});
