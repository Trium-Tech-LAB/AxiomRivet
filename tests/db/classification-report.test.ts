import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prepareLearningReport, sendLearningReport } from "@/lib/intake/learning-report.server";
import { digest, newUser, ownerSql } from "./helpers";
import { newProject } from "./intake-fixtures";

// R136 (Done when): a fabricated client name or any word outside the vocabulary never appears in
// a report; nothing is sent without an administrator's action; with the setting off, nothing is
// prepared. Every name here is invented.

const ON = {
  AXR_CLASSIFICATION_REPORT_URL: "https://site.example.test/api/v1/classification-reports",
};
const CLIENT = `Dupontel${Math.floor(Math.random() * 1e6)}`;
let admin: Awaited<ReturnType<typeof newUser>>;
let owner: Awaited<ReturnType<typeof newUser>>;
const patterns: string[] = [];
const grant = (action: "grant" | "revoke") =>
  ownerSql(`insert into public.deployment_admin_grant (user_id, action, display_name,
    granted_by_name) values ('${admin.userId}', '${action}', 'Report Admin', 'Report test')`);
const sentCount = () => Number(ownerSql("select count(*) from public.classification_report_sent"));

beforeAll(async () => {
  [admin, owner] = await Promise.all([newUser(), newUser()]);
  grant("grant");
  const { projectId } = await newProject(owner.db);
  const sha = digest();
  ownerSql(`begin;
    select set_config('request.jwt.claims', '{"sub":"${owner.userId}"}', true);
    insert into public.document (project_id, type, file_name, sha256, storage_path, piece_kind,
      piece_kind_label, phase)
    values ('${projectId}', 'specification', '${CLIENT} piece.pdf', '${sha}', '${projectId}/${sha}',
      'other', 'Rapport ${CLIENT} 2026', 'contract');
    commit;`);
  for (const [position, token] of [
    [2, "SYNTHESE"],
    [2, CLIENT.toUpperCase().slice(0, 12)],
  ] as const) {
    const { data, error } = await admin.db.rpc("validate_classification_pattern", {
      p_position: position,
      p_token: token,
      p_kind: "drawing",
      p_operator_name: "Report Admin",
    });
    if (error) throw error;
    patterns.push(data as string);
  }
}, 120_000);

afterAll(async () => {
  for (const id of patterns)
    await admin.db.rpc("withdraw_classification_pattern", {
      p_pattern_id: id,
      p_operator_name: "Report Admin",
    });
  grant("revoke");
});

describe("the classification report", () => {
  it("is not prepared with the setting off, nor for anyone but an administrator", async () => {
    expect(await prepareLearningReport(admin.db, {})).toEqual({ ok: false, error: "off" });
    expect(await prepareLearningReport(owner.db, ON)).toEqual({ ok: false, error: "forbidden" });
    expect(await sendLearningReport(admin.db, {}, {})).toEqual({ ok: false, error: "off" });
  });

  it("holds no client name and no word outside the vocabulary, and sends nothing by itself", async () => {
    const before = sentCount();
    const prepared = await prepareLearningReport(admin.db, ON);
    if (!prepared.ok) throw new Error(prepared.error);
    const body = JSON.stringify(prepared.report);
    expect(body).not.toContain(CLIENT.toUpperCase().slice(0, 8));
    expect(body.toUpperCase()).not.toContain(CLIENT.toUpperCase());
    expect(prepared.report.labels).toContainEqual({
      label: "RAPPORT <word> <n>",
      pieces: expect.any(Number),
    });
    expect(prepared.report.patterns).toContainEqual({
      position: 2,
      token: "SYNTHESE",
      kind: "drawing",
    });
    expect(sentCount()).toBe(before);
  });

  it("is recorded before it leaves, then what the site answered", async () => {
    const prepared = await prepareLearningReport(admin.db, ON);
    if (!prepared.ok) throw new Error(prepared.error);
    const receipt = crypto.randomUUID();
    let recordedFirst = false;
    let leftBody = "";
    const fetcher = (async (_url: URL, init: RequestInit) => {
      recordedFirst =
        ownerSql(`select count(*) from public.classification_report_sent s
          where not exists (select 1 from public.classification_report_send_outcome o
            where o.sent_id = s.id) and s.sent_by = '${admin.userId}'`) === "1";
      leftBody = String(init.body);
      return new Response(JSON.stringify({ id: receipt }), { status: 201 });
    }) as typeof fetch;
    expect(await sendLearningReport(admin.db, prepared.report, ON, fetcher)).toEqual({
      ok: true,
      receipt,
    });
    expect(recordedFirst).toBe(true);
    expect(JSON.parse(leftBody)).toEqual(prepared.report);
    expect(
      ownerSql(`select o.state || ',' || o.receipt from public.classification_report_send_outcome o
        join public.classification_report_sent s on s.id = o.sent_id
        where s.sent_by = '${admin.userId}'`),
    ).toBe(`received,${receipt}`);
  });

  it("refuses a body with a word outside the vocabulary, and anyone but an administrator", async () => {
    const before = sentCount();
    const never = (async () => {
      throw new Error("nothing should leave");
    }) as typeof fetch;
    const prepared = await prepareLearningReport(admin.db, ON);
    if (!prepared.ok) throw new Error(prepared.error);
    const forged = {
      ...prepared.report,
      labels: [{ label: `RAPPORT ${CLIENT.toUpperCase()}`, pieces: 1 }],
    };
    expect(await sendLearningReport(admin.db, forged, ON, never)).toEqual({
      ok: false,
      error: "invalid",
    });
    expect(await sendLearningReport(owner.db, prepared.report, ON, never)).toEqual({
      ok: false,
      error: "forbidden",
    });
    expect(sentCount()).toBe(before);
  });
});
