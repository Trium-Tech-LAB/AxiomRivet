import ExcelJS from "exceljs";
import { beforeAll, describe, expect, it } from "vitest";
import { rank } from "@/lib/register/rank";
import { importRegisterList, readRegister } from "@/lib/register/register.server";
import { addExternal, piece } from "./access-setup";
import { type Db, newUser, serviceClient } from "./helpers";
import { must, newEntry } from "./register-setup";

// R39 (step 41 of docs/PLAN-v3.md, second half; decision D7): ranking criteria 2 (what waits on a
// document) and 3 (latest date to send). Fabricated codes only.

type User = Awaited<ReturnType<typeof newUser>>;

const code = (r: { error: { code?: string } | null }) => r.error?.code;

let owner: User;
let limited: User;
let office: User;
/** A second lead: reads every work package and writes prerequisites like the owner. */
let lead: User;
let projectId: string;
let wp: { cvc: string; elec: string };
let e: Record<"A" | "B" | "C" | "D", string>;

async function waitingOf(db: Db, entryId: string) {
  const rows = await must(db.rpc("register_waiting", { p_project_id: projectId }));
  return rows.find((r) => r.entry_id === entryId);
}

beforeAll(async () => {
  [owner, limited, office, lead] = await Promise.all([newUser(), newUser(), newUser(), newUser()]);
  projectId = (
    await must(owner.db.from("project").insert({ name: "Ranking R39" }).select("id").single())
  ).id;
  const create = (c: string, trade: "hvac" | "electrical_power") =>
    must(
      owner.db.rpc("create_work_package", {
        p_project_id: projectId,
        p_code: c,
        p_name: c,
        p_trade: trade,
      }),
    );
  wp = { cvc: await create("07", "hvac"), elec: await create("12", "electrical_power") };
  e = {
    A: await newEntry(owner.db, projectId, "07-PLN-A", { work_package_id: wp.cvc }),
    B: await newEntry(owner.db, projectId, "12-PLN-B", { work_package_id: wp.elec }),
    C: await newEntry(owner.db, projectId, "07-PLN-C", { work_package_id: wp.cvc }),
    D: await newEntry(owner.db, projectId, "12-PLN-D", { work_package_id: wp.elec }),
  };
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
      p_email: limited.email,
      p_work_package_ids: [wp.cvc],
    }),
  );
  await must(
    owner.db.rpc("grant_role", {
      p_project_id: projectId,
      p_email: limited.email,
      p_role: "producer",
    }),
  );
  await must(
    owner.db.rpc("grant_role", {
      p_project_id: projectId,
      p_email: lead.email,
      p_role: "administrator",
    }),
  );
  const party = await must(
    owner.db.rpc("create_party", { p_project_id: projectId, p_name: "BE Exemple" }),
  );
  await addExternal(owner.db, party, office.email, [wp.cvc]);
});

describe("R39 ranking criteria 2 and 3", () => {
  it("sets the project's delays by a full account only, and computes the latest date to send", async () => {
    for (const [duration, days] of [
      ["client_review", 14],
      ["resubmission_margin", 7],
    ] as const)
      await must(
        owner.db.rpc("set_project_duration", {
          p_project_id: projectId,
          p_duration: duration,
          p_days: days,
        }),
      );
    for (const db of [limited.db, office.db])
      expect(
        code(
          await db.rpc("set_project_duration", {
            p_project_id: projectId,
            p_duration: "client_review",
            p_days: 1,
          }),
        ),
      ).toBe("42501");
    await must(
      owner.db.rpc("set_needed_by", {
        p_entry_id: e.A,
        p_needed_on: "2027-03-22",
        p_need: "site",
        p_note: "Coffrage des tremies",
      }),
    );
    // A date needs what needs it.
    expect(
      code(await owner.db.rpc("set_needed_by", { p_entry_id: e.C, p_needed_on: "2027-01-01" })),
    ).toBeDefined();
    // Setting a date is a lead's, and a lead reads every work package: the limited account, a
    // contributor, sets none, on an entry it reads or on one it does not.
    for (const entry of [e.C, e.B])
      expect(
        code(
          await limited.db.rpc("set_needed_by", {
            p_entry_id: entry,
            p_needed_on: "2027-06-30",
            p_need: "schedule",
          }),
        ),
      ).toBe("42501");
    await must(
      owner.db.rpc("set_needed_by", {
        p_entry_id: e.C,
        p_needed_on: "2027-06-30",
        p_need: "schedule",
      }),
    );
    const rows = await readRegister(owner.db, projectId);
    expect(rows.find((r) => r.entryId === e.A)?.latestSubmit).toEqual({
      on: "2027-03-01",
      neededOn: "2027-03-22",
      reviewDays: 14,
      marginDays: 7,
      reviewLevel: "entered",
      marginLevel: "entered",
      missing: [],
      indicative: false,
    });
  });

  it("records prerequisites, refuses a cycle, itself and a duplicate", async () => {
    for (const waiting of [e.B, e.C, e.D])
      await must(
        owner.db.rpc("add_prerequisite", {
          p_prerequisite_entry_id: e.A,
          p_waiting_entry_id: waiting,
        }),
      );
    const refusal = async (prerequisite: string, waiting: string) => {
      const r = await owner.db.rpc("add_prerequisite", {
        p_prerequisite_entry_id: prerequisite,
        p_waiting_entry_id: waiting,
      });
      return [r.error?.code, r.error?.message];
    };
    expect(await refusal(e.C, e.A)).toEqual(["AR110", "prerequisite refused: cycle"]);
    expect(await refusal(e.A, e.A)).toEqual(["AR110", "prerequisite refused: self"]);
    expect(await refusal(e.A, e.B)).toEqual(["AR110", "prerequisite refused: duplicate"]);
    // A chain through two rows: C waits on D, so D waiting on C closes a loop.
    await must(
      owner.db.rpc("add_prerequisite", { p_prerequisite_entry_id: e.D, p_waiting_entry_id: e.C }),
    );
    expect(await refusal(e.C, e.D)).toEqual(["AR110", "prerequisite refused: cycle"]);
    // The service role records nothing: a prerequisite is a person's act.
    expect(
      code(
        await serviceClient().from("register_prerequisite").insert({
          project_id: projectId,
          prerequisite_entry_id: e.B,
          waiting_entry_id: e.C,
          origin: "entered",
          decided_by: owner.userId,
        }),
      ),
    ).toBeDefined();
  });

  it("counts what waits for every internal reader, with what a limited reader does not read", async () => {
    expect(await waitingOf(owner.db, e.A)).toMatchObject({
      recorded: 3,
      open_entries: 3,
      open_items: 0,
      hidden: 0,
    });
    // The limited account reads 07 only: B and D (package 12) wait on A without being shown.
    expect(await waitingOf(limited.db, e.A)).toMatchObject({
      recorded: 3,
      open_entries: 3,
      hidden: 2,
    });
    // It reads the row whose both ends it reads, and no other.
    const rows = await must(
      limited.db
        .from("register_prerequisite")
        .select("waiting_entry_id")
        .eq("project_id", projectId),
    );
    expect(rows.map((r) => r.waiting_entry_id)).toEqual([e.C]);
    // An external design office gets no count and no row.
    expect(await must(office.db.rpc("register_waiting", { p_project_id: projectId }))).toEqual([]);
    expect(
      await must(office.db.from("register_prerequisite").select("id").eq("project_id", projectId)),
    ).toEqual([]);
  });

  it("answers a hidden end like an unknown one", async () => {
    const hidden = await limited.db.rpc("add_prerequisite", {
      p_prerequisite_entry_id: e.C,
      p_waiting_entry_id: e.D,
    });
    const unknown = await limited.db.rpc("add_prerequisite", {
      p_prerequisite_entry_id: e.C,
      p_waiting_entry_id: crypto.randomUUID(),
    });
    expect([hidden.error?.code, hidden.error?.message]).toEqual([
      unknown.error?.code,
      unknown.error?.message,
    ]);
    expect(hidden.error?.code).toBe("42501");
    // An unknown interface item: the same answer.
    const cycle = await limited.db.rpc("add_prerequisite", {
      p_prerequisite_entry_id: e.C,
      p_waiting_item_id: crypto.randomUUID(),
    });
    expect(cycle.error?.code).toBe("42501");
  });

  it("a validated waiting document no longer counts as open; a withdrawn row no longer counts", async () => {
    await must(
      owner.db
        .from("register_status_record")
        .insert({
          project_id: projectId,
          entry_id: e.B,
          status: "validated",
          reason: "Validated in the coordination meeting.",
        })
        .select("id"),
    );
    expect(await waitingOf(owner.db, e.A)).toMatchObject({ recorded: 3, open_entries: 2 });
    const row = await must(
      owner.db
        .from("register_prerequisite")
        .select("id")
        .eq("prerequisite_entry_id", e.A)
        .eq("waiting_entry_id", e.D)
        .single(),
    );
    // The limited account cannot withdraw a row it does not read.
    expect(
      code(
        await limited.db.rpc("withdraw_prerequisite", {
          p_prerequisite_id: row.id,
          p_reason: "x",
        }),
      ),
    ).toBe("42501");
    await must(
      owner.db.rpc("withdraw_prerequisite", {
        p_prerequisite_id: row.id,
        p_reason: "Recorded by mistake.",
      }),
    );
    const again = await owner.db.rpc("withdraw_prerequisite", {
      p_prerequisite_id: row.id,
      p_reason: "Again.",
    });
    expect([again.error?.code, again.error?.message]).toEqual([
      "AR110",
      "prerequisite refused: already_withdrawn",
    ]);
    expect(await waitingOf(owner.db, e.A)).toMatchObject({ recorded: 2, open_entries: 1 });
    // A may wait on D: nothing that waits on A comes before D.
    await must(
      owner.db.rpc("add_prerequisite", { p_prerequisite_entry_id: e.D, p_waiting_entry_id: e.A }),
    );
  });

  it("ranks what blocks others first, then the latest date to send, for every internal reader", async () => {
    const ranked = rank(await readRegister(owner.db, projectId));
    expect(ranked.map((r) => [r.code, r.placedBy.criterion])).toEqual([
      ["12-PLN-D", 2],
      ["07-PLN-A", 2],
      ["07-PLN-C", 3],
    ]);
    // D blocks A and C, A blocks C: D has two open waiters, A one.
    expect(ranked[0]?.placedBy).toEqual({ criterion: 2, value: 2 });
    const mine = rank(await readRegister(limited.db, projectId));
    expect(mine.map((r) => [r.code, r.placedBy.criterion, r.placedBy.value])).toEqual([
      ["07-PLN-A", 2, 1],
      ["07-PLN-C", 3, "2027-06-09"],
    ]);
  });

  it("refuses two prerequisites that would make a cycle together, even at the same time", async () => {
    const [x, y] = [
      await newEntry(owner.db, projectId, "07-RACE-X", { work_package_id: wp.cvc }),
      await newEntry(owner.db, projectId, "07-RACE-Y", { work_package_id: wp.cvc }),
    ];
    const results = await Promise.all([
      owner.db.rpc("add_prerequisite", { p_prerequisite_entry_id: x, p_waiting_entry_id: y }),
      lead.db.rpc("add_prerequisite", { p_prerequisite_entry_id: y, p_waiting_entry_id: x }),
    ]);
    expect(results.filter((r) => r.error === null)).toHaveLength(1);
    expect(results.filter((r) => r.error?.code === "AR110")).toHaveLength(1);
  });

  it("an interface item waits on a document while it is validated and not done", async () => {
    const text = "Les gaines du lot 07 traversent les locaux techniques du lot 12.";
    const document = await piece(owner.db, projectId, "cctp", [wp.elec], text);
    const fragment = await must(
      owner.db.from("fragment").select("id").eq("document_id", document).single(),
    );
    const item = async () => {
      const version = await must(
        owner.db.rpc("create_interface_item", {
          p_project_id: projectId,
          p_subject: "Traversees des locaux techniques",
          p_side_a: wp.cvc,
          p_side_b: wp.elec,
          p_citations: [{ fragment_id: fragment.id, passage: text, assigns: "" }],
        }),
      );
      return must(
        owner.db.from("interface_item_version").select("id, item_id").eq("id", version).single(),
      );
    };
    const open = await item();
    await must(
      owner.db.rpc("add_prerequisite", {
        p_prerequisite_entry_id: e.C,
        p_waiting_item_id: open.item_id,
      }),
    );
    expect(await waitingOf(owner.db, e.C)).toMatchObject({ open_items: 1, recorded: 1 });
    await must(owner.db.rpc("set_interface_status", { p_item_id: open.item_id, p_status: "done" }));
    expect(await waitingOf(owner.db, e.C)).toMatchObject({ open_items: 0, recorded: 1 });
    // A rejected item waits on nothing.
    const rejected = await item();
    await must(
      owner.db.rpc("decide_interface_item", {
        p_revises_id: rejected.id,
        p_review: "rejected",
        p_subject: "Traversees des locaux techniques",
        p_side_a: wp.cvc,
        p_side_b: wp.elec,
        p_citations: [],
      }),
    );
    const refused = await owner.db.rpc("add_prerequisite", {
      p_prerequisite_entry_id: e.C,
      p_waiting_item_id: rejected.item_id,
    });
    expect(refused.error?.message).toBe("prerequisite refused: item_not_validated");
  });

  it("imports needed-by dates and prerequisites with the list, every reference counted", async () => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("Liste");
    sheet.addRow(["Code", "Titre", "Lot", "Besoin", "Prealables"]);
    for (const row of [
      ["07-IMP-E", "Plan E", "07", "15/09/2027", "07-PLN-A; 07-NONE; 07-IMP-E"],
      ["07-IMP-F", "Plan F", "07", "", "07-IMP-E, 07-IMP-G"],
      ["07-IMP-G", "Plan G", "07", "", "07-IMP-F"],
      ["07-IMP-H", "Plan H", "07", "pas une date", ""],
    ])
      sheet.addRow(row);
    const bytes = new Uint8Array(await workbook.xlsx.writeBuffer());
    const mapping = {
      sheet: "Liste",
      code: "A",
      title: "B",
      workPackage: "C",
      kind: "drawing" as const,
      neededOn: "D",
      need: "site" as const,
      prerequisites: "E",
    };
    // A limited account imports nothing at all: the import is a lead's, and a lead reads every
    // work package.
    const outside = new ExcelJS.Workbook();
    outside.addWorksheet("Liste").addRows([
      ["Code", "Titre", "Lot", "Besoin", "Prealables"],
      ["07-OUT-1", "Plan", "07", "01/01/2028", ""],
      ["12-OUT-2", "Plan", "12", "", ""],
    ]);
    expect(
      await importRegisterList(
        limited.db,
        projectId,
        new Uint8Array(await outside.xlsx.writeBuffer()),
        mapping,
      ),
    ).toEqual({ ok: false, error: "forbidden" });
    expect(await must(owner.db.from("register_entry").select("id").eq("code", "07-OUT-1"))).toEqual(
      [],
    );

    const imported = await importRegisterList(owner.db, projectId, bytes, mapping);
    expect(imported).toMatchObject({
      ok: true,
      sourceRows: 4,
      created: 3,
      skipped: [{ row: 5, reason: "invalidNeededDate" }],
      prerequisites: {
        references: 6,
        linked: 3,
        skipped: [
          { row: 2, code: "07-NONE", reason: "unknown" },
          { row: 2, code: "07-IMP-E", reason: "self" },
          // F waits on G (row 3), so G waiting on F (row 4) is the edge refused.
          { row: 4, code: "07-IMP-F", reason: "cycle" },
        ],
      },
    });
    const rows = await readRegister(owner.db, projectId);
    const imp = rows.find((r) => r.code === "07-IMP-E");
    expect(imp).toMatchObject({ neededOn: "2027-09-15", neededNeed: "site" });
    const sources = await must(
      owner.db
        .from("register_prerequisite")
        .select("origin")
        .eq("waiting_entry_id", imp?.entryId as string),
    );
    expect(sources).toEqual([{ origin: "imported" }]);
  });

  it("imports prerequisites without a needed-by column", async () => {
    const workbook = new ExcelJS.Workbook();
    workbook.addWorksheet("Liste").addRows([
      ["Code", "Titre", "Lot", "Besoin", "Prealables"],
      // A code already there is counted as such.
      ["12-PLN-B", "Plan", "07", "", ""],
      ["07-IMP-K", "Plan K", "07", "", "07-PLN-A\n07-PLN-C"],
    ]);
    const imported = await importRegisterList(
      owner.db,
      projectId,
      new Uint8Array(await workbook.xlsx.writeBuffer()),
      {
        sheet: "Liste",
        code: "A",
        title: "B",
        workPackage: "C",
        kind: "drawing",
        prerequisites: "E",
      },
    );
    expect(imported).toEqual({
      ok: true,
      sourceRows: 2,
      created: 1,
      skipped: [{ row: 2, reason: "duplicate" }],
      prerequisites: { references: 2, linked: 2, skipped: [] },
    });
  });
});
