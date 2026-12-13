import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { nameTokens } from "@/lib/intake/patterns";
import { stageIntakeFiles } from "@/lib/intake/stage.server";
import { digest, newUser, ownerSql } from "./helpers";
import { newProject, pdf, stagedRows } from "./intake-fixtures";

// R133 (Done when): an unvalidated pattern changes no proposal; a validated one applies and is
// named as the origin; its validation and withdrawal are in the audit chain. Patterns belong to
// the whole deployment and are never deleted: each run has a token of its own. Every file is
// invented.

const TOKEN = `ZQ${Array.from({ length: 6 }, () => String.fromCharCode(65 + Math.floor(Math.random() * 26))).join("")}`;
let admin: Awaited<ReturnType<typeof newUser>>;
let owner: Awaited<ReturnType<typeof newUser>>;
let projectId: string;
const grant = (action: "grant" | "revoke") =>
  ownerSql(`insert into public.deployment_admin_grant (user_id, action, display_name,
    granted_by_name) values ('${admin.userId}', '${action}', 'Pattern Admin', 'Pattern test')`);

/** A file staged with a proposal, then confirmed by a person as another kind. */
function corrected(name: string, proposed: string | null, confirmed: string) {
  const sha = digest();
  ownerSql(`insert into public.intake_file (project_id, batch_id, ordinal, path, file_name, sha256,
      byte_size, kind, origin, created_by, created_at)
    values ('${projectId}', gen_random_uuid(), 0, '${name}', '${name}', '${sha}', 10,
      ${proposed ? `'${proposed}', 'rule'` : "null, null"}, '${owner.userId}',
      now() - interval '1 hour')`);
  ownerSql(`begin;
    select set_config('request.jwt.claims', '{"sub":"${owner.userId}"}', true);
    insert into public.document (project_id, type, file_name, sha256, storage_path, piece_kind,
      piece_kind_label, phase, imported_at)
    values ('${projectId}', 'specification', '${name}', '${sha}', '${projectId}/${sha}',
      '${confirmed}', ${confirmed === "other" ? "'Photo'" : "null"}, 'contract',
      now() - interval '30 minutes');
    commit;`);
}

const proposals = async () => {
  const { data, error } = await admin.db.rpc("classification_pattern_proposals");
  if (error) throw error;
  return (data ?? []).filter((p) => p.token === TOKEN);
};

async function stageOne(name: string) {
  const before = (await stagedRows(owner.db, projectId)).length;
  const staged = await stageIntakeFiles(owner.db, null, projectId, [
    { path: name, bytes: await pdf([`Piece fabriquee sans mot cle ${digest()}.`]) },
  ]);
  if (!staged.ok) throw new Error(staged.error);
  const rows = await stagedRows(owner.db, projectId);
  expect(rows).toHaveLength(before + 1);
  // Every drop of one file stages it at ordinal 0: found by its name.
  return rows.find((r) => r.path === name);
}

beforeAll(async () => {
  [admin, owner] = await Promise.all([newUser(), newUser()]);
  grant("grant");
  ({ projectId } = await newProject(owner.db));
  corrected(`${TOKEN}-0001 releve.pdf`, null, "technical_note");
  corrected(`${TOKEN}-0002 releve.pdf`, "drawing", "technical_note");
  corrected(`${TOKEN} 0003 releve.pdf`, null, "technical_note");
  corrected(`${TOKEN}_0004.pdf`, "technical_note", "technical_note");
  // Files confirmed as `other` never become a suggestion, but count against one.
  corrected(`${TOKEN}-0005 photo.pdf`, null, "other");
  corrected(`${TOKEN}-0006 photo.pdf`, "technical_note", "other");
  corrected(`${TOKEN}-0007 photo.pdf`, "drawing", "other");
}, 120_000);

afterAll(() => grant("revoke"));

describe("naming patterns", () => {
  it("read a name as the database does", () => {
    expect(nameTokens("Plans/PLN-CVC_R1 Étage indice B.pdf")).toEqual([
      "PLN",
      "CVC",
      "R1",
      "ETAGE",
      "INDICE",
      "B",
    ]);
    expect(ownerSql("select public.name_tokens('Plans/PLN-CVC_R1 Étage indice B.pdf')")).toBe(
      "{PLN,CVC,R1,ETAGE,INDICE,B}",
    );
  });

  it("are proposed from three corrections, with what supports them, to an administrator only", async () => {
    expect(await proposals()).toEqual([
      {
        position: 0,
        token: TOKEN,
        kind: "technical_note",
        corrections: 3,
        agreeing: 4,
        disagreeing: 3,
      },
    ]);
    const asOwner = await owner.db.rpc("classification_pattern_proposals");
    expect(asOwner.error?.code).toBe("42501");
  });

  it("change no proposal until validated, then apply and are named as the origin", async () => {
    const before = await stageOne(`${TOKEN}-0101.pdf`);
    expect(before).toMatchObject({ kind: null, origin: null, pattern_id: null });

    const refused = await owner.db.rpc("validate_classification_pattern", {
      p_position: 0,
      p_token: TOKEN,
      p_kind: "technical_note",
      p_operator_name: "Owner",
    });
    expect(refused.error?.code).toBe("42501");
    const validated = await admin.db.rpc("validate_classification_pattern", {
      p_position: 0,
      p_token: TOKEN.toLowerCase(),
      p_kind: "technical_note",
      p_operator_name: "Pattern Admin",
    });
    expect(validated.error).toBeNull();
    const id = validated.data as string;
    expect(await proposals()).toEqual([]);
    const twice = await admin.db.rpc("validate_classification_pattern", {
      p_position: 0,
      p_token: TOKEN,
      p_kind: "drawing",
      p_operator_name: "Pattern Admin",
    });
    expect(twice.error?.code).toBe("AR257");

    const after = await stageOne(`${TOKEN}-0102.pdf`);
    expect(after).toMatchObject({ kind: "technical_note", origin: "pattern", pattern_id: id });
    // The built-in rules come first; a word elsewhere in the name is not the pattern.
    expect(await stageOne(`${TOKEN} CCTP lot CVC.pdf`)).toMatchObject({
      kind: "cctp",
      origin: "rule",
    });
    expect(await stageOne(`Releve ${TOKEN}.pdf`)).toMatchObject({ kind: null, origin: null });

    // A client cannot claim a pattern the administrator did not validate.
    const forged = await owner.db.rpc("stage_intake", {
      p_project_id: projectId,
      p_batch_id: crypto.randomUUID(),
      p_files: [
        {
          ordinal: 0,
          path: "x.pdf",
          file_name: "x.pdf",
          sha256: digest(),
          byte_size: 1,
          kind: "drawing",
          origin: "pattern",
          pattern_id: id,
        },
      ],
    });
    expect(forged.error?.code).toBe("AR256");

    // Withdrawn, it applies no more; what it proposed stays as it was.
    const withdrawn = await admin.db.rpc("withdraw_classification_pattern", {
      p_pattern_id: id,
      p_operator_name: "Pattern Admin",
    });
    expect(withdrawn.error).toBeNull();
    expect(await stageOne(`${TOKEN}-0103.pdf`)).toMatchObject({ kind: null, origin: null });
    const kept = (await stagedRows(owner.db, projectId)).find((r) => r.id === after?.id);
    expect(kept).toMatchObject({ origin: "pattern", pattern_id: id });

    // Its validation and withdrawal are in the audit chain.
    expect(
      ownerSql(`select string_agg(table_name, ',' order by seq) from public.audit_event
        where row_id = '${id}'`),
    ).toBe("classification_pattern,classification_pattern_withdrawal");
  }, 120_000);

  it("refused, are not proposed again for that kind", async () => {
    // Withdrawn above: the corrections propose it again, until refused.
    expect((await proposals()).map((p) => p.kind)).toEqual(["technical_note"]);
    const refused = await admin.db.rpc("refuse_classification_pattern", {
      p_position: 0,
      p_token: TOKEN,
      p_kind: "technical_note",
      p_operator_name: "Pattern Admin",
    });
    expect(refused.error).toBeNull();
    expect(await proposals()).toEqual([]);
  });
});
