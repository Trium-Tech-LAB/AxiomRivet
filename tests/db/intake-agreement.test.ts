import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { agreementLines, agreementRow, agreementTotals } from "@/lib/intake/agreement";
import { formatAgreement, intakeAgreement } from "../../evals/lib/intake-agreement";
import { digest, newUser, ownerSql } from "./helpers";
import { newProject } from "./intake-fixtures";

// R131 (Done when): the counts are exact on a fabricated set with known corrections; no row or
// output holds a file name, a path or a label. Every row below is invented.

const CANARY = "Canari-R131-x7Q";
let owner: Awaited<ReturnType<typeof newUser>>;
let projectId: string;

/** One staged proposal, at a time given in minutes from now (negative: in the past). */
function stage(sha: string, kind: string | null, origin: "rule" | "model" | null, minutes: number) {
  const model = origin === "model" ? "'fab-model', 'classify-3'" : "null, null";
  const label = kind === "other" ? `'${CANARY} label'` : "null";
  ownerSql(`insert into public.intake_file (project_id, batch_id, ordinal, path, file_name, sha256,
      byte_size, kind, kind_label, origin, model, prompt_version, created_by, created_at)
    values ('${projectId}', gen_random_uuid(), 0, '${CANARY}/dir/${sha}.pdf', '${CANARY} ${sha}.pdf',
      '${sha}', 10, ${kind ? `'${kind}'` : "null"}, ${label}, ${origin ? `'${origin}'` : "null"},
      ${model}, '${owner.userId}', now() + interval '${minutes} minutes')`);
}

/** The document a person confirmed the file as. */
function confirm(sha: string, kind: string, minutes: number) {
  const label = kind === "other" ? `'${CANARY} confirmed label'` : "null";
  // As the person, so that the baseline's own row records who imported it.
  ownerSql(`begin;
    select set_config('request.jwt.claims', '{"sub":"${owner.userId}"}', true);
    insert into public.document (project_id, type, file_name, sha256, storage_path,
      piece_kind, piece_kind_label, phase, imported_at)
    values ('${projectId}', 'specification', '${CANARY} ${sha}.pdf', '${sha}',
      '${projectId}/${sha}', '${kind}', ${label}, 'contract', now() + interval '${minutes} minutes');
    commit;`);
}

beforeAll(async () => {
  owner = await newUser();
  ({ projectId } = await newProject(owner.db));
  const at = (kind: string | null, origin: "rule" | "model" | null, confirmed: string | null) => {
    const sha = digest();
    stage(sha, kind, origin, -60);
    if (confirmed) confirm(sha, confirmed, -30);
  };
  for (let i = 0; i < 4; i++) at("cctp", "rule", "cctp");
  at("cctp", "rule", "ccap");
  for (let i = 0; i < 2; i++) at("drawing", "rule", "drawing");
  at("drawing", "rule", null);
  for (let i = 0; i < 2; i++) at("technical_note", "model", "technical_note");
  at("technical_note", "model", "drawing");
  at("technical_note", "model", "other");
  at(null, null, "schedule");
  at(null, null, null);
  // Staged twice before its confirmation: the later proposal counts, once.
  const twice = digest();
  stage(twice, "drawing", "rule", -90);
  stage(twice, "cctp", "rule", -60);
  confirm(twice, "cctp", -30);
  // Staged again once its document existed (an already known file): its earlier proposal counts.
  const known = digest();
  stage(known, "cctp", "rule", -60);
  confirm(known, "cctp", -30);
  stage(known, "drawing", "rule", -10);
}, 120_000);

describe("the agreement between proposals and confirmations", () => {
  it("counts exactly on a fabricated set with known corrections", async () => {
    const rows = await intakeAgreement(owner.db, projectId);
    expect(agreementTotals(rows)).toEqual({
      confirmed: 10,
      corrected: 3,
      unclassifiedThenConfirmed: 1,
      unconfirmed: 2,
    });
    const line = (kind: string | null, origin: string | null) =>
      agreementLines(rows).find((l) => l.proposedKind === kind && l.origin === origin);
    expect(line("cctp", "rule")).toEqual({
      proposedKind: "cctp",
      origin: "rule",
      confirmed: 6,
      corrected: 1,
      unconfirmed: 0,
      correctedTo: [{ kind: "ccap", files: 1 }],
    });
    expect(line("drawing", "rule")).toMatchObject({ confirmed: 2, corrected: 0, unconfirmed: 1 });
    expect(line("technical_note", "model")).toMatchObject({
      confirmed: 2,
      corrected: 2,
      correctedTo: expect.arrayContaining([
        { kind: "drawing", files: 1 },
        { kind: "other", files: 1 },
      ]),
    });
    expect(line(null, null)).toMatchObject({
      confirmed: 0,
      corrected: 1,
      unconfirmed: 1,
      correctedTo: [{ kind: "schedule", files: 1 }],
    });
    expect(rows.filter((r) => r.origin === "model").map((r) => [r.model, r.promptVersion])).toEqual(
      Array(3).fill(["fab-model", "classify-3"]),
    );
    const printed = formatAgreement(rows);
    expect(printed[0]).toBe(
      "intake_agreement: confirmed as proposed 10/13 76.9 %, corrected 3, unclassified then confirmed 1, not confirmed 2",
    );
    expect(printed).toContain("  model fab-model classify-3: confirmed as proposed 2/4 50.0 %");
  });

  it("holds no file name, path or label in a row or the report", async () => {
    const { data, error } = await owner.db.rpc("intake_agreement", { p_project_id: projectId });
    expect(error).toBeNull();
    expect(JSON.stringify(data)).not.toContain(CANARY);
    expect(formatAgreement((data ?? []).map(agreementRow)).join("\n")).not.toContain(CANARY);
    expect(
      ownerSql(`select string_agg(a.attname, ',' order by a.attnum) from pg_proc p,
        unnest(p.proargnames) with ordinality as a(attname, attnum)
        where p.proname = 'intake_agreement'`),
    ).toBe("p_project_id,proposed_kind,origin,model,prompt_version,outcome,confirmed_kind,files");
  });

  it("is read by the project's members, and over the deployment by its administrators only", async () => {
    const stranger = await newUser();
    const theirs = await stranger.db.rpc("intake_agreement", { p_project_id: projectId });
    expect(theirs.error?.code).toBe("42501");
    const all = await owner.db.rpc("intake_agreement", {});
    expect(all.error?.code).toBe("42501");
    const admin = await newUser();
    const grant = (action: string) =>
      ownerSql(`insert into public.deployment_admin_grant (user_id, action, display_name,
        granted_by_name) values ('${admin.userId}', '${action}', 'Agreement ${randomUUID()}',
        'Agreement test')`);
    grant("grant");
    try {
      const deployment = await admin.db.rpc("intake_agreement", {});
      expect(deployment.error).toBeNull();
      const total = (deployment.data ?? []).reduce((n, r) => n + r.files, 0);
      expect(total).toBeGreaterThanOrEqual(16);
    } finally {
      grant("revoke");
    }
  });
});
