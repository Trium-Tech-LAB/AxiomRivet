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
const UNIQUE = "23505";
const CHECK = "23514";
const TAG_HIDDEN = [..."ACME TOWER"].map((c) => String.fromCodePoint(0xe0000 + c.charCodeAt(0)));
const ENV = {
  AXR_BUG_REPORT_URL: "https://reports.example.test/api/v1/reports",
} as NodeJS.ProcessEnv;

type Account = Awaited<ReturnType<typeof newUser>>;
let owner: Account;
let checker: Account;
let stranger: Account;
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

async function report(
  db: Db,
  comment = "The export button stayed disabled",
  screen = "/_app/projects/$projectId_/feedback",
) {
  return ok(
    await db.rpc("report_bug", {
      p_project_id: projectId,
      p_screen: screen,
      p_action: "Exporting the counts",
      p_comment: comment,
      p_app_version: "1.9.0",
    }),
  ) as string;
}

beforeAll(async () => {
  [owner, checker, stranger] = await Promise.all([newUser(), newUser(), newUser()]);
  // The stranger administers a project of its own, never this one.
  ok(await stranger.db.from("project").insert({ name: "Other" }).select().single());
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
  const send = (db: Db, id: string, comment: string, fetcher: typeof fetch, action = "") =>
    sendBugReport(db, { bugReportId: id, action, comment, locale: "en" }, ENV, fetcher);
  const attempts = (id: string) =>
    ownerSql(
      `select coalesce(string_agg(coalesce(o.state, 'pending'), ',' order by s.id), '')
         from public.bug_report_sent s left join public.bug_report_send_outcome o on o.sent_id = s.id
        where s.bug_report_id = '${id}'`,
    );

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

  it("records the five reviewed fields before they leave, then the receipt, once", async () => {
    const id = await report(checker.db, "Raw text with a name that the administrator removes");
    const receipt = randomUUID();
    const { seen, fetcher } = stub(201, { id: receipt });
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
    const body = {
      app_version: "1.9.0",
      screen: "/_app/projects/$projectId_/feedback",
      action: "Exporting",
      comment: "The export stayed disabled",
      locale: "fr",
    };
    expect(JSON.parse(String(seen[0]?.init.body))).toEqual(body);
    const recorded = ownerSql(
      `select json_build_object('app_version', s.app_version, 'screen', s.screen,
         'action', s.action, 'comment', s.comment, 'locale', s.locale, 'receipt', o.receipt)
         from public.bug_report_sent s join public.bug_report_send_outcome o on o.sent_id = s.id
        where s.bug_report_id = '${id}'`,
    );
    expect(JSON.parse(recorded)).toEqual({ ...body, receipt });
    const feedback = await readFeedback(owner.db, projectId);
    if (!feedback.allowed) throw new Error("not allowed");
    expect(feedback.bugs.find((b) => b.id === id)?.sent).toMatchObject({
      action: "Exporting",
      comment: "The export stayed disabled",
      state: "received",
    });

    expect(await send(owner.db, id, "Again", fetcher)).toEqual({
      ok: false,
      error: "already_sent",
    });
    expect(seen).toHaveLength(1);
  });

  it("is refused to anyone but an administrator of the report's project, before anything leaves", async () => {
    const id = await report(checker.db);
    const { seen, fetcher } = stub();
    for (const account of [checker, stranger]) {
      expect(await send(account.db, id, "Mine", fetcher)).toEqual({
        ok: false,
        error: "forbidden",
      });
      const direct = await account.db.rpc("begin_bug_report_send", {
        p_bug_report_id: id,
        p_app_version: "1.9.0",
        p_screen: "/_app",
        p_action: "",
        p_comment: "Forged",
        p_locale: "en",
      });
      expect(direct.error?.code).toBe(PERMISSION_DENIED);
      expect(ok(await account.db.from("bug_report_sent").select("id"))).toHaveLength(0);
      expect(ok(await account.db.from("bug_report_send_outcome").select("id"))).toHaveLength(0);
    }
    expect(seen).toHaveLength(0);
    expect(attempts(id)).toBe("");
  });

  it("keeps an address, an id or a hidden character from leaving", async () => {
    const id = await report(checker.db);
    const { seen, fetcher } = stub();
    for (const [comment, action, field] of [
      ["Write to someone@example.test", "", "comment"],
      [`Row ${randomUUID()} failed`, "", "comment"],
      ["Hidden\u202emark", "", "comment"],
      [`Export failed${TAG_HIDDEN.join("")}`, "", "comment"],
      ["Joined\u2060word", "", "comment"],
      ["Soft\u00adhyphen", "", "comment"],
      ["", "", "comment"],
      ["Fine", "x".repeat(201), "action"],
      ["Fine", "Arabic\u061cmark", "action"],
    ] as const) {
      expect(await send(owner.db, id, comment, fetcher, action), comment).toEqual({
        ok: false,
        error: "invalid",
        field,
      });
    }
    expect(seen).toHaveLength(0);
    expect(attempts(id)).toBe("");
  });

  it("sends only a screen that is one of the application's routes", async () => {
    const id = await report(checker.db, "Broken", "/_app/projects/Some-Tower-Site/Some-Code");
    const { seen, fetcher } = stub();
    expect(await send(owner.db, id, "Broken", fetcher)).toEqual({
      ok: false,
      error: "invalid",
      field: "screen",
    });
    expect(seen).toHaveLength(0);
  });

  it("records a refusal or a missing answer, and lets the report be sent again", async () => {
    const id = await report(checker.db);
    const refused = stub(400, { error: "invalid", field: "comment" });
    expect(await send(owner.db, id, "Refused", refused.fetcher)).toEqual({
      ok: false,
      error: "refused",
    });
    const failing: typeof fetch = async () => {
      throw new TypeError("network");
    };
    expect(await send(owner.db, id, "Down", failing)).toEqual({ ok: false, error: "unknown" });
    const busy = stub(503, {});
    expect(await send(owner.db, id, "Busy", busy.fetcher)).toEqual({
      ok: false,
      error: "unknown",
    });
    const feedback = await readFeedback(owner.db, projectId);
    if (!feedback.allowed) throw new Error("not allowed");
    expect(feedback.bugs.find((b) => b.id === id)?.sent).toMatchObject({
      comment: "Busy",
      state: "unknown",
    });
    expect(await send(owner.db, id, "Received", stub().fetcher)).toEqual({ ok: true });
    expect(attempts(id)).toBe("refused,unknown,unknown,received");
  });

  it("refuses a second send while one is in flight", async () => {
    const id = await report(checker.db);
    const begun = await owner.db.rpc("begin_bug_report_send", {
      p_bug_report_id: id,
      p_app_version: "1.9.0",
      p_screen: "/_app",
      p_action: "",
      p_comment: "First",
      p_locale: "en",
    });
    expect(begun.error).toBeNull();
    const { seen, fetcher } = stub();
    expect(await send(owner.db, id, "Second", fetcher)).toEqual({
      ok: false,
      error: "already_sent",
    });
    expect(seen).toHaveLength(0);

    // Only the account that made the attempt records its answer, once.
    const other = await stranger.db.rpc("end_bug_report_send", {
      p_sent_id: begun.data as number,
      p_state: "refused",
    });
    expect(other.error?.code).toBe(PERMISSION_DENIED);
    expect(
      (
        await owner.db.rpc("end_bug_report_send", {
          p_sent_id: begun.data as number,
          p_state: "refused",
        })
      ).error,
    ).toBeNull();
    const twice = await owner.db.rpc("end_bug_report_send", {
      p_sent_id: begun.data as number,
      p_state: "refused",
    });
    expect(twice.error?.code).toBe(UNIQUE);
  });

  it("keeps, in the database too, a hidden character or an address out of what is recorded", async () => {
    const id = await report(checker.db);
    for (const comment of [`Fine${TAG_HIDDEN.join("")}`, "Write to someone@example.test"]) {
      const direct = await owner.db.rpc("begin_bug_report_send", {
        p_bug_report_id: id,
        p_app_version: "1.9.0",
        p_screen: "/_app",
        p_action: "",
        p_comment: comment,
        p_locale: "en",
      });
      expect(direct.error?.code, comment).toBe(CHECK);
    }
  });

  it("is insert-only", () => {
    for (const table of ["bug_report_sent", "bug_report_send_outcome"]) {
      const row = ownerSql(`select max(id) from public.${table}`);
      expect(() => ownerSql(`delete from public.${table} where id = ${row}`)).toThrow();
    }
    const row = ownerSql("select max(id) from public.bug_report_sent");
    expect(() =>
      ownerSql(`update public.bug_report_sent set comment = 'changed' where id = ${row}`),
    ).toThrow();
  });
});
