import { randomUUID } from "node:crypto";
import net from "node:net";
import { createServerClient } from "@supabase/ssr";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { runCheck } from "@/lib/checks/run.server";
import { reportBug, sendFeedback } from "@/lib/feedback/feedback.server";
import { requireUser } from "@/lib/supabase.server";
import { supabasePublishableKey, supabaseUrl } from "@/lib/supabase-config";
import { ductCheck, ok, projectWithAirVelocity } from "./checks-setup";
import { anonClient, type Db, ownerSql, serviceClient } from "./helpers";

// The request's cookies, as TanStack Start would hand them to the server functions' requireUser.
const { cookieJar } = vi.hoisted(() => ({ cookieJar: new Map<string, string>() }));
vi.mock("@tanstack/react-start/server", async (original) => ({
  ...(await original<typeof import("@tanstack/react-start/server")>()),
  getCookies: () => Object.fromEntries(cookieJar),
  setCookie: (name: string, value: string) => {
    cookieJar.set(name, value);
  },
}));

const PERMISSION_DENIED = "42501";
const CHECK_VIOLATION = "23514";

type Account = { db: Db; userId: string; email: string };

async function account(): Promise<Account> {
  const email = `test-${randomUUID()}@example.test`;
  const db = anonClient();
  const { data, error } = await db.auth.signUp({ email, password: `pw-${randomUUID()}` });
  if (error || !data.user) throw error ?? new Error("no user");
  return { db, userId: data.user.id, email };
}

const feedback = (
  db: Db,
  kind: "check_result" | "assessment" | "requirement_version",
  subjectId: string,
  category: "wrong" | "missed" | "unclear" = "wrong",
  comment?: string,
) =>
  db.rpc("send_feedback", {
    p_subject_kind: kind,
    p_subject_id: subjectId,
    p_category: category,
    ...(comment && { p_comment: comment }),
  });

/**
 * A socket-level guard: every outbound TCP connection of this process is recorded, and any to a
 * host other than the local Supabase API is refused before it is opened.
 */
const supabase = new URL(supabaseUrl);
const connections: string[] = [];
const originalConnect = net.Socket.prototype.connect;
function guardSockets() {
  net.Socket.prototype.connect = function (this: net.Socket, ...args: unknown[]) {
    // net.connect hands the socket its arguments normalized into an array: [options, callback].
    const [first, second] = (Array.isArray(args[0]) ? args[0] : args) as [unknown, unknown];
    const options =
      typeof first === "object" && first !== null
        ? (first as { host?: string; port?: number | string; path?: string })
        : { port: first as number, host: typeof second === "string" ? second : "localhost" };
    const target = options.path ?? `${options.host ?? "localhost"}:${options.port}`;
    connections.push(target);
    const local = ["127.0.0.1", "localhost", "::1"].includes(options.host ?? "localhost");
    if (options.path || !local || String(options.port) !== supabase.port)
      throw new Error(`outbound connection refused by the test guard: ${target}`);
    return (originalConnect as (...a: unknown[]) => net.Socket).apply(this, args);
  } as typeof net.Socket.prototype.connect;
}

describe("feedback and bug reports", () => {
  let owner: Account;
  let checker: Account;
  let outsider: Account;
  let otherAdmin: Account;
  let projectId: string;
  let resultId: string;
  let requirementVersionId: string;

  beforeAll(async () => {
    [owner, checker, outsider, otherAdmin] = await Promise.all([
      account(),
      account(),
      account(),
      account(),
    ]);
    const setup = await projectWithAirVelocity(owner.db);
    projectId = setup.projectId;
    requirementVersionId = setup.air.id as string;
    const { checkId } = await ductCheck(owner.db, projectId, setup.requirementId);
    await runCheck(owner.db, serviceClient(), owner.userId, checkId);
    resultId = ok(
      await owner.db.from("check_result").select("id").eq("check_id", checkId).single(),
    ).id;
    ok(
      await owner.db.rpc("grant_role", {
        p_project_id: projectId,
        p_email: checker.email,
        p_role: "checker",
      }),
    );
    // An administrator of another project.
    ok(await otherAdmin.db.from("project").insert({ name: "Other" }).select().single());
  }, 120_000);

  afterEach(() => {
    net.Socket.prototype.connect = originalConnect;
  });

  it("stamps the rule or feature that produced the result, and derives the project from it", async () => {
    const onResult = ok(await feedback(checker.db, "check_result", resultId, "unclear"));
    const onProposal = ok(
      await feedback(checker.db, "requirement_version", requirementVersionId, "missed", "A note"),
    );
    const rows = ok(
      await serviceClient()
        .from("feedback")
        .select("*")
        .in("id", [onResult, onProposal])
        .order("seq"),
    );
    expect(
      rows.map((r) => [
        r.project_id,
        r.subject_kind,
        r.subject_key,
        r.subject_version,
        r.author_id,
      ]),
    ).toEqual([
      [projectId, "check_result", "duct_air_velocity_max", 2, checker.userId],
      [projectId, "requirement_version", "requirement_proposal", 2, checker.userId],
    ]);
  });

  it("answers absent and not yours alike (42501), for every kind", async () => {
    for (const kind of ["check_result", "assessment", "requirement_version"] as const)
      expect((await feedback(owner.db, kind, randomUUID())).error?.code).toBe(PERMISSION_DENIED);
    expect((await feedback(outsider.db, "check_result", resultId)).error?.code).toBe(
      PERMISSION_DENIED,
    );
    expect((await feedback(anonClient(), "check_result", resultId)).error).not.toBeNull();
    expect(
      (
        await outsider.db.rpc("report_bug", {
          p_project_id: projectId,
          p_screen: "/_app/projects/$projectId",
          p_action: "",
          p_comment: "Not my project",
          p_app_version: "0.5.0",
        })
      ).error?.code,
    ).toBe(PERMISSION_DENIED);
  });

  it("is readable only by the project's administrators and the operator", async () => {
    const id = ok(await feedback(checker.db, "check_result", resultId, "wrong", "Fabricated"));
    const bug = ok(
      await checker.db.rpc("report_bug", {
        p_project_id: projectId,
        p_screen: "/_app/projects/$projectId_/checks",
        p_action: "Running a check",
        p_comment: "The button stayed disabled",
        p_app_version: "0.5.0-dev",
      }),
    );
    const read = async (db: Db) => ({
      feedback: ok(await db.from("feedback").select("id").eq("id", id)).length,
      bug: ok(await db.from("bug_report").select("id").eq("id", bug)).length,
      events: ok(
        await db
          .from("audit_event")
          .select("seq")
          .eq("project_id", projectId)
          .in("table_name", ["feedback", "bug_report"]),
      ).length,
    });
    // The author, a member who is not an administrator, does not read it back.
    expect(await read(checker.db)).toEqual({ feedback: 0, bug: 0, events: 0 });
    expect(await read(outsider.db)).toEqual({ feedback: 0, bug: 0, events: 0 });
    expect(await read(otherAdmin.db)).toEqual({ feedback: 0, bug: 0, events: 0 });
    const admin = await read(owner.db);
    expect([admin.feedback, admin.bug]).toEqual([1, 1]);
    expect(admin.events).toBeGreaterThanOrEqual(2);
    // The operator (service role) reads everything, a bug report outside any project included.
    const loose = ok(
      await checker.db.rpc("report_bug", {
        p_project_id: null as never,
        p_screen: "/_app/projects",
        p_action: "",
        p_comment: "Outside a project",
        p_app_version: "0.5.0-dev",
      }),
    );
    expect(ok(await owner.db.from("bug_report").select("id").eq("id", loose))).toHaveLength(0);
    expect(
      ok(await serviceClient().from("bug_report").select("id").in("id", [bug, loose])),
    ).toHaveLength(2);
  });

  it("is insert-only, and written through the functions alone", async () => {
    const id = ok(await feedback(checker.db, "check_result", resultId));
    const forged = {
      project_id: projectId,
      subject_kind: "check_result" as const,
      subject_id: resultId,
      subject_key: "duct_air_velocity_max",
      subject_version: 2,
      category: "wrong" as const,
      author_id: checker.userId,
    };
    expect((await owner.db.from("feedback").insert(forged)).error).not.toBeNull();
    expect((await serviceClient().from("feedback").insert(forged)).error?.code).toBe(
      PERMISSION_DENIED,
    );
    const service = serviceClient();
    expect(
      (await service.from("feedback").update({ category: "missed" }).eq("id", id)).error,
    ).not.toBeNull();
    expect((await service.from("feedback").delete().eq("id", id)).error).not.toBeNull();
    expect(ok(await service.from("feedback").select("category").eq("id", id).single())).toEqual({
      category: "wrong",
    });
  });

  it("bounds every text of a bug report, its application version included", async () => {
    const report = (appVersion: string) =>
      checker.db.rpc("report_bug", {
        p_project_id: projectId,
        p_screen: "/_app/projects",
        p_action: "",
        p_comment: "Fabricated",
        p_app_version: appVersion,
      });
    ok(await report("1".repeat(40)));
    for (const appVersion of ["1".repeat(41), "", "0.5 dev"])
      expect((await report(appVersion)).error?.code).toBe(CHECK_VIOLATION);
  });

  it("makes no outbound call from the server when feedback or a bug report is sent", async () => {
    // The checker's session in the request cookies, as the browser would send them.
    const { data: session } = await checker.db.auth.getSession();
    if (!session.session) throw new Error("no session");
    cookieJar.clear();
    const browser = createServerClient(supabaseUrl, supabasePublishableKey, {
      cookies: {
        getAll: () => [...cookieJar].map(([name, value]) => ({ name, value })),
        setAll: (cookies) => {
          for (const { name, value } of cookies) cookieJar.set(name, value);
        },
      },
    });
    ok(await browser.auth.setSession(session.session));

    guardSockets();
    // The guard is live: a connection anywhere else is refused before it opens (TEST-NET-1).
    await expect(fetch("http://192.0.2.1/")).rejects.toThrow();
    expect(connections).toContain("192.0.2.1:80");
    connections.length = 0;
    // The path of the server functions: requireUser reads the request cookies, checks the user
    // with Supabase Auth, then the handler sends.
    const { supabase: requestDb, user } = await requireUser();
    expect(user.id).toBe(checker.userId);
    expect(
      await sendFeedback(requestDb, {
        kind: "check_result",
        subjectId: resultId,
        category: "missed",
        comment: "Fabricated",
      }),
    ).toEqual({ ok: true });
    expect(
      await reportBug(requestDb, {
        projectId,
        screen: "/_app/projects/$projectId_/checks",
        comment: "Fabricated bug",
      }),
    ).toEqual({ ok: true });
    // Pooled sockets to Supabase may be reused; any other host would need a new one.
    for (const target of connections) expect(target).toMatch(new RegExp(`:${supabase.port}$`));
    net.Socket.prototype.connect = originalConnect;

    // Nor does the database: the feedback tables and the audit trail they write to carry only
    // their own triggers (no webhook, no pg_net call), the foreign-key ones aside, and no
    // extension that makes HTTP calls is installed.
    const triggers = ownerSql(
      `select c.relname || ':' || t.tgname from pg_trigger t join pg_class c on c.oid = t.tgrelid
       where not t.tgisinternal
         and c.relname in ('feedback', 'bug_report', 'feedback_triage', 'audit_event')
       order by 1`,
    ).split("\n");
    expect(triggers).toEqual([
      "audit_event:audit_event_refuse_delete",
      "audit_event:audit_event_refuse_truncate",
      "audit_event:audit_event_refuse_update",
      ...["bug_report", "feedback", "feedback_triage"].flatMap((table) => [
        `${table}:audit`,
        `${table}:${table}_refuse_delete`,
        `${table}:${table}_refuse_truncate`,
        `${table}:${table}_refuse_update`,
      ]),
    ]);
    expect(ownerSql("select count(*) from pg_extension where extname in ('pg_net', 'http')")).toBe(
      "0",
    );
  });

  describe("triage and export", () => {
    let reviewed: string;
    let unreviewed: string;

    beforeAll(async () => {
      reviewed = ok(await feedback(checker.db, "check_result", resultId, "wrong", "Reviewed note"));
      unreviewed = ok(
        await feedback(checker.db, "check_result", resultId, "unclear", "Private note"),
      );
    }, 120_000);

    const triage = (
      db: Db,
      feedbackId: string,
      decision: "confirmed" | "rejected" | "duplicate",
      reviewedComment: boolean,
      regressionTest?: string,
    ) =>
      db.rpc("triage_feedback", {
        p_feedback_id: feedbackId,
        p_decision: decision,
        p_comment_reviewed: reviewedComment,
        ...(regressionTest && { p_regression_test: regressionTest }),
      });

    it("is an administrator's decision, with a regression test path for a confirmed report", async () => {
      expect((await triage(checker.db, reviewed, "confirmed", true)).error?.code).toBe(
        PERMISSION_DENIED,
      );
      for (const path of [
        "src/x.test.ts",
        "tests/../x.test.ts",
        "tests/unit/x.ts",
        `tests/${"a".repeat(190)}.test.ts`, // over 200 characters
      ])
        expect((await triage(owner.db, reviewed, "confirmed", true, path)).error?.code).toBe(
          CHECK_VIOLATION,
        );
      expect(
        (await triage(owner.db, reviewed, "rejected", true, "tests/unit/x.test.ts")).error?.code,
      ).toBe(CHECK_VIOLATION);
      ok(await triage(owner.db, reviewed, "confirmed", true, "tests/unit/checks.test.ts"));
      ok(await triage(owner.db, unreviewed, "duplicate", false));
    });

    it("exports counts and categories only by default, a comment only once reviewed", async () => {
      const counts = ok(await owner.db.rpc("feedback_export", { p_project_id: projectId })) as {
        feedback: { category: string; triage: string; count: number }[];
        bug_reports: number;
        comments?: unknown;
      };
      expect(Object.keys(counts).sort()).toEqual(["bug_reports", "feedback"]);
      const text = JSON.stringify(counts);
      for (const comment of ["Reviewed note", "Private note", "Fabricated"])
        expect(text).not.toContain(comment);
      expect(counts.feedback).toContainEqual(
        expect.objectContaining({ category: "wrong", triage: "confirmed", count: 1 }),
      );
      expect(counts.feedback).toContainEqual(
        expect.objectContaining({ category: "unclear", triage: "duplicate", count: 1 }),
      );

      const withComments = ok(
        await owner.db.rpc("feedback_export", {
          p_project_id: projectId,
          p_reviewed_comments: true,
        }),
      ) as { comments: { comment: string }[] };
      expect(withComments.comments.map((c) => c.comment)).toEqual(["Reviewed note"]);
      expect(JSON.stringify(withComments)).not.toContain("Private note");

      // The latest triage wins: un-reviewing takes the comment out again.
      ok(await triage(owner.db, reviewed, "confirmed", false, "tests/unit/checks.test.ts"));
      const again = ok(
        await owner.db.rpc("feedback_export", {
          p_project_id: projectId,
          p_reviewed_comments: true,
        }),
      ) as { comments: unknown[] };
      expect(again.comments).toEqual([]);

      // Nobody but an administrator exports.
      expect(
        (await checker.db.rpc("feedback_export", { p_project_id: projectId })).error?.code,
      ).toBe(PERMISSION_DENIED);
    });
  });
});
