import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import ExcelJS from "exceljs";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { assessProject } from "@/lib/assessment/assess.server";
import { type CandidateFragment, type Prompt, SimulatedModel } from "@/lib/llm";
import { proposeRequirements } from "@/lib/requirements/propose.server";
import { importSpecificationFile, sha256 } from "@/lib/specification/import.server";
import {
  examineTenderDrop,
  importTenderDrop,
  readTenderPieceFile,
  TENDER_BUCKET,
  type TenderDecision,
} from "@/lib/tender/import.server";
import { readTenderFile } from "@/lib/tender/view.server";
import {
  buildTenderFile,
  PLANTED_AMOUNTS,
  PRICING_STUDY,
  SAME_AS_BASELINE,
  SCANNED_PAGE,
  TAKEOFF,
  TENDER_CANARY,
  TENDER_FILES,
  UNSUPPORTED_FILE,
} from "../fixtures/tender";
import {
  type AccessProject,
  type Account,
  accessProject,
  leaveApproverOnly,
  ok,
} from "./access-setup";
import { DB_URL, type Db, newUser, ownerSql, serviceClient } from "./helpers";
import { must } from "./register-setup";

// The storage can be made to refuse an upload, for the one test that needs it; every other call
// of the server's own client is the real one.
const storage = vi.hoisted(() => ({ refuses: false }));
vi.mock(import("@/lib/service.server"), async (original) => {
  const real = await original();
  const refusing = {
    storage: {
      from: () => ({ upload: async () => ({ data: null, error: { message: "refused" } }) }),
    },
  };
  return {
    ...real,
    serviceClient: () => (storage.refuses ? (refusing as never) : real.serviceClient()),
  };
});

// R86: the tender file enters apart from the contract baseline, into tables and a bucket of its
// own. Read by the owner, an administrator and the internal members with full access they name;
// never by an external design office, a limited member, the server's own key or a link.

let t: AccessProject;
/** Full access, producer: writes the tender file once named. */
let producer: Account;
/** Full access, administrator: reads and names without being named. */
let administrator: Account;
let fixture: Awaited<ReturnType<typeof buildTenderFile>>;
let drop: { path: string; bytes: Uint8Array }[];

const TABLES = [
  "tender_piece",
  "tender_fragment",
  "tender_piece_standing",
  "tender_piece_work_package",
  "tender_reader",
] as const;
const PERMISSION_DENIED = "42501";

const count = (query: string) => Number(ownerSql(`select count(*) from ${query}`));
const tenderRows = (table: string) => count(`public.${table} where project_id = '${t.projectId}'`);
const tenderObjects = () =>
  count(`storage.objects where bucket_id = 'tender' and name like '${t.projectId}/%'`);

/**
 * The tables of the schema one of whose rows, written as text, matches: a data-only reading of
 * the whole database, table by table. Only fixed patterns of this file are passed. Identifiers
 * and digests are taken out of the row first: the end of one beside the start of the next reads
 * as digits around a comma, which an amount's pattern matches by chance once in a while.
 */
const tablesHolding = (operator: "~" | "like", pattern: string) =>
  ownerSql(`select coalesce(string_agg(c.relname, ' ' order by c.relname), '')
    from pg_class c join pg_namespace s on s.oid = c.relnamespace
    where s.nspname = 'public' and c.relkind = 'r'
      and (xpath('/row/n/text()', query_to_xml(
        format('select count(*) as n from public.%I x where regexp_replace(x::text, %L, %L, %L) ${operator} %L',
          c.relname, '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{32,}',
          '', 'g', '${pattern}'), false, true, '')))[1]::text::bigint > 0`);

/** What an account reads of each tender table, as row counts. */
async function reads(db: Db) {
  const got: Record<string, number> = {};
  for (const table of TABLES) {
    const { data, error } = await db.from(table).select("project_id").eq("project_id", t.projectId);
    if (error && error.code !== PERMISSION_DENIED) throw new Error(`${table}: ${error.code}`);
    got[table] = data?.length ?? 0;
  }
  return got;
}
const NOTHING = Object.fromEntries(TABLES.map((table) => [table, 0]));

const rpcBool = async (db: Db, fn: "reads_tender" | "writes_tender" | "names_tender_readers") =>
  must(db.rpc(fn, { p_project_id: t.projectId }).then((r) => ({ ...r, data: r.data ?? false })));

/** The decisions a person would confirm: the rules' proposals, each with a standing. */
function decisionsOf(files: Awaited<ReturnType<typeof examine>>): TenderDecision[] {
  return files
    .filter((f) => !f.blocked && !f.inTender && !f.duplicateOf)
    .map((f) => ({
      sha256: f.sha256,
      kind: f.proposal.kind ?? "other",
      kindLabel: f.proposal.kind ? null : "Divers",
      standing: f.proposal.kind === "technical_memo" ? "submitted" : "internal",
      pieceKind: f.proposal.pieceKind,
      index: f.proposal.kind === "tender_document" ? f.proposal.index : null,
      workPackageIds: f.path.endsWith(PRICING_STUDY.path) ? [t.wp.A] : [],
      rows: f.path.endsWith(PRICING_STUDY.path)
        ? { sheet: PRICING_STUDY.sheet, mapping: PRICING_STUDY.mapping }
        : f.path.endsWith(TAKEOFF.path)
          ? { sheet: TAKEOFF.sheet, mapping: TAKEOFF.mapping }
          : f.path.endsWith("DCE/DPGF CVC.xlsx")
            ? { sheet: "DPGF CVC", mapping: { designation: "B", unit: "C", quantity: "D" } }
            : null,
    }));
}

async function examine(db: Db = t.owner.db) {
  const result = await examineTenderDrop(db, t.projectId, drop);
  if (!result.ok) throw new Error(result.error);
  return result.files;
}

const pieceOf = (path: string) =>
  ownerSql(`select id from public.tender_piece where project_id = '${t.projectId}'
    and file_name = '${path.replace(/^.*\//, "").replaceAll("'", "''")}'`);

beforeAll(async () => {
  t = await accessProject();
  await leaveApproverOnly(t);
  [producer, administrator] = await Promise.all([newUser(), newUser()]);
  for (const [who, role] of [
    [producer, "producer"],
    [administrator, "administrator"],
  ] as const) {
    await must(
      t.owner.db.rpc("add_party_member", { p_party_id: t.parties.internal, p_email: who.email }),
    );
    await must(
      t.owner.db.rpc("grant_role", { p_project_id: t.projectId, p_email: who.email, p_role: role }),
    );
  }
  fixture = await buildTenderFile();
  drop = [{ path: "Dossier d'offre.zip", bytes: fixture.zip }];
  // The signed CCAP is a piece of the contract baseline: the tender file holds the same bytes.
  const signed = await importSpecificationFile(
    t.owner.db,
    t.projectId,
    {
      name: "CCAP signé.docx",
      type: "application/octet-stream",
      bytes: new Uint8Array(
        readFileSync(join(import.meta.dirname, "../fixtures/files", SAME_AS_BASELINE.file)),
      ),
    },
    { kind: "ccap" },
  );
  if (!signed.ok) throw new Error(signed.error);
}, 180_000);

afterEach(() => vi.restoreAllMocks());

describe("who reads and writes the tender file", () => {
  it("is read by the owner and an administrator, written by them, and by nobody else unnamed", async () => {
    for (const who of [t.owner, administrator]) {
      expect(await rpcBool(who.db, "reads_tender")).toBe(true);
      expect(await rpcBool(who.db, "writes_tender")).toBe(true);
      expect(await rpcBool(who.db, "names_tender_readers")).toBe(true);
    }
    // A full member (checker), a full producer, a limited change manager, both design offices
    // and a revoked account: none reads, writes or names.
    for (const who of [t.checker, producer, t.limited, t.do1, t.do2, t.revoked]) {
      expect(await rpcBool(who.db, "reads_tender")).toBe(false);
      expect(await rpcBool(who.db, "writes_tender")).toBe(false);
      expect(await rpcBool(who.db, "names_tender_readers")).toBe(false);
      expect(await readTenderFile(who.db, t.projectId)).toBeNull();
    }
  });

  it("refuses the examination and the import to an account that does not write it", async () => {
    for (const who of [t.checker, producer, t.limited, t.do1]) {
      expect(await examineTenderDrop(who.db, t.projectId, drop)).toEqual({
        ok: false,
        error: "forbidden",
      });
      expect(await importTenderDrop(who.db, t.projectId, drop, [])).toEqual({
        ok: false,
        error: "forbidden",
      });
    }
    expect(tenderRows("tender_piece")).toBe(0);
    expect(tenderObjects()).toBe(0);
  });
});

describe("the drop", () => {
  it("lists every file with a proposal by rules, and keeps nothing before confirmation", async () => {
    const files = await examine();
    // The twelve pieces and the unsupported file; the operating system's leftover is not listed.
    expect(files.map((f) => f.path).sort()).toEqual(
      [...TENDER_FILES.map((f) => f.path), UNSUPPORTED_FILE]
        .map((p) => `Dossier d'offre.zip/${p}`)
        .sort(),
    );
    for (const expected of TENDER_FILES) {
      const file = files.find((f) => f.path.endsWith(expected.path));
      expect({ path: expected.path, ...file?.proposal }).toMatchObject({
        path: expected.path,
        kind: expected.kind,
        pieceKind: expected.pieceKind,
      });
      expect(file?.blocked).toBe(false);
    }
    expect(files.find((f) => f.path.endsWith(UNSUPPORTED_FILE))).toMatchObject({
      blocked: true,
      readError: "unsupportedFormat",
    });
    // The piece whose bytes are a piece of the baseline is shown as such, and only that one.
    expect(files.filter((f) => f.inBaseline).map((f) => f.path)).toEqual([
      `Dossier d'offre.zip/${SAME_AS_BASELINE.path}`,
    ]);
    // The preview a person maps the columns from shows no digit, hence no amount.
    const study = files.find((f) => f.path.endsWith(PRICING_STUDY.path));
    expect(study?.sheets?.[0]?.rows[0]).toEqual([
      "N°",
      "Désignation",
      "Unité",
      "Quantité",
      "Prix unitaire",
      "Montant",
      ...Array(6).fill(""),
    ]);
    expect(JSON.stringify(study?.sheets)).not.toMatch(/\p{Nd}/u);
    // Nothing is in the tender file, in its bucket or in the staging of the contract intake.
    for (const table of TABLES.filter((x) => x !== "tender_reader"))
      expect(tenderRows(table)).toBe(0);
    expect(tenderObjects()).toBe(0);
    expect(count(`public.intake_file where project_id = '${t.projectId}'`)).toBe(0);
  });

  it("imports what a person confirmed, without an amount in a table, a log line or an answer", async () => {
    const log = [
      vi.spyOn(console, "log").mockImplementation(() => {}),
      vi.spyOn(console, "warn").mockImplementation(() => {}),
      vi.spyOn(console, "error").mockImplementation(() => {}),
    ];
    const files = await examine();
    const result = await importTenderDrop(t.owner.db, t.projectId, drop, decisionsOf(files));
    if (!result.ok) throw new Error(result.error);
    expect(result.outcomes.filter((o) => !o.ok)).toEqual([]);
    expect(result.outcomes).toHaveLength(TENDER_FILES.length);
    expect(tenderRows("tender_piece")).toBe(TENDER_FILES.length);
    expect(tenderObjects()).toBe(TENDER_FILES.length);

    // Each row of the pricing study takes the state of its price cell.
    const study = pieceOf(PRICING_STUDY.path);
    const rows = await must(
      t.owner.db
        .from("tender_fragment")
        .select("row_number, article, price_state, price_mention, unit, quantity")
        .eq("piece_id", study)
        .order("ordinal"),
    );
    expect(
      rows.map((r) => ({
        row: r.row_number,
        article: r.article,
        state: r.price_state,
        ...(r.price_mention ? { mention: r.price_mention } : {}),
      })),
    ).toEqual(PRICING_STUDY.rows);

    // No written form of the planted amounts: in what was answered, in what was logged, and in
    // any row of any table of the database (the stored file aside, which is the file).
    const said = JSON.stringify(result) + JSON.stringify(log.flatMap((spy) => spy.mock.calls));
    for (const amount of PLANTED_AMOUNTS) expect(said).not.toMatch(amount);
    expect(
      tablesHolding("~", "(98|87|76)[[:space:].,\u00a0\u202f]?(765|654|543)[.,](43|32|21)"),
    ).toBe("");
    // Nor without its decimals, in any column of a fragment that holds text.
    expect(
      count(`public.tender_fragment f where f.project_id = '${t.projectId}'
        and concat_ws(' ', f.text, f.quantity, f.unit, f.price_mention, f.article)
          ~ '(98|87|76)[[:space:].,\u00a0\u202f]?(765|654|543)'`),
    ).toBe(0);
  });

  it("reads a scanned page as not read, a drawing as stored, and a workbook by its rows", async () => {
    const file = await readTenderFile(t.owner.db, t.projectId);
    const named = (path: string) =>
      file?.pieces.find((p) => p.fileName === path.replace(/^.*\//, ""));
    expect(named(SCANNED_PAGE.path)).toMatchObject({
      kind: "supplier_quote",
      pages: SCANNED_PAGE.pages,
      pagesWithoutText: [2],
      standing: "internal",
    });
    expect(named("DCE/Plan CTA.pdf")).toMatchObject({ pieceKind: "drawing", fragments: 0 });
    expect(named(PRICING_STUDY.path)).toMatchObject({
      kind: "pricing_study",
      rows: PRICING_STUDY.sourceEntries,
      skipped: PRICING_STUDY.skipped,
      fragments: PRICING_STUDY.rows.length,
      prices: { filled: 4, empty: 2, mention: 1, unread: 2 },
      workPackageIds: [t.wp.A],
    });
    expect(named(TAKEOFF.path)).toMatchObject({ kind: "takeoff", prices: null });
    expect(named("DCE/CCTP CVC indice A.docx")).toMatchObject({
      kind: "tender_document",
      pieceKind: "cctp",
      index: "A",
    });
    expect(named("Mémoire technique.docx")).toMatchObject({ standing: "submitted" });
    // The same bytes as the signed CCAP: told at read time, whichever was imported first.
    expect(file?.pieces.filter((p) => p.inBaseline).map((p) => p.fileName)).toEqual(["CCAP.docx"]);
  });

  it("refuses the same bytes twice, and a decision on a file that was not sent", async () => {
    const files = await examine();
    expect(files.filter((f) => !f.blocked).every((f) => f.inTender)).toBe(true);
    const again = await importTenderDrop(t.owner.db, t.projectId, drop, [
      {
        sha256: files.find((f) => f.path.endsWith(TAKEOFF.path))?.sha256 ?? "",
        kind: "takeoff",
        standing: "internal",
        rows: { sheet: TAKEOFF.sheet, mapping: TAKEOFF.mapping },
      },
      { sha256: "0".repeat(64), kind: "offer_letter", standing: "internal" },
    ]);
    expect(again.ok && again.outcomes.map((o) => (o.ok ? "ok" : o.error))).toEqual([
      "alreadyInTender",
      "notInDrop",
    ]);
    expect(tenderRows("tender_piece")).toBe(TENDER_FILES.length);
  });

  it("corrects a standing by another row, the earlier one kept", async () => {
    const letter = pieceOf("Lettre d'offre.docx");
    const before = tenderRows("tender_piece_standing");
    await ok(
      t.owner.db.rpc("record_tender_standing", { p_piece_id: letter, p_standing: "submitted" }),
    );
    expect(tenderRows("tender_piece_standing")).toBe(before + 1);
    const file = await readTenderFile(t.owner.db, t.projectId);
    expect(file?.pieces.find((p) => p.id === letter)?.standing).toBe("submitted");
    const refused = await t.checker.db.rpc("record_tender_standing", {
      p_piece_id: letter,
      p_standing: "internal",
    });
    expect(refused.error?.code).toBe(PERMISSION_DENIED);
  });

  it("takes no row written by hand, and none changed or removed", async () => {
    const letter = pieceOf("Lettre d'offre.docx");
    const inserted = await t.owner.db.from("tender_piece").insert({
      project_id: t.projectId,
      kind: "offer_letter",
      file_name: "main.docx",
      sha256: "a".repeat(64),
      storage_path: `${t.projectId}/${"a".repeat(64)}`,
    });
    expect(inserted.error?.code).toBe(PERMISSION_DENIED);
    const updated = await t.owner.db
      .from("tender_piece")
      .update({ file_name: "autre.docx" })
      .eq("id", letter);
    expect(updated.error?.code).toBe(PERMISSION_DENIED);
    const deleted = await t.owner.db.from("tender_piece").delete().eq("id", letter);
    expect(deleted.error?.code).toBe(PERMISSION_DENIED);
    const named = await t.owner.db
      .from("tender_reader")
      .insert({ project_id: t.projectId, user_id: t.do1.userId, action: "grant", cause: "person" });
    expect(named.error?.code).toBe(PERMISSION_DENIED);
  });
});

describe("the third separation: the tender file and every other account", () => {
  it("gives no row, fragment, count or stored object to an account that does not read it", async () => {
    expect(await reads(t.owner.db)).toMatchObject({ tender_piece: TENDER_FILES.length });
    const study = pieceOf(PRICING_STUDY.path);
    const path = ownerSql(`select storage_path from public.tender_piece where id = '${study}'`);
    for (const who of [t.checker, producer, t.limited, t.do1, t.do2, t.revoked]) {
      expect(await reads(who.db)).toEqual(NOTHING);
      const counts = await who.db.rpc("tender_piece_counts", { p_project_id: t.projectId });
      expect(counts.data ?? []).toEqual([]);
      expect(await readTenderPieceFile(who.db, study)).toBeNull();
      expect((await who.db.storage.from(TENDER_BUCKET).download(path)).data).toBeNull();
      expect((await who.db.storage.from(TENDER_BUCKET).list(t.projectId)).data ?? []).toEqual([]);
      const readers = await who.db.rpc("tender_readers", { p_project_id: t.projectId });
      expect(readers.data ?? []).toEqual([]);
    }
  });

  it("serves a stored file only through the server's check, and issues no link, even to the owner", async () => {
    const study = pieceOf(PRICING_STUDY.path);
    const path = ownerSql(`select storage_path from public.tender_piece where id = '${study}'`);
    const served = await readTenderPieceFile(t.owner.db, study);
    expect(served?.fileName).toBe("Etude de prix CVC.xlsx");
    expect(
      Buffer.from(served?.bytes ?? []).equals(
        Buffer.from(fixture.files[PRICING_STUDY.path] as Uint8Array),
      ),
    ).toBe(true);
    // The owner's own session reaches no object of the bucket: neither bytes, a list, a link,
    // a new object nor a removal.
    const bucket = t.owner.db.storage.from(TENDER_BUCKET);
    expect((await bucket.download(path)).data).toBeNull();
    expect((await bucket.createSignedUrl(path, 60)).data).toBeNull();
    expect((await bucket.list(t.projectId)).data ?? []).toEqual([]);
    expect(
      (await bucket.upload(`${t.projectId}/${"b".repeat(64)}`, new Blob(["x"]))).error,
    ).not.toBeNull();
    await bucket.remove([path]);
    expect(tenderObjects()).toBe(TENDER_FILES.length);
  });

  it("is closed to the server's own key", async () => {
    for (const table of TABLES) {
      const { data, error } = await serviceClient().from(table).select("project_id").limit(1);
      expect({ table, code: error?.code, data }).toEqual({
        table,
        code: PERMISSION_DENIED,
        data: null,
      });
    }
  });

  it("names a member with full access, who reads until withdrawn; both are in the audit trail", async () => {
    const audit = () =>
      count(
        `public.audit_event where project_id = '${t.projectId}' and table_name = 'tender_reader'`,
      );
    const before = audit();
    // An external account and a limited member cannot be named.
    for (const who of [t.do1, t.limited]) {
      const refused = await t.owner.db.rpc("grant_tender_reader", {
        p_project_id: t.projectId,
        p_user_id: who.userId,
      });
      expect(refused.error?.code).toBe("AR120");
    }
    // Nor may a member who reads the tender file without naming its readers name one.
    await ok(
      administrator.db.rpc("grant_tender_reader", {
        p_project_id: t.projectId,
        p_user_id: t.checker.userId,
      }),
    );
    expect(await reads(t.checker.db)).toMatchObject({ tender_piece: TENDER_FILES.length });
    // A named checker reads and does not write; it names nobody.
    expect(await rpcBool(t.checker.db, "writes_tender")).toBe(false);
    const byReader = await t.checker.db.rpc("grant_tender_reader", {
      p_project_id: t.projectId,
      p_user_id: producer.userId,
    });
    expect(byReader.error?.code).toBe(PERMISSION_DENIED);
    await ok(
      t.owner.db.rpc("withdraw_tender_reader", {
        p_project_id: t.projectId,
        p_user_id: t.checker.userId,
      }),
    );
    expect(await reads(t.checker.db)).toEqual(NOTHING);
    expect(audit()).toBe(before + 2);
  });

  it("hides the audit rows of the tender tables from a full member who is not named", async () => {
    const mine = async (db: Db) =>
      must(db.from("audit_event").select("table_name").eq("project_id", t.projectId));
    const owner = await mine(t.owner.db);
    expect(owner.some((r) => r.table_name === "tender_piece")).toBe(true);
    expect(owner.some((r) => r.table_name === "tender_reader")).toBe(true);
    const checker = await mine(t.checker.db);
    // It reads the audit trail of the project, without a row of a tender table.
    expect(checker.length).toBeGreaterThan(0);
    expect(checker.filter((r) => r.table_name.startsWith("tender_"))).toEqual([]);
  });

  it("lets a named producer write, withdraws it when its access becomes limited, and does not bring it back", async () => {
    await ok(
      t.owner.db.rpc("grant_tender_reader", {
        p_project_id: t.projectId,
        p_user_id: producer.userId,
      }),
    );
    expect(await rpcBool(producer.db, "writes_tender")).toBe(true);
    expect((await examineTenderDrop(producer.db, t.projectId, drop)).ok).toBe(true);
    const scope = (packages: string[] | null) =>
      ok(
        t.owner.db.rpc("set_member_scope", {
          p_project_id: t.projectId,
          p_user_id: producer.userId,
          p_work_package_ids: packages as string[],
        }),
      );
    await scope([t.wp.A]);
    expect(await reads(producer.db)).toEqual(NOTHING);
    expect(
      ownerSql(`select action || ' ' || cause from public.tender_reader
        where project_id = '${t.projectId}' and user_id = '${producer.userId}'
        order by seq desc limit 1`),
    ).toBe("revoke access_changed");
    // The limit lifted, the account reads the whole project again, not the tender file.
    await scope(null);
    expect(await rpcBool(producer.db, "reads_tender")).toBe(false);
    expect(await reads(producer.db)).toEqual(NOTHING);
    await ok(
      t.owner.db.rpc("grant_tender_reader", {
        p_project_id: t.projectId,
        p_user_id: producer.userId,
      }),
    );
    expect(await rpcBool(producer.db, "reads_tender")).toBe(true);
  });

  it("lists for the namer who reads and why, and for nobody else", async () => {
    const readers = await must(t.owner.db.rpc("tender_readers", { p_project_id: t.projectId }));
    const basis = Object.fromEntries(readers.map((r) => [r.user_id, r.basis]));
    expect(basis).toMatchObject({
      [t.owner.userId]: "owner",
      [administrator.userId]: "administrator",
      [producer.userId]: "named",
      [t.checker.userId]: "none",
      [t.limited.userId]: "limited",
    });
    // No external or revoked account is listed.
    for (const who of [t.do1, t.do2, t.revoked]) expect(basis[who.userId]).toBeUndefined();
  });
});

describe("the first separation: the offer and the contract", () => {
  it("keeps the text of a tender piece out of every table of the contract and of the studies", async () => {
    // The canary planted in two tender pieces is in the tender fragments, and nowhere else.
    expect(tablesHolding("like", `%${TENDER_CANARY}%`)).toBe("tender_fragment");
    // The contract search of the owner, who reads everything, does not find it.
    const found = await must(
      t.owner.db.rpc("search_fragments", { p_project_id: t.projectId, p_query: TENDER_CANARY }),
    );
    expect(found).toEqual([]);
    const words = await must(
      t.owner.db.rpc("search_fragments", { p_project_id: t.projectId, p_query: "façade nord" }),
    );
    expect(words).toEqual([]);
  });

  it("cannot be cited by an assessment or a requirement, nor shared with a party", async () => {
    const fragment = await must(
      t.owner.db
        .from("tender_fragment")
        .select("id, text")
        .eq("project_id", t.projectId)
        .like("text", `%${TENDER_CANARY}%`)
        .limit(1)
        .single(),
    );
    const assessed = await t.owner.db.rpc("record_assessment", {
      p_comment_id: t.comment.id,
      p_technical_merit: "justified",
      p_contract_status: "in_scope",
      p_proposed_reply: "Voir l'offre.",
      p_origin: "human",
      p_status: "proposed",
      p_citations: [{ fragment_id: fragment.id, passage: fragment.text }],
    });
    expect(assessed.error).not.toBeNull();
    const required = await t.owner.db.rpc("propose_requirement", {
      p_fragment_id: fragment.id,
      p_text: "Accès par la façade nord.",
      p_passage: fragment.text,
      p_origin: "human",
    });
    expect(required.error).not.toBeNull();
    const shared = await t.owner.db.rpc("share_document", {
      p_document_id: pieceOf("Mémoire technique.docx"),
      p_party_id: t.parties.X,
      p_action: "share",
    });
    expect(shared.error).not.toBeNull();
    expect(await reads(t.do1.db)).toEqual(NOTHING);
  });

  it("sends the model no word of a tender piece when the features of the contract run", async () => {
    /** The deterministic stand-in, keeping everything each call was given. */
    class Recording extends SimulatedModel {
      sent: string[] = [];
      override async assess(prompt: Prompt, candidates: CandidateFragment[]) {
        this.sent.push(JSON.stringify([prompt, candidates]));
        return super.assess(prompt, candidates);
      }
      override async proposeRequirement(prompt: Prompt, fragment: CandidateFragment) {
        this.sent.push(JSON.stringify([prompt, fragment]));
        return super.proposeRequirement(prompt, fragment);
      }
    }
    const model = new Recording();
    // Run by the owner, who reads the tender file and everything else of the project.
    await assessProject(t.owner.db, model, t.projectId);
    await proposeRequirements(t.owner.db, model, t.projectId);
    expect(model.sent.length).toBeGreaterThan(1);
    const sent = model.sent.join("\n");
    expect(sent).not.toContain(TENDER_CANARY);
    for (const amount of PLANTED_AMOUNTS) expect(sent).not.toMatch(amount);
    // What these runs recorded holds none of it either.
    expect(tablesHolding("like", `%${TENDER_CANARY}%`)).toBe("tender_fragment");
  });

  it("is referenced by no table outside its own, and no function outside its own reads it", () => {
    // Every column of another table that names a fragment is a foreign key to the fragments of
    // the contract and of the studies: a tender fragment, which is not one, cannot be cited by
    // an assessment, a requirement version, a check input or any later table.
    expect(
      ownerSql(`select coalesce(string_agg(c.relname || '.' || a.attname, ' '), '')
        from pg_attribute a join pg_class c on c.oid = a.attrelid
        where c.relnamespace = 'public'::regnamespace and c.relkind = 'r'
          and c.relname not like 'tender\\_%' and a.attnum > 0 and not a.attisdropped
          and a.attname like '%fragment\\_id'
          and not exists (select 1 from pg_constraint k
            where k.contype = 'f' and k.conrelid = c.oid and a.attnum = any(k.conkey)
              and k.confrelid = 'public.fragment'::regclass)`),
    ).toBe("");
    // No foreign key of a table of the contract or of the studies points at a tender table.
    expect(
      count(`pg_constraint where contype = 'f' and confrelid::regclass::text like 'tender\\_%'
        and conrelid::regclass::text not like 'tender\\_%'`),
    ).toBe(0);
    // No view reads a tender table, and no function but the tender file's own names one.
    expect(count(`pg_views where schemaname = 'public' and definition like '%tender\\_%'`)).toBe(0);
    const functions = ownerSql(`select p.proname from pg_proc p
      where p.pronamespace = 'public'::regnamespace and p.prosrc ~ 'tender_(piece|fragment|reader|pair|reading|finding|sampled|item|model|quote|priced_reference)'
      order by 1`).split("\n");
    expect(functions).toEqual([
      // R137: the rule of who reads the tender file, whatever the session; account_reads_tender
      // adds that an API session never does.
      "account_reads_tender_any_session",
      // R90: the offer assumptions register and its runs.
      "claim_tender_item_call",
      // R91: the quotes: a call of a comparison claimed, and what it returned.
      "claim_tender_quote_call",
      // R89b: a campaign of the sampled audit of the tender file's findings.
      "create_tender_sampled_audit",
      "decide_tender_item",
      "end_tender_item_run",
      // R89: the export of feedback leaves the rows on a finding of the tender file out for an
      // account that does not read it; it names the kind and reads no tender table.
      "feedback_export",
      "grant_tender_reader",
      "import_tender_piece",
      // R137: a tender batch opened through the API answers `known` for a file whose digest is
      // already a piece of the tender file the caller writes; nothing else of it is read.
      "open_upload_batch",
      // R88: the readings of the pricing coverage.
      "record_tender_coverage",
      "record_tender_item",
      "record_tender_item_fate",
      "record_tender_item_scan",
      // R87: the pairs and the readings of the comparison with the signed baseline.
      "record_tender_pair",
      // R91: the reference priced for a line, a comparison and the detail of a quote.
      "record_tender_priced_reference",
      "record_tender_quote_comparison",
      "record_tender_quote_detail",
      "record_tender_reading",
      // R89b: a verdict on a drawn finding.
      "record_tender_sampled_audit_verdict",
      "record_tender_standing",
      // R89: feedback on a finding (R5a) reads its project and its pass, and nothing else of
      // it, for an account that reads the tender file.
      "require_scope_of",
      "send_feedback",
      // R90: the deployment's setting, off by default.
      "set_tender_model_setting",
      "set_tender_quote_line",
      "start_tender_item_run",
      // R92b: the offer's passages a question finds, and the check of an exchange with the
      // assistant that used them.
      "tender_assistant_exchange_check",
      "tender_assistant_search",
      // R89b: the findings a campaign draws from, each once.
      "tender_audit_population",
      // R89: whether a finding cites the contract side, the register and the status of a finding.
      "tender_finding_contract_sided",
      // R91: the version of the feature a finding was recorded under, for feedback and the
      // sampled audit.
      "tender_finding_subject_version",
      "tender_item_guard",
      "tender_item_packages",
      "tender_item_people",
      "tender_item_remaining",
      "tender_item_rows",
      "tender_item_version_guard",
      "tender_model_enabled",
      "tender_model_guard",
      "tender_model_on",
      "tender_pairs_at",
      "tender_piece_counts",
      // R91: the reading of the pass written by the database, a quote as a writer reaches it,
      // the links in force, the check of every row of a comparison, and the validity dates.
      "tender_priced_reading",
      "tender_quote_for_writer",
      "tender_quote_links",
      "tender_quote_row_citations",
      "tender_quote_validity",
      "tender_reader_follow",
      "tender_reader_named",
      "tender_reader_recheck",
      "tender_readers",
      "tender_register",
      // R89b: the counts of a campaign.
      "tender_sampled_audit_report",
      // R137: the files the caller sent through the API for the tender file, until they are
      // pieces; only their digests are compared with the pieces'.
      "tender_uploads_waiting",
      "triage_tender_finding",
      "withdraw_tender_reader",
    ]);
  });
});

describe("the edges of an import and of a naming", () => {
  /** A lump sum written across the price and the quantity column, the price column first. */
  const LUMP = {
    path: "Etude complémentaire.xlsx",
    sheet: "Etude",
    mapping: { designation: "B", article: "A", unit: "C", price: "D", quantity: "E" },
    planted: "(76)[[:space:].,\u00a0\u202f]?(543)",
  };
  let lump: { path: string; bytes: Uint8Array }[];
  let lumpDecision: TenderDecision;

  const named = (userId: string) =>
    ownerSql(`select public.tender_reader_named('${t.projectId}', '${userId}')`) === "t";
  const takeoffDecision = (): TenderDecision => ({
    sha256: sha256(fixture.files[TAKEOFF.path] as Uint8Array),
    kind: "takeoff",
    standing: "internal",
    rows: { sheet: TAKEOFF.sheet, mapping: TAKEOFF.mapping },
  });

  beforeAll(async () => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet(LUMP.sheet);
    sheet.addRow(["Art", "Désignation", "U", "PU", "Qté"]);
    sheet.addRow(["9.1", "Mise en service, forfait", "ens", 76543.21, null]);
    sheet.mergeCells("D2:E2");
    sheet.addRow(["9.2", "Essais", "ens", 76543.21, 1]);
    const bytes = new Uint8Array(await workbook.xlsx.writeBuffer());
    lump = [{ path: LUMP.path, bytes }];
    lumpDecision = {
      sha256: sha256(bytes),
      kind: "pricing_study",
      standing: "internal",
      rows: { sheet: LUMP.sheet, mapping: LUMP.mapping },
    };
  });

  it("refuses a decision that maps the price column a second time, or labels a kind with blanks", async () => {
    for (const column of ["designation", "article", "unit", "quantity"] as const)
      await expect(
        importTenderDrop(t.owner.db, t.projectId, lump, [
          {
            ...lumpDecision,
            rows: { sheet: LUMP.sheet, mapping: { designation: "B", price: "D", [column]: "D" } },
          },
        ]),
      ).rejects.toThrow();
    await expect(
      importTenderDrop(t.owner.db, t.projectId, lump, [
        { ...lumpDecision, kind: "other", kindLabel: " \u00a0 " },
      ]),
    ).rejects.toThrow();
    expect(pieceOf(LUMP.path)).toBe("");
  });

  it("records nothing of a file the storage refused, and says so", async () => {
    const objects = tenderObjects();
    storage.refuses = true;
    try {
      const refused = await importTenderDrop(t.owner.db, t.projectId, lump, [lumpDecision]);
      expect(refused.ok && refused.outcomes.map((o) => (o.ok ? "ok" : o.error))).toEqual([
        "notStored",
      ]);
    } finally {
      storage.refuses = false;
    }
    expect(pieceOf(LUMP.path)).toBe("");
    expect(tenderObjects()).toBe(objects);
  });

  it("reads no amount through a cell merged into the price column", async () => {
    const result = await importTenderDrop(t.owner.db, t.projectId, lump, [lumpDecision]);
    expect(result.ok && result.outcomes.map((o) => o.ok)).toEqual([true]);
    const rows = await must(
      t.owner.db
        .from("tender_fragment")
        .select("text, quantity, price_state")
        .eq("piece_id", pieceOf(LUMP.path))
        .order("ordinal"),
    );
    expect(rows).toEqual([
      { text: "Mise en service, forfait — ens", quantity: null, price_state: "filled" },
      { text: "Essais — 1 ens", quantity: "1", price_state: "filled" },
    ]);
    expect(tablesHolding("~", `${LUMP.planted}[.,]21`)).toBe("");
    expect(
      count(`public.tender_fragment f where f.project_id = '${t.projectId}'
        and concat_ws(' ', f.text, f.quantity, f.unit, f.price_mention, f.article)
          ~ '${LUMP.planted}'`),
    ).toBe(0);
  });

  // An import lasts: the account may be withdrawn while it runs. It then records nothing more,
  // and the bytes of the pieces already there stay where they are.
  it("removes no stored file when the writer is withdrawn in the middle of an import", async () => {
    const takeoff = pieceOf(TAKEOFF.path);
    const withdrawnAfter = (checks: number) => {
      let seen = 0;
      return new Proxy(producer.db, {
        get(target, property) {
          if (property === "rpc")
            return (name: string, args: unknown) => {
              const call = target.rpc(name as never, args as never);
              if (name !== "writes_tender" || ++seen !== checks) return call;
              return call.then(async (answer) => {
                await ok(
                  t.owner.db.rpc("withdraw_tender_reader", {
                    p_project_id: t.projectId,
                    p_user_id: producer.userId,
                  }),
                );
                return answer;
              });
            };
          const value = Reflect.get(target, property);
          return typeof value === "function" ? value.bind(target) : value;
        },
      }) as Db;
    };
    const objects = tenderObjects();
    // Withdrawn after the check that opens the import, then after the check made for the file.
    for (const checks of [1, 2]) {
      if (!named(producer.userId))
        await ok(
          t.owner.db.rpc("grant_tender_reader", {
            p_project_id: t.projectId,
            p_user_id: producer.userId,
          }),
        );
      vi.spyOn(console, "warn").mockImplementation(() => {});
      const result = await importTenderDrop(withdrawnAfter(checks), t.projectId, drop, [
        takeoffDecision(),
      ]);
      expect(result.ok && result.outcomes.map((o) => (o.ok ? "ok" : o.error))).toEqual([
        "forbidden",
      ]);
      expect(named(producer.userId)).toBe(false);
      expect(tenderObjects()).toBe(objects);
      const served = await readTenderPieceFile(t.owner.db, takeoff);
      expect(
        Buffer.from(served?.bytes ?? []).equals(
          Buffer.from(fixture.files[TAKEOFF.path] as Uint8Array),
        ),
      ).toBe(true);
    }
  });

  it("puts back the bytes of a piece that lost them when the same file is sent again", async () => {
    const takeoff = pieceOf(TAKEOFF.path);
    const path = ownerSql(`select storage_path from public.tender_piece where id = '${takeoff}'`);
    await serviceClient().storage.from(TENDER_BUCKET).remove([path]);
    expect(await readTenderPieceFile(t.owner.db, takeoff)).toBeNull();
    const again = await importTenderDrop(t.owner.db, t.projectId, drop, [takeoffDecision()]);
    expect(again.ok && again.outcomes.map((o) => (o.ok ? "ok" : o.error))).toEqual([
      "alreadyInTender",
    ]);
    expect((await readTenderPieceFile(t.owner.db, takeoff))?.bytes.length).toBe(
      (fixture.files[TAKEOFF.path] as Uint8Array).length,
    );
  });

  it("names nobody who reads the tender file already, oneself included", async () => {
    const before = tenderRows("tender_reader");
    for (const [by, who] of [
      [administrator, administrator],
      [t.owner, administrator],
      [administrator, t.owner],
    ] as const) {
      const refused = await by.db.rpc("grant_tender_reader", {
        p_project_id: t.projectId,
        p_user_id: who.userId,
      });
      expect(refused.error?.code).toBe("23505");
    }
    expect(tenderRows("tender_reader")).toBe(before);
    await ok(
      t.owner.db.rpc("grant_tender_reader", {
        p_project_id: t.projectId,
        p_user_id: producer.userId,
      }),
    );
    // The list tells a grant from a role: only a grant can be withdrawn.
    const readers = await must(t.owner.db.rpc("tender_readers", { p_project_id: t.projectId }));
    expect(
      Object.fromEntries(readers.filter((r) => r.reads).map((r) => [r.user_id, r.named])),
    ).toEqual({
      [t.owner.userId]: false,
      [administrator.userId]: false,
      [producer.userId]: true,
    });
  });

  it("gives no account the sequences that order its rows", () => {
    const open = ownerSql(`select coalesce(string_agg(c.relname || ':' || r.rolname, ' '), '')
      from pg_class c cross join pg_roles r
      where c.relkind = 'S' and c.relnamespace = 'public'::regnamespace
        and c.relname like 'tender\\_%'
        and r.rolname in ('anon', 'authenticated', 'service_role')
        and has_sequence_privilege(r.oid, c.oid, 'select, usage, update')`);
    expect(open).toBe("");
    // R137 adds the sequence of the tender uploads switch (tender_upload_setting).
    expect(count(`pg_class where relkind = 'S' and relname like 'tender\\_%'`)).toBe(24);
  });

  // An account's access narrows in one transaction while another names it: neither sees the
  // other's uncommitted row. The grant waits for the change, then looks again.
  it("names no account whose access is narrowed while the naming waits", async () => {
    const asOwner = `select set_config('request.jwt.claims',
      '{"sub":"${t.owner.userId}","role":"authenticated","aal":"aal2"}', true);
      set local role authenticated;`;
    const narrowing = new Promise<string>((resolve) =>
      execFile(
        "psql",
        [
          DB_URL,
          "-v",
          "ON_ERROR_STOP=1",
          "-Atc",
          `begin; ${asOwner} select public.set_member_scope('${t.projectId}',
            '${t.checker.userId}', array['${t.wp.A}']::uuid[]); select pg_sleep(3); commit;`,
        ],
        (error, _out, stderr) => resolve(error ? `failed: ${stderr}` : "committed"),
      ),
    );
    // The change is made and not committed once its transaction sleeps.
    await vi.waitFor(
      () =>
        expect(
          count(`pg_stat_activity where pid <> pg_backend_pid() and state = 'active'
            and wait_event = 'PgSleep' and query like '%set_member_scope%'`),
        ).toBe(1),
      { timeout: 20_000, interval: 100 },
    );
    const granted = await t.owner.db.rpc("grant_tender_reader", {
      p_project_id: t.projectId,
      p_user_id: t.checker.userId,
    });
    expect(await narrowing).toBe("committed");
    expect(granted.error?.code).toBe("AR120");
    expect(named(t.checker.userId)).toBe(false);
    // The limit lifted, the account reads the whole project again, and not the tender file.
    await ok(
      t.owner.db.rpc("set_member_scope", {
        p_project_id: t.projectId,
        p_user_id: t.checker.userId,
        p_work_package_ids: null as never,
      }),
    );
    expect(await rpcBool(t.checker.db, "reads_tender")).toBe(false);
    expect(await reads(t.checker.db)).toEqual(NOTHING);
  }, 60_000);
});
