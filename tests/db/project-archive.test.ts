// R103: the archive of a whole project, for its owner or a deployment administrator. Every table
// of the database is either archived through its listed columns or left out for a stated reason;
// the tender file, a standard's text, feedback comments and secrets never reach a part.
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import ExcelJS from "exceljs";
import { unzipSync } from "fflate";
import { beforeAll, describe, expect, it } from "vitest";
import { findBannedWords } from "@/i18n/banned-words";
import { buildPart, listArchives, requestArchive } from "@/lib/archive/archive.server";
import { registerColumnLabel, registerColumns } from "@/lib/archive/registers";
import { ARCHIVED, LEFT_OUT, OMITTED_COLUMNS } from "@/lib/archive/tables";
import { runCheck } from "@/lib/checks/run.server";
import { addExternal } from "./access-setup";
import { currentResult, ductCheck, projectWithAirVelocity } from "./checks-setup";
import { depositFile } from "./deposit-setup";
import { DB_URL, newUser, ownerSql, serviceClient } from "./helpers";
import { must, newEntry, registerTeam } from "./register-setup";

const STANDARD = `FABSTDCANARY${randomUUID().slice(0, 8)}`;
const COMMENT = `FEEDBACKCANARY${randomUUID().slice(0, 8)}`;
/** An invitation token's digest: 64 hexadecimal digits, unique to this run. */
const TOKEN = createHash("sha256").update(randomUUID()).digest("hex");
const TENDER = `TENDERCANARY${randomUUID().slice(0, 8)}`;

let t: Awaited<ReturnType<typeof registerTeam>>;
let admin: Awaited<ReturnType<typeof newUser>>;
let plainSha: string;
let depositSha: string;
let standardSha: string;

const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const text = (s: string) => new TextEncoder().encode(s);

/** As the database owner, with the owner of the project as the acting user (auth.uid()). */
const asOwnerSql = (query: string) =>
  execFileSync("psql", [DB_URL, "-v", "ON_ERROR_STOP=1", "-Atc", query], {
    encoding: "utf8",
    env: {
      ...process.env,
      PGOPTIONS: `-c request.jwt.claims={"sub":"${t.owner.userId}","role":"authenticated"}`,
    },
  }).trim();

async function store(projectId: string, bytes: Uint8Array) {
  const digest = sha(bytes);
  const upload = await serviceClient()
    .storage.from("documents")
    .upload(`${projectId}/${digest}`, bytes, { contentType: "application/octet-stream" });
  if (upload.error && !/exists/i.test(upload.error.message)) throw upload.error;
  return digest;
}

/** Every byte of a part, the workbooks it holds unzipped too, as text to search. */
function allText(zip: Uint8Array) {
  const files = unzipSync(zip);
  const out: string[] = [];
  for (const [name, bytes] of Object.entries(files)) {
    out.push(name, new TextDecoder("latin1").decode(bytes));
    if (name.endsWith(".xlsx"))
      for (const inner of Object.values(unzipSync(bytes)))
        out.push(new TextDecoder("utf-8").decode(inner));
  }
  return out.join("\n");
}

beforeAll(async () => {
  t = await registerTeam();
  admin = await newUser();
  ownerSql(`insert into public.deployment_admin_grant (user_id, action, display_name,
    granted_by_name) values ('${admin.userId}', 'grant', 'Admin', 'Operator')`);
  const p = t.projectId;
  const wp = await must(
    t.owner.db.rpc("create_work_package", {
      p_project_id: p,
      p_code: "CVC",
      p_name: "Lot CVC",
      p_trade: "hvac",
    }),
  );

  // A document of the project, stored.
  plainSha = await store(p, text(`Fabricated specification ${randomUUID()}`));
  asOwnerSql(`insert into public.document (project_id, type, file_name, sha256, storage_path,
    piece_kind, phase) values ('${p}', 'specification', 'cctp.pdf', '${plainSha}',
    '${p}/${plainSha}', 'cctp', 'contract')`);

  // A standard's text, held in the deployment: its file, its fragment and a passage copied from it.
  standardSha = await store(p, text(`${STANDARD} invented standard text`));
  // Held as `licensed_text` holds it; written past the triggers so as not to switch the
  // deployment's mode under the other test files.
  const standardId = randomUUID();
  const fragmentId = randomUUID();
  ownerSql(`set session_replication_role = replica;
    insert into public.document (id, project_id, type, file_name, sha256, storage_path,
      piece_kind, phase, reference_code) values ('${standardId}', '${p}', 'specification',
      'FAB-STD-0099.pdf', '${standardSha}', '${p}/${standardSha}', 'mandatory_standard',
      'reference', 'FAB-STD-0099');
    insert into public.fragment (id, project_id, document_id, ordinal, text, phase)
      values ('${fragmentId}', '${p}', '${standardId}', 1, '${STANDARD} clause text',
      'reference');`);
  ownerSql(`insert into public.pm_question (project_id, number, source, body, fragment_id,
    passage, author_id) values ('${p}', 1, 'passage', 'Which edition applies?', '${fragmentId}',
    '${STANDARD} clause', '${t.owner.userId}')`);

  // A design office's deposit.
  const entryId = await newEntry(t.owner.db, p, "CVC-PLN-301", {
    kind: "drawing",
    work_package_id: wp,
  });
  const party = await must(
    t.owner.db.rpc("create_party", { p_project_id: p, p_name: "BE Exemple" }),
  );
  const deposit = text(`Fabricated drawing ${randomUUID()}`);
  depositSha = sha(deposit);
  const office = await newUser();
  await addExternal(t.owner.db, party, office.email, [wp]);
  await must(t.owner.db.rpc("assign_register_entry", { p_entry_id: entryId, p_party_id: party }));
  await must(depositFile(office.db, p, entryId, "A", "CVC-PLN-301_A.pdf", deposit));

  // A feedback comment, a feedback on a tender result, and an invitation's token.
  ownerSql(`insert into public.feedback (project_id, subject_kind, subject_id, subject_key,
    category, comment, author_id) values ('${p}', 'check_result', gen_random_uuid(), 'rule',
    'unclear', '${COMMENT}', '${t.owner.userId}')`);
  ownerSql(`insert into public.feedback (project_id, subject_kind, subject_id, subject_key,
    category, comment, author_id) values ('${p}', 'tender_finding', gen_random_uuid(),
    '${TENDER}', 'wrong', null, '${t.owner.userId}')`);
  // Past the rate limit of invitations, which another test file may be using up.
  ownerSql(`set session_replication_role = replica;
    insert into public.invitation (project_id, party_id, email, locale, token_hash,
    created_by) values ('${p}', '${party}', 'office@example.test', 'en', '${TOKEN}',
    '${t.owner.userId}')`);
}, 120_000);

describe("the tables the archive reads", () => {
  const catalog = () =>
    ownerSql(`select c.relname || ':' || string_agg(a.attname, ',' order by a.attnum)
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
      join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
      where n.nspname = 'public' and c.relkind in ('r', 'p') group by c.relname`)
      .split("\n")
      .map((line) => {
        const [table, columns] = line.split(":");
        return { table: table ?? "", columns: (columns ?? "").split(",") };
      });

  it("classifies every table of the database once: archived or left out with a reason", () => {
    for (const { table } of catalog()) {
      const archived = table in ARCHIVED;
      const leftOut = table in LEFT_OUT;
      expect(archived !== leftOut, table).toBe(true);
    }
  });

  it("names every column of an archived table, or the reason it is left out", () => {
    for (const { table, columns } of catalog()) {
      const listed = ARCHIVED[table];
      if (!listed) continue;
      for (const column of columns)
        expect(
          listed.includes(column) || column in (OMITTED_COLUMNS[table] ?? {}),
          `${table}.${column}`,
        ).toBe(true);
      for (const column of listed) expect(columns, `${table}.${column}`).toContain(column);
    }
  });

  it("leaves out every table of the tender file", () => {
    for (const { table } of catalog().filter((c) => c.table.startsWith("tender_")))
      expect(["tender", "deployment"], table).toContain(LEFT_OUT[table]);
  });

  it("archives no column a member may not select, but the ones named here", () => {
    // Columns the server reads for the archive although a session reads them only through a
    // function: the invitations of the project (their e-mail addresses), the e-mail events and
    // the citations of a duration value.
    const allowed = new Set([
      ...(ARCHIVED.invitation ?? []).map((c) => `invitation.${c}`),
      ...(ARCHIVED.mail_event ?? []).map((c) => `mail_event.${c}`),
      "project_duration_value.citation_fragment_id",
      "project_duration_value.citation_passage",
    ]);
    const refused = ownerSql(`select string_agg(c.table_name || '.' || c.column_name, ',')
      from information_schema.columns c where c.table_schema = 'public'
      and not has_column_privilege('authenticated',
        format('public.%I', c.table_name), c.column_name, 'select')`)
      .split(",")
      .filter((c) => {
        const [table, column] = c.split(".");
        return (ARCHIVED[table ?? ""] ?? []).includes(column ?? "") && !allowed.has(c);
      });
    expect(refused).toEqual([]);
  });

  it("gives the service role no read of the tender file", () => {
    expect(
      ownerSql(`select bool_or(has_table_privilege('service_role', c.oid, 'select'))
        from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relkind = 'r' and c.relname like 'tender\\_%'`),
    ).toBe("f");
  });
});

describe("who archives a project", () => {
  it("refuses a member who is not the owner, and an account of no membership", async () => {
    expect(await requestArchive(t.checker.db, t.projectId)).toEqual({
      ok: false,
      error: "forbidden",
    });
    expect(await requestArchive(t.outsider.db, t.projectId)).toEqual({
      ok: false,
      error: "forbidden",
    });
  });

  it("lets a deployment administrator who is no member archive it", async () => {
    const asked = await requestArchive(admin.db, t.projectId);
    expect(asked.ok).toBe(true);
    const archives = await listArchives(admin.db, t.projectId);
    expect(archives.length).toBeGreaterThan(0);
  });

  it("reads the check results only for a part 0 its reader downloaded", async () => {
    const asked = await requestArchive(t.owner.db, t.projectId);
    if (!asked.ok) throw new Error(asked.error);
    const before = await t.owner.db.rpc("project_archive_results", {
      p_archive_id: asked.archiveId,
    });
    expect(before.error?.code).toBe("AR233");
    const zero = await buildPart(t.owner.db, asked.archiveId, 0, "en");
    expect(zero.ok).toBe(true);
    const after = await t.owner.db.rpc("project_archive_results", {
      p_archive_id: asked.archiveId,
    });
    expect(after.error).toBeNull();
    const other = await admin.db.rpc("project_archive_revision_checks", {
      p_archive_id: asked.archiveId,
    });
    expect(other.error?.code).toBe("AR233");
  });

  it("refuses a BCF snapshot stored outside the project's own names", async () => {
    const other = randomUUID();
    const refused = await t.owner.db.from("comment").insert({
      project_id: t.projectId,
      document_id: randomUUID(),
      ordinal: 999,
      snapshot_path: `${t.projectId}/../${other}/${"a".repeat(64)}-snapshot-0.png`,
    } as never);
    // The owner has no insert on the table at all; the table's own check is shown below.
    expect(refused.error?.code).toBe("42501");
    expect(() =>
      ownerSql(`insert into public.comment (project_id, document_id, ordinal, anchor,
          original_text, snapshot_path)
        select '${t.projectId}', d.id, 999, '{"kind": "bcf"}', 'A remark',
          '${t.projectId}/../${other}/${"a".repeat(64)}-snapshot-0.png'
        from public.document d where d.project_id = '${t.projectId}' limit 1`),
    ).toThrow(/comment_snapshot_name/);
  });

  it("refuses a part to a member who is not the owner, and a part that does not exist", async () => {
    const asked = await requestArchive(t.owner.db, t.projectId);
    if (!asked.ok) throw new Error(asked.error);
    expect(await buildPart(t.checker.db, asked.archiveId, 0, "en")).toEqual({
      ok: false,
      error: "forbidden",
    });
    expect(await buildPart(t.owner.db, asked.archiveId, 99, "en")).toEqual({
      ok: false,
      error: "noPart",
    });
  });
});

describe("an archive of the project", () => {
  let archiveId: string;
  let rows: Uint8Array;
  let files: Uint8Array[];

  beforeAll(async () => {
    const asked = await requestArchive(t.owner.db, t.projectId);
    if (!asked.ok) throw new Error(asked.error);
    archiveId = asked.archiveId;
    const zero = await buildPart(t.owner.db, archiveId, 0, "en");
    if (!zero.ok) throw new Error(zero.error);
    rows = zero.bytes;
    const [summary] = await listArchives(t.owner.db, t.projectId);
    files = [];
    for (let part = 1; part <= (summary?.parts.length ?? 0); part++) {
      const built = await buildPart(t.owner.db, archiveId, part, "en");
      if (!built.ok) throw new Error(built.error);
      files.push(built.bytes);
    }
  }, 120_000);

  it("holds each stored file once, under its digest, with its size known", async () => {
    const [summary] = await listArchives(t.owner.db, t.projectId);
    expect(summary?.parts.every((p) => p.bytes > 0)).toBe(true);
    const names = files.flatMap((zip) => Object.keys(unzipSync(zip)));
    for (const digest of [plainSha, depositSha]) {
      expect(names).toContain(`files/${digest}`);
      const zip = files.find((z) => `files/${digest}` in unzipSync(z));
      expect(sha(unzipSync(zip as Uint8Array)[`files/${digest}`] as Uint8Array)).toBe(digest);
    }
    expect(names).not.toContain(`files/${standardSha}`);
  });

  it("holds as many rows of a table as the project has, less the standard's fragments", async () => {
    const data = unzipSync(rows);
    const lines = (table: string) =>
      new TextDecoder().decode(data[`data/${table}.jsonl`]).split("\n").filter(Boolean).length;
    const count = (table: string) =>
      Number(ownerSql(`select count(*) from public.${table} where project_id = '${t.projectId}'`));
    expect(lines("document")).toBe(count("document"));
    expect(lines("register_entry")).toBe(count("register_entry"));
    expect(lines("fragment")).toBe(count("fragment") - 1);
    expect(lines("feedback")).toBe(1);
  });

  it("holds no standard's text, no feedback comment, no tender result and no secret", () => {
    for (const zip of [rows, ...files]) {
      const all = allText(zip);
      for (const canary of [STANDARD, COMMENT, TOKEN, TENDER]) expect(all).not.toContain(canary);
    }
  });

  it("records the request and every download in the audit trail", () => {
    const actions = ownerSql(`select table_name from public.audit_event
      where project_id = '${t.projectId}' and row_id in (
        select '${archiveId}' union all
        select id::text from public.project_archive_download where archive_id = '${archiveId}')`);
    expect(actions).toContain("project_archive");
    expect(actions).toContain("project_archive_download");
  });

  it("states its manifest in the locale active at export time, with no verdict word", async () => {
    const en = new TextDecoder().decode(unzipSync(rows)["MANIFEST.en.md"]);
    expect(en).toContain("Archive of a project");
    expect(findBannedWords(en)).toEqual([]);
    const fr = await buildPart(t.owner.db, archiveId, 0, "fr");
    if (!fr.ok) throw new Error(fr.error);
    const manifest = new TextDecoder().decode(unzipSync(fr.bytes)["MANIFEST.fr.md"]);
    expect(manifest.length).toBeGreaterThan(0);
    expect(findBannedWords(manifest)).toEqual([]);
    // The registers are headed in that locale, each header's note naming the JSON column.
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(
      unzipSync(fr.bytes)["registers/remarks.xlsx"] as unknown as ArrayBuffer,
    );
    const sheet = workbook.getWorksheet("Remarques");
    if (!sheet) throw new Error("no sheet Remarques");
    const header = sheet.getRow(1);
    const ids = registerColumns("comment");
    expect(ids.map((_, i) => header.getCell(i + 1).text)).toEqual(
      ids.map((c) => registerColumnLabel("fr", c)),
    );
    expect(ids.map((_, i) => String(header.getCell(i + 1).note))).toEqual([...ids]);
  });
});

describe("the check results of an archive", () => {
  it("holds each result as its project's members see it, for an administrator too", async () => {
    const owner = await newUser();
    const { projectId, requirementId } = await projectWithAirVelocity(owner.db);
    const { checkId } = await ductCheck(owner.db, projectId, requirementId);
    await runCheck(owner.db, serviceClient(), owner.userId, checkId);
    const shown = await must(currentResult(owner.db, checkId));
    expect(shown.displayed_state).not.toBeNull();

    for (const who of [owner, admin]) {
      const asked = await requestArchive(who.db, projectId);
      if (!asked.ok) throw new Error(asked.error);
      const part = await buildPart(who.db, asked.archiveId, 0, "en");
      if (!part.ok) throw new Error(part.error);
      const rows = new TextDecoder()
        .decode(unzipSync(part.bytes)["data/displayed_check_result.jsonl"])
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line) as Record<string, unknown>);
      const archived = rows.find((r) => r.id === shown.id);
      expect(archived).toMatchObject({
        displayed_state: shown.displayed_state,
        assurance: shown.assurance,
        value_num: shown.value_num,
        validation_status: shown.validation_status,
        indicative: shown.indicative,
        is_current: true,
      });
    }
  }, 120_000);
});
