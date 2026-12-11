import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { readFeedback } from "@/lib/feedback/feedback.server";
import { sendBugReport } from "@/lib/feedback/send.server";
import { type Db, newUser, ownerSql } from "./helpers";

/**
 * A bug report sent to the project (docs/DEPLOY.md, "Bug reports sent to the project"): only where
 * the operator set the address, only by an administrator of the report's project, once, with the
 * five reviewed fields and nothing else. The project's address is a stub: nothing leaves.
 */
const PERMISSION_DENIED = "42501";
const ENV = {
  AXR_BUG_REPORT_URL: "https://reports.example.test/api/v1/reports",
} as NodeJS.ProcessEnv;

type Account = Awaited<ReturnType<typeof newUser>>;
let owner: Account;
let checker: Account;
let projectId: string;

const ok = <T>(r: { data: T; error: unknown }) => {
  if (r.error) throw r.error;
  return r.data;
};

/** A stub of the project's address: records each request and answers as told. */
function stub(status = 201, body: unknown = { id: randomUUID() }) {
  const seen: { url: string; init: RequestInit }[] = [];
  const fetcher: typeof fetch = async (url, init) => {
    seen.push({ url: String(url), init: init ?? {} });
    return new Response(JSON.stringify(body), { status });
  };
  return { seen, fetcher };
}

async function report(db: Db, comment = "The export button stayed disabled") {
  return ok(
    await db.rpc("report_bug", {
      p_project_id: projectId,
      p_screen: "/_app/projects/$projectId_/feedback",
      p_action: "Exporting the counts",
      p_comment: comment,
      p_app_version: "1.9.0",
    }),
  ) as string;
}

beforeAll(async () => {
  [owner, checker] = await Promise.all([newUser(), newUser()]);
  const project = ok(await owner.db.from("project").insert({ name: "Bugs" }).select().single());
  if (!project) throw new Error("no project");
  projectId = project.id;
  ok(
    await owner.db.rpc("grant_role", {
      p_project_id: projectId,
      p_email: checker.email,
      p_role: "checker",
    }),
  );
}, 60_000);

describe("sending a bug report to the project", () => {
  it("is off unless the operator set the address", async () => {
    const id = await report(checker.db);
    const { seen, fetcher } = stub();
    const result = await sendBugReport(
      owner.db,
      { bugReportId: id, action: "", comment: "x", locale: "en" },
      {} as NodeJS.ProcessEnv,
      fetcher,
    );
    expect(result).toEqual({ ok: false, error: "off" });
    expect(seen).toHaveLength(0);
    expect((await readFeedback(owner.db, projectId)).allowed).toBe(true);
  });

  it("sends the five reviewed fields once, and records exactly what was sent", async () => {
    const id = await report(checker.db, "Raw text with a name that the administrator removes");
    const { seen, fetcher } = stub();
    const sent = await sendBugReport(
      owner.db,
      {
        bugReportId: id,
        action: " Exporting ",
        comment: "The export stayed disabled",
        locale: "fr",
      },
      ENV,
      fetcher,
    );
    expect(sent).toEqual({ ok: true });
    expect(seen).toHaveLength(1);
    expect(seen[0]?.url).toBe(ENV.AXR_BUG_REPORT_URL);
    expect(seen[0]?.init.redirect).toBe("error");
    expect(seen[0]?.init.headers).toEqual({ "content-type": "application/json" });
    expect(JSON.parse(String(seen[0]?.init.body))).toEqual({
      app_version: "1.9.0",
      screen: "/_app/projects/$projectId_/feedback",
      action: "Exporting",
      comment: "The export stayed disabled",
      locale: "fr",
    });
    const feedback = await readFeedback(owner.db, projectId);
    if (!feedback.allowed) throw new Error("not allowed");
    expect(feedback.bugs.find((b) => b.id === id)?.sent).toMatchObject({
      action: "Exporting",
      comment: "The export stayed disabled",
    });

    const again = await sendBugReport(
      owner.db,
      { bugReportId: id, action: "", comment: "Again", locale: "fr" },
      ENV,
      fetcher,
    );
    expect(again).toEqual({ ok: false, error: "already_sent" });
    expect(seen).toHaveLength(1);
  });

  it("is refused to a member who is not an administrator, before anything is sent", async () => {
    const id = await report(checker.db);
    const { seen, fetcher } = stub();
    const result = await sendBugReport(
      checker.db,
      { bugReportId: id, action: "", comment: "Mine", locale: "en" },
      ENV,
      fetcher,
    );
    expect(result).toEqual({ ok: false, error: "forbidden" });
    expect(seen).toHaveLength(0);
    const direct = await checker.db.rpc("record_bug_report_sent", {
      p_bug_report_id: id,
      p_app_version: "1.9.0",
      p_screen: "/_app",
      p_action: "",
      p_comment: "Forged",
      p_locale: "en",
      p_receipt: randomUUID(),
    });
    expect(direct.error?.code).toBe(PERMISSION_DENIED);
    expect(ok(await checker.db.from("bug_report_sent").select("id"))).toHaveLength(0);
  });

  it("keeps an address, an id or a hidden character from leaving", async () => {
    const id = await report(checker.db);
    const { seen, fetcher } = stub();
    for (const [comment, action, field] of [
      ["Write to someone@example.test", "", "comment"],
      [`Row ${randomUUID()} failed`, "", "comment"],
      ["Hidden‮mark", "", "comment"],
      ["", "", "comment"],
      ["Fine", "x".repeat(201), "action"],
    ] as const) {
      const result = await sendBugReport(
        owner.db,
        { bugReportId: id, action, comment, locale: "en" },
        ENV,
        fetcher,
      );
      expect(result, comment).toEqual({ ok: false, error: "invalid", field });
    }
    expect(seen).toHaveLength(0);
  });

  it("records nothing when the project's address refuses or does not answer", async () => {
    const id = await report(checker.db);
    const refused = stub(400, { error: "invalid", field: "comment" });
    expect(
      await sendBugReport(
        owner.db,
        { bugReportId: id, action: "", comment: "Refused", locale: "en" },
        ENV,
        refused.fetcher,
      ),
    ).toEqual({ ok: false, error: "refused" });
    const failing: typeof fetch = async () => {
      throw new TypeError("network");
    };
    expect(
      await sendBugReport(
        owner.db,
        { bugReportId: id, action: "", comment: "Down", locale: "en" },
        ENV,
        failing,
      ),
    ).toEqual({ ok: false, error: "unreachable" });
    expect(
      ownerSql(`select count(*) from public.bug_report_sent where bug_report_id = '${id}'`),
    ).toBe("0");
  });

  it("is insert-only", () => {
    const row = ownerSql("select max(id) from public.bug_report_sent");
    expect(() =>
      ownerSql(`update public.bug_report_sent set comment = 'changed' where id = ${row}`),
    ).toThrow();
  });
});
