import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { confirmIntake } from "@/lib/intake/confirm.server";
import { latestAgain } from "@/lib/intake/reproposal";
import { proposeAgain } from "@/lib/intake/reproposal.server";
import { stageIntakeFiles } from "@/lib/intake/stage.server";
import { digest, newUser, ownerSql } from "./helpers";
import { newProject, pdf, stagedRows } from "./intake-fixtures";

// R134 (Done when): labels of `other` are grouped and counted on a fabricated set; a file proposed
// again keeps its earlier classification and changes nothing until confirmed. Patterns and
// documents are never deleted: each run has a token of its own. Every file is invented.

const RANDOM = () =>
  Array.from({ length: 6 }, () => String.fromCharCode(65 + Math.floor(Math.random() * 26))).join(
    "",
  );
const TOKEN = `ZR${RANDOM()}`;
const LABEL = `Releve ${RANDOM()}`;
let admin: Awaited<ReturnType<typeof newUser>>;
let owner: Awaited<ReturnType<typeof newUser>>;
let stranger: Awaited<ReturnType<typeof newUser>>;
let projectId: string;
let otherProjectId: string;
let batchId: string;
let stagedId: string;
let otherDocumentId: string;
let patternId: string;
const grant = (action: "grant" | "revoke") =>
  ownerSql(`insert into public.deployment_admin_grant (user_id, action, display_name,
    granted_by_name) values ('${admin.userId}', '${action}', 'Label Admin', 'Reproposal test')`);

/** A contract piece confirmed as `other` under a label, without bytes. */
function otherPiece(project: string, label: string) {
  const sha = digest();
  ownerSql(`begin;
    select set_config('request.jwt.claims', '{"sub":"${owner.userId}"}', true);
    insert into public.document (project_id, type, file_name, sha256, storage_path, piece_kind,
      piece_kind_label, phase)
    values ('${project}', 'specification', 'piece.pdf', '${sha}', '${project}/${sha}', 'other',
      '${label.replaceAll("'", "''")}', 'contract');
    commit;`);
}

async function stage(name: string) {
  const staged = await stageIntakeFiles(owner.db, null, projectId, [
    { path: name, bytes: await pdf([`Piece fabriquee sans mot cle ${digest()}.`]) },
  ]);
  if (!staged.ok) throw new Error(staged.error);
  const row = (await stagedRows(owner.db, projectId)).find((r) => r.path === name);
  if (!row) throw new Error("not staged");
  return row;
}

const reproposals = (column: "intake_file_id" | "document_id", id: string) =>
  owner.db
    .from("classification_reproposal")
    .select("kind, origin, pattern_id, created_by")
    .eq(column, id)
    .order("seq");

beforeAll(async () => {
  [admin, owner, stranger] = await Promise.all([newUser(), newUser(), newUser()]);
  grant("grant");
  ({ projectId } = await newProject(owner.db));
  ({ projectId: otherProjectId } = await newProject(owner.db));
  otherPiece(projectId, LABEL);
  otherPiece(projectId, `  ${LABEL.toLowerCase()}.`);
  otherPiece(otherProjectId, LABEL.replace(" ", "-").replace("e", "é"));

  // Two files nothing classifies; the second is confirmed as `other`.
  const unclassified = await stage(`${TOKEN}-0001.pdf`);
  stagedId = unclassified.id;
  batchId = unclassified.batch_id;
  const annex = await stage(`${TOKEN}-0002.pdf`);
  const [confirmed] = await confirmIntake(owner.db, {
    projectId,
    items: [{ id: annex.id, kind: "other", kindLabel: "Releve" }],
  });
  if (!confirmed?.ok || !confirmed.documentId) throw new Error(JSON.stringify(confirmed));
  otherDocumentId = confirmed.documentId;
}, 180_000);

afterAll(() => grant("revoke"));

describe("labels of other", () => {
  it("are grouped across spellings and counted, for an administrator only", async () => {
    const { data, error } = await admin.db.rpc("other_label_groups");
    expect(error).toBeNull();
    const key = LABEL.toLowerCase();
    expect((data ?? []).filter((g) => g.label_key === key)).toEqual([
      { label_key: key, label: expect.any(String), pieces: 3, projects: 2 },
    ]);
    const asOwner = await owner.db.rpc("other_label_groups");
    expect(asOwner.error?.code).toBe("42501");
  });
});

describe("files proposed again", () => {
  it("propose nothing new before anything was learned, and keep the file as it was", async () => {
    const result = await proposeAgain(owner.db, null, projectId, { kind: "staged", batchId });
    expect(result).toMatchObject({ ok: true, proposed: 1, classified: 0, unread: 0 });
    const { data } = await reproposals("intake_file_id", stagedId);
    expect(data).toEqual([
      { kind: null, origin: null, pattern_id: null, created_by: owner.userId },
    ]);
  });

  it("take a pattern validated since, beside the file, which changes until confirmed", async () => {
    const validated = await admin.db.rpc("validate_classification_pattern", {
      p_position: 0,
      p_token: TOKEN,
      p_kind: "technical_note",
      p_operator_name: "Label Admin",
    });
    expect(validated.error).toBeNull();
    patternId = validated.data as string;

    const staged = await proposeAgain(owner.db, null, projectId, { kind: "staged", batchId });
    expect(staged).toMatchObject({ ok: true, proposed: 1, classified: 1 });
    expect((await reproposals("intake_file_id", stagedId)).data?.at(-1)).toMatchObject({
      kind: "technical_note",
      origin: "pattern",
      pattern_id: patternId,
    });
    const piece = await proposeAgain(owner.db, null, projectId, { kind: "other" });
    // The two labelled pieces of the fabricated set have no stored bytes: counted, not proposed.
    expect(piece).toMatchObject({ ok: true, proposed: 1, classified: 1, unread: 2 });
    expect((await reproposals("document_id", otherDocumentId)).data).toEqual([
      {
        kind: "technical_note",
        origin: "pattern",
        pattern_id: patternId,
        created_by: owner.userId,
      },
    ]);

    // The earlier classification stays: the staged row unclassified, the piece `other`.
    const row = (await stagedRows(owner.db, projectId)).find((r) => r.id === stagedId);
    expect(row).toMatchObject({ kind: null, origin: null, pattern_id: null });
    const document = await owner.db
      .from("document")
      .select("piece_kind, piece_kind_label")
      .eq("id", otherDocumentId)
      .single();
    expect(document.data).toEqual({ piece_kind: "other", piece_kind_label: "Releve" });
    expect(
      ownerSql(`select count(*) from public.document where project_id = '${projectId}'
        and sha256 = '${row?.sha256}'`),
    ).toBe("0");
  });

  it("change a file only once a person confirms it", async () => {
    const [confirmed] = await confirmIntake(owner.db, {
      projectId,
      items: [{ id: stagedId, kind: "technical_note" }],
    });
    expect(confirmed?.ok).toBe(true);
    const corrected = await owner.db.rpc("correct_piece_kind", {
      p_document_id: otherDocumentId,
      p_kind: "technical_note",
      p_kind_label: "",
      p_reason: "Proposed again by a naming pattern",
    });
    expect(corrected.error).toBeNull();
    const kinds = ownerSql(`select string_agg(piece_kind::text, ',' order by file_name)
      from public.document where project_id = '${projectId}' and file_name like '${TOKEN}%'`);
    expect(kinds).toBe("technical_note,technical_note");
    // Nothing is left to propose again on either screen.
    expect(await proposeAgain(owner.db, null, projectId, { kind: "staged", batchId })).toEqual({
      ok: true,
      proposed: 0,
      classified: 0,
      unread: 0,
      left: 0,
    });
  });

  it("are recorded only by an importer, for a file of the project, from a pattern in force", async () => {
    const row = { intake_file_id: null, document_id: otherDocumentId, kind: "drawing" };
    const outsider = await stranger.db.rpc("record_reproposals", {
      p_project_id: projectId,
      p_rows: [{ ...row, origin: "rule" }],
    });
    expect(outsider.error?.code).toBe("42501");
    expect(await proposeAgain(stranger.db, null, projectId, { kind: "other" })).toEqual({
      ok: false,
      error: "forbidden",
    });
    // The piece is no longer `other`: it is not proposed again.
    const notOther = await owner.db.rpc("record_reproposals", {
      p_project_id: projectId,
      p_rows: [{ ...row, origin: "rule" }],
    });
    expect(notOther.error?.code).toBe("22023");
    const forged = await owner.db.rpc("record_reproposals", {
      p_project_id: projectId,
      p_rows: [{ ...row, origin: "pattern", pattern_id: patternId }],
    });
    expect(forged.error?.code).toBe("AR256");
    // A stranger reads none of them.
    const read = await stranger.db
      .from("classification_reproposal")
      .select("id")
      .eq("project_id", projectId);
    expect(read.data).toEqual([]);
  });

  it("are never updated or deleted, and are in the audit chain", () => {
    expect(() =>
      ownerSql(`update public.classification_reproposal set kind = 'cctp'
        where intake_file_id = '${stagedId}'`),
    ).toThrow();
    expect(() =>
      ownerSql(`delete from public.classification_reproposal
        where intake_file_id = '${stagedId}'`),
    ).toThrow();
    expect(
      ownerSql(`select count(*) from public.audit_event a
        join public.classification_reproposal r on r.id::text = a.row_id
        where a.table_name = 'classification_reproposal' and r.project_id = '${projectId}'`),
    ).toBe("3");
  });
  it("show each file's latest proposal past the 1000 rows read at once", async () => {
    const { projectId: busy } = await newProject(owner.db);
    otherPiece(busy, "Releve A");
    otherPiece(busy, "Releve B");
    const [a, b] = ownerSql(`select string_agg(id::text, ',' order by piece_kind_label)
      from public.document where project_id = '${busy}'`).split(",");
    const insert = (doc: string, n: number, kind: string) =>
      ownerSql(`insert into public.classification_reproposal (project_id, document_id, kind,
          origin, model, prompt_version, created_by)
        select '${busy}', '${doc}', '${kind}', 'model', 'sim', 'classify-3', '${owner.userId}'
        from generate_series(1, ${n})`);
    insert(b as string, 1, "drawing");
    insert(a as string, 1001, "technical_note");
    const latest = await latestAgain(owner.db, "document_id", [a as string, b as string]);
    expect(latest.get(a as string)?.kind).toBe("technical_note");
    expect(latest.get(b as string)?.kind).toBe("drawing");
  }, 120_000);
  it("go past files whose bytes are gone to the readable ones", async () => {
    const { projectId: gone } = await newProject(owner.db);
    for (let i = 0; i < 25; i++) otherPiece(gone, `Releve ${i}`);
    const name = `${TOKEN}-0901.pdf`;
    const staged = await stageIntakeFiles(owner.db, null, gone, [
      { path: name, bytes: await pdf([`Piece fabriquee sans mot cle ${digest()}.`]) },
    ]);
    if (!staged.ok) throw new Error(staged.error);
    const row = (await stagedRows(owner.db, gone)).find((r) => r.path === name);
    const [confirmed] = await confirmIntake(owner.db, {
      projectId: gone,
      items: [{ id: row?.id as string, kind: "other", kindLabel: "Releve" }],
    });
    expect(confirmed?.ok).toBe(true);
    // The 25 pieces without bytes come first and are counted; the readable one is still reached.
    expect(await proposeAgain(owner.db, null, gone, { kind: "other" })).toMatchObject({
      ok: true,
      proposed: 1,
      unread: 25,
    });
  }, 120_000);
});
