import ExcelJS from "exceljs";
import { unzipSync } from "fflate";
import { beforeAll, describe, expect, it } from "vitest";
import type { Json } from "@/lib/database.types";
import { importSnagList } from "@/lib/snags/import.server";
import type { SnagMapping } from "@/lib/snags/sheet";
import { readSnags } from "@/lib/snags/snags.server";
import { countSnags, filterSnags } from "@/lib/snags/state";
import { writeBackSnagSheet } from "@/lib/snags/writeback.server";
import { steeringLists } from "@/lib/steering/build";
import { readSteeringInput } from "@/lib/steering/steering.server";
import { addExternal } from "./access-setup";
import { type Db, newUser, ownerSql } from "./helpers";
import { must, registerTeam, TODAY } from "./register-setup";

// R104: the snag list of the handover. An import reconciles its count with the sheet's rows and
// lists every unread row, records no model call, keeps a snag's states across lists by its
// reference; each state and assignment is an inserted row; the sheet written back differs only in
// the mapped cells; the steering figures equal their lists; R11 matrix. Fabricated sheets.

const PERMISSION_DENIED = "42501";
const STATE = "AR229";
const COUNTS = "AR230";
const ASSIGNEE = "AR231";
const code = (r: { error: { code?: string } | null }) => r.error?.code;

const inDays = (days: number, from = TODAY) => {
  const d = new Date(`${from}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

const mapping: SnagMapping = {
  sheetName: "OPR",
  headerRow: 1,
  columns: {
    reference: { column: "A", header: "N°" },
    description: { column: "B", header: "Réserve" },
    workPackage: { column: "C", header: "Lot" },
    due: { column: "D", header: "Échéance" },
    status: { column: "E", header: "Statut" },
    statusDate: { column: "F", header: "Date levée" },
  },
};

async function workbook(rows: (string | null)[][]) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("OPR");
  ws.getRow(1).values = [
    "N°",
    "Réserve",
    "Lot",
    "Échéance",
    "Statut",
    "Date levée",
    "Commentaire MOE",
  ];
  rows.forEach((r, i) => {
    r.forEach((v, j) => {
      if (v !== null) ws.getCell(i + 2, j + 1).value = v;
    });
  });
  return new Uint8Array(await wb.xlsx.writeBuffer());
}

type Account = Awaited<ReturnType<typeof newUser>>;
let t: Awaited<ReturnType<typeof registerTeam>> & {
  limitedA: Account;
  manager: Account;
  do1: Account;
  A: string;
  B: string;
  first: Uint8Array;
  listId: string;
};

const snagOf = async (db: Db, reference: string) => {
  const found = (await readSnags(db, t.projectId)).find((s) => s.reference === reference);
  if (!found) throw new Error(`no snag ${reference}`);
  return found;
};
const state = (db: Db, snagId: string, s: string, on = TODAY, note?: string) =>
  db.rpc("record_snag_state", {
    p_snag_id: snagId,
    p_state: s as "cleared",
    p_stated_on: on,
    p_note: note,
  });

beforeAll(async () => {
  const team = await registerTeam();
  const [limitedA, manager, do1] = await Promise.all([newUser(), newUser(), newUser()]);
  const { owner, projectId } = team;
  const wp = (c: string) =>
    must(
      owner.db.rpc("create_work_package", {
        p_project_id: projectId,
        p_code: c,
        p_name: `Lot ${c}`,
        p_trade: "hvac",
      }),
    );
  const A = await wp("CVC");
  const B = await wp("ELEC");
  const internal = (
    await must(
      owner.db
        .from("party")
        .select("id")
        .eq("project_id", projectId)
        .eq("kind", "internal")
        .single(),
    )
  ).id;
  await must(
    owner.db.rpc("add_party_member", {
      p_party_id: internal,
      p_email: limitedA.email,
      p_work_package_ids: [A],
    }),
  );
  for (const [who, role] of [
    [limitedA, "producer"],
    [manager, "management"],
  ] as const)
    await must(
      owner.db.rpc("grant_role", { p_project_id: projectId, p_email: who.email, p_role: role }),
    );
  const X = await must(owner.db.rpc("create_party", { p_project_id: projectId, p_name: "BE X" }));
  await addExternal(owner.db, X, do1.email, [A]);
  const first = await workbook([
    ["R-1", "Grille non fixée", "cvc", "31/01/2027", "Ouvert", null, "à voir"],
    ["R-2", "Calorifuge déchiré", "CVC", "2026-12-01"],
    ["R-3", "Tableau non repéré", "ELEC", null],
    ["R-4", "Sans lot connu", "PLB", "dans 15 jours"],
    [null, "Sans référence"],
    ["R-5", null],
    ["R-6", "Doublon 1"],
    ["R-6", "Doublon 2"],
  ]);
  t = { ...team, limitedA, manager, do1, A, B, first, listId: "" };
});

const modelCalls = () => Number(ownerSql("select count(*) from public.model_call"));

describe("R104 importing a snag list", () => {
  it("reconciles its count with the sheet's rows, lists every unread row and calls no model", async () => {
    const calls = modelCalls();
    const done = await importSnagList(t.owner.db, t.projectId, "opr.xlsx", t.first, mapping);
    expect(done).toMatchObject({ ok: true, sourceRows: 8, read: 4, added: 4, carried: 0 });
    if (!done.ok) return;
    expect(done.unread).toEqual([
      { row: 6, reason: "missingReference" },
      { row: 7, reason: "missingDescription" },
      { row: 8, reason: "duplicateReference" },
      { row: 9, reason: "duplicateReference" },
    ]);
    expect(modelCalls()).toBe(calls);
    const list = await must(
      t.owner.db
        .from("snag_list")
        .select("id, source_rows, read_rows, unread")
        .eq("project_id", t.projectId)
        .single(),
    );
    expect(list.source_rows).toBe(list.read_rows + (list.unread as unknown[]).length);
    t.listId = list.id;
    const rows = await readSnags(t.owner.db, t.projectId);
    expect(rows.map((r) => r.reference)).toEqual(["R-1", "R-2", "R-3", "R-4"]);
    const byRef = new Map(rows.map((r) => [r.reference, r]));
    // The package by its code, case ignored; a code of no package kept as written.
    expect(byRef.get("R-1")).toMatchObject({ workPackageId: t.A, dueOn: "2027-01-31" });
    expect(byRef.get("R-3")?.workPackageId).toBe(t.B);
    expect(byRef.get("R-4")).toMatchObject({
      workPackageId: null,
      importedWorkPackage: "PLB",
      importedDue: "dans 15 jours",
      dueOn: null,
    });
    expect(rows.every((r) => r.state === "open" && r.inLatestList)).toBe(true);
  });

  it("refuses counts that do not add up, a sheet not stored, and an importer without the role", async () => {
    const m = await must(
      t.owner.db.from("snag_sheet_mapping").select("id").eq("project_id", t.projectId).single(),
    );
    const list = await must(
      t.owner.db.from("snag_list").select("sha256").eq("project_id", t.projectId).single(),
    );
    const record = (db: Db, sha: string, source: number) =>
      db.rpc("record_snag_list", {
        p_project_id: t.projectId,
        p_mapping_id: m.id,
        p_file_name: "x.xlsx",
        p_sha256: sha,
        p_source_rows: source,
        p_unread: [],
        p_lines: [{ row: 2, reference: "Z-1", description: "x" }],
      });
    expect(code(await record(t.owner.db, list.sha256, 2))).toBe(COUNTS);
    expect(code(await record(t.owner.db, "f".repeat(64), 1))).toBe("22023");
    expect(code(await record(t.checker.db, list.sha256, 1))).toBe(PERMISSION_DENIED);
    expect(code(await record(t.limitedA.db, list.sha256, 1))).toBe(PERMISSION_DENIED);
    // A row read on the header row (the write back would write over a header), too many rows.
    const at = (row: number, source = 1, unread: Json[] = []) =>
      t.owner.db.rpc("record_snag_list", {
        p_project_id: t.projectId,
        p_mapping_id: m.id,
        p_file_name: "x.xlsx",
        p_sha256: list.sha256,
        p_source_rows: source,
        p_unread: unread,
        p_lines: [{ row, reference: "Z-1", description: "x" }],
      });
    expect(code(await at(1))).toBe("22023");
    const junk = Array.from({ length: 20000 }, (_, i) => ({ row: i + 3, reason: "mergedCell" }));
    expect(code(await at(2, 20001, junk))).toBe("22023");
    // A row not read is a row below the header with a reason the screen names, nothing else.
    for (const item of [
      { row: 3, reason: "anything" },
      { row: 3, reason: "mergedCell", note: "free text" },
      { row: 1, reason: "mergedCell" },
      { row: "3", reason: "mergedCell" },
      { row: 3.5, reason: "mergedCell" },
      "mergedCell",
    ]) {
      expect(code(await at(2, 2, [item]))).toBe("22023");
    }
    const refused = await importSnagList(t.checker.db, t.projectId, "x.xlsx", t.first, mapping);
    expect(refused).toEqual({ ok: false, error: "forbidden" });
    // A sheet whose mapped header differs is refused before anything is stored.
    const moved = await importSnagList(t.owner.db, t.projectId, "x.xlsx", t.first, {
      ...mapping,
      columns: { ...mapping.columns, description: { column: "B", header: "Désignation" } },
    });
    expect(moved).toEqual({ ok: false, error: "layoutChanged" });
  });
});

describe("R104 states and assignments", () => {
  it("records each state as an inserted row, in the order the database allows", async () => {
    const r1 = await snagOf(t.owner.db, "R-1");
    expect(code(await state(t.owner.db, r1.id, "accepted"))).toBe(STATE);
    expect(code(await state(t.owner.db, r1.id, "cleared", inDays(1)))).toBe("22023");
    await must(state(t.owner.db, r1.id, "cleared", inDays(-3), "Grille refixée"));
    expect(code(await state(t.owner.db, r1.id, "refused", inDays(-4)))).toBe("22023");
    await must(state(t.checker.db, r1.id, "refused", inDays(-2)));
    await must(state(t.owner.db, r1.id, "cleared", inDays(-1)));
    await must(state(t.approver.db, r1.id, "accepted", TODAY));
    expect(code(await state(t.owner.db, r1.id, "cleared"))).toBe(STATE);
    const rows = await must(
      t.owner.db
        .from("snag_state")
        .select("id, state, stated_on, note")
        .eq("snag_id", r1.id)
        .order("seq"),
    );
    expect(rows.map((r) => r.state)).toEqual(["cleared", "refused", "cleared", "accepted"]);
    expect(rows[0]?.note).toBe("Grille refixée");
    expect((await snagOf(t.owner.db, "R-1")).state).toBe("accepted");
    // Inserted rows only: nobody updates or deletes one, not even the database owner.
    const id = rows[0]?.id as string;
    expect(() =>
      ownerSql(`update public.snag_state set state = 'refused' where id = '${id}'`),
    ).toThrow();
    expect(() => ownerSql(`delete from public.snag_state where id = '${id}'`)).toThrow();
    const write = await t.owner.db.from("snag_state").insert({
      project_id: t.projectId,
      snag_id: r1.id,
      state: "reopened",
      stated_on: TODAY,
    });
    expect(write.error).not.toBeNull();
  });

  it("assigns within the caller's packages, to an account that holds the package", async () => {
    const r2 = await snagOf(t.owner.db, "R-2");
    const r3 = await snagOf(t.owner.db, "R-3");
    const assign = (db: Db, snag: string, wp: string | null, who: string | null, due?: string) =>
      db.rpc("assign_snag", {
        p_snag_id: snag,
        p_work_package_id: wp ?? undefined,
        p_assignee_id: who ?? undefined,
        p_due_on: due,
      });
    await must(assign(t.owner.db, r2.id, t.A, t.limitedA.userId, inDays(-2)));
    expect(await snagOf(t.limitedA.db, "R-2")).toMatchObject({
      assigneeId: t.limitedA.userId,
      dueOn: inDays(-2),
      workPackageId: t.A,
    });
    // A limited account moves a snag only between its own packages; nobody hands a package to
    // an account that does not hold it, or to one whose role does not act on snags.
    expect(code(await assign(t.limitedA.db, r2.id, t.B, null))).toBe(PERMISSION_DENIED);
    expect(code(await assign(t.owner.db, r3.id, t.B, t.limitedA.userId))).toBe(ASSIGNEE);
    expect(code(await assign(t.owner.db, r3.id, t.B, t.manager.userId))).toBe(ASSIGNEE);
    expect(code(await assign(t.owner.db, r3.id, t.B, t.do1.userId))).toBe(ASSIGNEE);
    expect(code(await assign(t.manager.db, r3.id, t.B, null))).toBe(PERMISSION_DENIED);
    expect(code(await assign(t.do1.db, r2.id, t.A, null))).toBe(PERMISSION_DENIED);
  });
});

describe("R104 who reads (R11 matrix)", () => {
  it("lets our accounts read within their packages, a design office nothing", async () => {
    const all = (await readSnags(t.owner.db, t.projectId)).map((s) => s.reference);
    expect(all).toEqual(["R-1", "R-2", "R-3", "R-4"]);
    expect((await readSnags(t.checker.db, t.projectId)).length).toBe(4);
    expect((await readSnags(t.manager.db, t.projectId)).length).toBe(4);
    // Limited to the package of CVC: R-1 and R-2; R-3 is ELEC's, R-4 of no package.
    expect((await readSnags(t.limitedA.db, t.projectId)).map((s) => s.reference)).toEqual([
      "R-1",
      "R-2",
    ]);
    // The predicates behind the policies answer nobody directly: not even a snag's package.
    const r1 = (await snagOf(t.owner.db, "R-1")).id;
    expect(code(await t.outsider.db.rpc("snag_package", { p_snag_id: r1 }))).toBe(
      PERMISSION_DENIED,
    );
    expect(code(await t.outsider.db.rpc("snag_reader", { p_project_id: t.projectId }))).toBe(
      PERMISSION_DENIED,
    );
    for (const reader of [t.do1, t.outsider]) {
      expect(await readSnags(reader.db, t.projectId)).toEqual([]);
      for (const table of ["snag", "snag_line", "snag_state", "snag_list"] as const)
        expect(
          await must(reader.db.from(table).select("id").eq("project_id", t.projectId)),
        ).toEqual([]);
    }
    // The list's file and unread rows: full access only.
    expect(
      await must(t.limitedA.db.from("snag_list").select("id").eq("project_id", t.projectId)),
    ).toEqual([]);
    expect(code(await t.limitedA.db.rpc("snag_sheet_writeback", { p_list_id: t.listId }))).toBe(
      PERMISSION_DENIED,
    );
  });
});

describe("R104 figures and lists", () => {
  it("counts in the steering view exactly the snags its lists hold", async () => {
    const input = await readSteeringInput(t.owner.db, t.projectId, TODAY);
    if (!input) throw new Error("no steering input");
    const lists = steeringLists(input);
    const rows = await readSnags(t.owner.db, t.projectId);
    expect(lists.snags_to_clear.map((i) => i.id).sort()).toEqual(
      filterSnags(rows, "toClear", TODAY)
        .map((s) => s.id)
        .sort(),
    );
    expect(lists.snags_awaiting_answer).toHaveLength(countSnags(rows, TODAY).awaitingAnswer);
    expect(lists.snags_overdue.map((i) => i.id)).toEqual([(await snagOf(t.owner.db, "R-2")).id]);
    // R-1 is accepted: in no figure.
    const r1 = (await snagOf(t.owner.db, "R-1")).id;
    expect(
      Object.values(lists)
        .flat()
        .some((i) => i.id === r1),
    ).toBe(false);
  });
});

describe("R104 writing the states back", () => {
  it("changes only the mapped cells of the snags whose state was recorded", async () => {
    const r3 = await snagOf(t.owner.db, "R-3");
    await must(state(t.owner.db, r3.id, "cleared", inDays(-1)));
    const done = await writeBackSnagSheet(t.owner.db, t.listId, "fr");
    expect(done.ok).toBe(true);
    if (!done.ok) return;
    expect(done).toMatchObject({ written: 2, untouched: 2, notWritten: [] });
    // R-1's status cell said "Ouvert": written over, and reported so that a person checks it.
    expect(done.replaced).toEqual([{ cell: "E2", before: "Ouvert" }]);
    const before = unzipSync(t.first);
    const after = unzipSync(done.bytes);
    expect(Object.keys(after).sort()).toEqual(Object.keys(before).sort());
    for (const [name, content] of Object.entries(before))
      if (name !== "xl/worksheets/sheet1.xml") expect(after[name]).toEqual(content);
    const read = async (bytes: Uint8Array) => {
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(bytes as unknown as ArrayBuffer);
      const ws = wb.getWorksheet("OPR");
      const cells = new Map<string, unknown>();
      ws?.eachRow((row) =>
        row.eachCell({ includeEmpty: false }, (cell) => {
          cells.set(cell.address, cell.value);
        }),
      );
      return cells;
    };
    const was = await read(t.first);
    const now = await read(done.bytes);
    const changed = [...new Set([...was.keys(), ...now.keys()])]
      .filter((a) => was.get(a) !== now.get(a))
      .sort();
    // R-1 (row 2) accepted, R-3 (row 4) cleared; R-2 and R-4 have no state recorded.
    expect(changed).toEqual(["E2", "E4", "F2", "F4"]);
    expect(now.get("E2")).toBe("Levée acceptée");
    expect(now.get("F2")).toBe(TODAY);
    expect(now.get("E4")).toBe("Levée");
    expect(now.get("F4")).toBe(inDays(-1));
    expect(now.get("G2")).toBe("à voir");
    expect(code(await t.checker.db.rpc("snag_sheet_writeback", { p_list_id: t.listId }))).toBe(
      PERMISSION_DENIED,
    );
  });
});

describe("R104 a list issued again", () => {
  it("keeps the states of the snags it names again and lists apart those it drops", async () => {
    // A person moves R-1's due date before the list is issued again with the same date.
    const r1 = await snagOf(t.owner.db, "R-1");
    await must(
      t.owner.db.rpc("assign_snag", {
        p_snag_id: r1.id,
        p_work_package_id: t.A,
        p_due_on: inDays(30),
      }),
    );
    const second = await workbook([
      ["R-1", "Grille non fixée", "CVC", "31/01/2027"],
      ["R-3", "Tableau non repéré", "ELEC", null],
      ["R-7", "Nouvelle réserve", "CVC", null],
    ]);
    const done = await importSnagList(t.owner.db, t.projectId, "opr-2.xlsx", second, mapping);
    expect(done).toMatchObject({ ok: true, read: 3, carried: 2, added: 1, absent: 2 });
    const rows = await readSnags(t.owner.db, t.projectId);
    const byRef = new Map(rows.map((r) => [r.reference, r]));
    // The person's date stands: the project manager did not change R-1's.
    expect(byRef.get("R-1")).toMatchObject({
      state: "accepted",
      inLatestList: true,
      dueOn: inDays(30),
    });
    expect(byRef.get("R-3")).toMatchObject({ state: "cleared", inLatestList: true });
    expect(byRef.get("R-2")).toMatchObject({ inLatestList: false, assigneeId: t.limitedA.userId });
    expect(byRef.get("R-7")).toMatchObject({ state: "open", inLatestList: true });
    // Absent snags are listed, never counted.
    const counts = countSnags(rows, TODAY);
    expect(counts.absent).toBe(2);
    expect(counts.overdue).toBe(0);
    // A list that moves R-1's date: the project manager's new date is in force.
    const third = await workbook([
      ["R-1", "Grille non fixée", "CVC", "28/02/2027"],
      ["R-3", "Tableau non repéré", "ELEC", null],
      ["R-7", "Nouvelle réserve", "CVC", null],
    ]);
    expect(
      await importSnagList(t.owner.db, t.projectId, "opr-3.xlsx", third, mapping),
    ).toMatchObject({ ok: true, carried: 3, added: 0, absent: 0 });
    expect(await snagOf(t.owner.db, "R-1")).toMatchObject({
      dueOn: "2027-02-28",
      workPackageId: t.A,
    });
    // The same mapping is used again, not saved twice.
    expect(
      await must(t.owner.db.from("snag_sheet_mapping").select("id").eq("project_id", t.projectId)),
    ).toHaveLength(1);
  });

  it("keeps the stored sheets out of the intake purge and in the project's archive", async () => {
    const lists = await must(
      t.owner.db.from("snag_list").select("sha256, storage_path").eq("project_id", t.projectId),
    );
    const sha = lists[0]?.sha256 as string;
    // The same bytes dropped in the contract intake three days ago and never imported.
    ownerSql(`set session_replication_role = replica;
      insert into public.intake_file (project_id, batch_id, ordinal, path, file_name, sha256,
        byte_size, created_by, created_at)
      values ('${t.projectId}', gen_random_uuid(), 0, 'opr.xlsx', 'opr.xlsx', '${sha}', 1,
        '${t.owner.userId}', now() - interval '3 days')`);
    expect(ownerSql("select count(*) from public.intake_expired_objects()")).toBeDefined();
    expect(
      ownerSql(
        `select count(*) from public.intake_expired_objects() n where n = '${t.projectId}/${sha}'`,
      ),
    ).toBe("0");
    const files = ownerSql(
      `select string_agg(name, ',' order by name) from public.project_archive_files('${t.projectId}') where source = 'snag_list'`,
    );
    expect(files.split(",").sort()).toEqual(lists.map((l) => l.storage_path).sort());
  });
});

describe("R104 at the cap", () => {
  it("imports a list of 5,000 snags and reads them within the statement timeout", async () => {
    const team = await registerTeam();
    const rows = Array.from({ length: 5000 }, (_, i) => [
      `R-${i + 1}`,
      `Réserve ${i + 1}`,
      i % 2 ? "CVC" : null,
      "31/01/2027",
    ]);
    const bytes = await workbook(rows);
    const started = Date.now();
    const done = await importSnagList(team.owner.db, team.projectId, "big.xlsx", bytes, mapping);
    expect(done).toMatchObject({ ok: true, read: 5000 });
    const read = await readSnags(team.owner.db, team.projectId);
    expect(read).toHaveLength(5000);
    // Each call runs under authenticated's 8 s statement timeout (measured locally: the import
    // about 3 s with the reading of the sheet, the five pages of the read about 1.4 s).
    expect(Date.now() - started).toBeLessThan(60_000);
  }, 120_000);
});
