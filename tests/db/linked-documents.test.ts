import { createHash, randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { readEntryLinks } from "@/lib/links/links.server";
import { NOTE_PDF } from "../fixtures/calc-notes";
import { addExternal, ok } from "./access-setup";
import { depositFile, fixtureBytes, readAndSettle } from "./deposit-setup";
import { type Db, newUser, ownerSql, serviceClient } from "./helpers";
import { event, must, registerTeam, TODAY } from "./register-setup";

// R12a: on a fabricated project, a calculation note produced by a design office sizes a schematic
// and two drawings. Its new index flags all three without changing them; a remark on the note
// lists the three as possible impacts, the kept ones travel in the rework package, and the office
// reads only those in its own scope. Links and flags exist only through a person's act.

const PERMISSION_DENIED = "42501";
const WRONG_STEP = "AR005";
const LINK_RULE = "AR061";

type Account = Awaited<ReturnType<typeof newUser>>;
let t: Awaited<ReturnType<typeof registerTeam>> & {
  do1: Account;
  do2: Account;
  limitedB: Account;
  B: string;
  note: string;
  schematic: string;
  drawing1: string;
  drawing2: string;
  other: string;
  links: string[];
};

const entry = async (
  db: Db,
  projectId: string,
  code: string,
  kind: "drawing" | "calculation_note",
  wp: string,
) =>
  (
    await must(
      db
        .from("register_entry")
        .insert({ project_id: projectId, code, title: `Doc ${code}`, kind, work_package_id: wp })
        .select("id")
        .single(),
    )
  ).id;

/** The office deposits the file of a new index, its bytes stored as the server stores them. */
async function deposit(db: Db, entryId: string, index: string) {
  const bytes = new TextEncoder().encode(randomUUID());
  const sha = createHash("sha256").update(bytes).digest("hex");
  const upload = await serviceClient()
    .storage.from("documents")
    .upload(`${t.projectId}/${sha}`, bytes, { contentType: "application/pdf" });
  if (upload.error) throw upload.error;
  return db.rpc("deposit_index_file", {
    p_entry_id: entryId,
    p_index: index,
    p_file_name: `note-${index}.pdf`,
    p_sha256: sha,
    p_byte_size: bytes.length,
  });
}

const ids = async (db: Db, table: string, column = "id"): Promise<string[]> => {
  // biome-ignore lint/suspicious/noExplicitAny: the new tables, by name.
  const { data, error } = await (db as any).from(table).select(column);
  if (error) throw new Error(`${table}: ${error.message}`);
  return (data as Record<string, string>[]).map((r) => String(r[column])).sort();
};

/** What a linked entry is made of: its row, its acts and its derived state. */
const snapshot = (entryIds: string[]) =>
  ownerSql(`select json_agg(x order by x.id) from (
    select e.*, (select json_agg(v order by v.seq) from public.register_index_event v
                 where v.entry_id = e.id) as events,
      (select row_to_json(s) from public.register_entry_state s where s.entry_id = e.id) as state
    from public.register_entry e where e.id in ('${entryIds.join("','")}')) x`);

beforeAll(async () => {
  const team = await registerTeam();
  const [do1, do2, limitedB] = await Promise.all([newUser(), newUser(), newUser()]);
  const wp = (code: string) =>
    must(
      team.owner.db.rpc("create_work_package", {
        p_project_id: team.projectId,
        p_code: code,
        p_name: `Lot ${code}`,
        p_trade: "hvac",
      }),
    );
  const A = await wp("A");
  const B = await wp("B");
  const party = (name: string) =>
    must(team.owner.db.rpc("create_party", { p_project_id: team.projectId, p_name: name }));
  const X = await party("BE Exemple X");
  const Y = await party("BE Exemple Y");
  const db = team.owner.db;
  const note = await entry(db, team.projectId, "NDC-VENT-01", "calculation_note", A);
  const schematic = await entry(db, team.projectId, "SCH-VENT-01", "drawing", A);
  const drawing1 = await entry(db, team.projectId, "PLN-VENT-R0", "drawing", A);
  // Produced by us: outside the office's scope although in its work package.
  const drawing2 = await entry(db, team.projectId, "PLN-VENT-R1", "drawing", A);
  const other = await entry(db, team.projectId, "PLN-B-01", "drawing", B);
  for (const e of [note, schematic, drawing1])
    await must(db.rpc("assign_register_entry", { p_entry_id: e, p_party_id: X }));
  await addExternal(db, X, do1.email, [A]);
  await addExternal(db, Y, do2.email, [B]);
  const internal = (
    await must(
      db
        .from("party")
        .select("id")
        .eq("project_id", team.projectId)
        .eq("kind", "internal")
        .single(),
    )
  ).id;
  await must(
    db.rpc("add_party_member", {
      p_party_id: internal,
      p_email: limitedB.email,
      p_work_package_ids: [B],
    }),
  );
  t = { ...team, do1, do2, limitedB, B, note, schematic, drawing1, drawing2, other, links: [] };
}, 300_000);

describe("links", () => {
  it("come from a person: the template proposes, the database refuses any other writer", async () => {
    // The template of a calculation note proposes its drawings of the same work package; reading
    // the proposals writes nothing.
    const read = await readEntryLinks(t.owner.db, t.projectId, t.note);
    expect(read.proposals.map((p) => [p.toId, p.kind]).sort()).toEqual(
      [t.schematic, t.drawing1, t.drawing2].map((id) => [id, "sizes"]).sort(),
    );
    expect(await ids(t.owner.db, "entry_link")).toEqual([]);

    // No direct write, by anyone, nor a link by the office, nor outside a limited scope.
    for (const table of ["entry_link", "entry_flag", "remark_impact", "rework_package_impact"]) {
      // biome-ignore lint/suspicious/noExplicitAny: the new tables, by name.
      const direct = await (t.owner.db as any).from(table).insert({ project_id: t.projectId });
      expect(direct.error?.code).toBe(PERMISSION_DENIED);
    }
    const link = (db: Db, to: string, origin: "manual" | "template" = "template") =>
      db.rpc("create_entry_link", {
        p_from_entry_id: t.note,
        p_to_entry_id: to,
        p_kind: "sizes",
        p_origin: origin,
      });
    expect((await link(t.do1.db, t.schematic)).error?.code).toBe(PERMISSION_DENIED);
    expect((await link(t.limitedB.db, t.schematic)).error?.code).toBe(PERMISSION_DENIED);
    expect((await link(t.outsider.db, t.schematic)).error?.code).toBe(PERMISSION_DENIED);

    // The origin `template` is checked against the template: not another work package, not a
    // source without a template, not a kind the template does not propose.
    for (const [from, to, kind] of [
      [t.note, t.other, "sizes"],
      [t.schematic, t.drawing1, "sizes"],
      [t.note, t.schematic, "represents"],
    ] as const) {
      const refused = await t.checker.db.rpc("create_entry_link", {
        p_from_entry_id: from,
        p_to_entry_id: to,
        p_kind: kind,
        p_origin: "template",
      });
      expect(refused.error?.code).toBe(LINK_RULE);
    }

    // A person confirms the three proposals; each row carries its author and date.
    for (const to of [t.schematic, t.drawing1, t.drawing2])
      t.links.push(await must(link(t.checker.db, to)));
    expect((await link(t.owner.db, t.schematic)).error?.code).toBe(LINK_RULE);
    const rows = await must(t.owner.db.from("entry_link").select("author_id, origin, created_at"));
    expect(rows.map((r) => [r.author_id, r.origin])).toEqual(
      Array(3).fill([t.checker.userId, "template"]),
    );
    expect(rows.every((r) => r.created_at)).toBe(true);
    expect((await readEntryLinks(t.owner.db, t.projectId, t.note)).proposals).toEqual([]);

    // A mistaken link is withdrawn by a new row, never deleted nor changed.
    const mistaken = await must(
      t.owner.db.rpc("create_entry_link", {
        p_from_entry_id: t.note,
        p_to_entry_id: t.other,
        p_kind: "refers_to",
      }),
    );
    await must(t.owner.db.rpc("withdraw_entry_link", { p_link_id: mistaken, p_reason: "Erreur" }));
    expect(
      (await t.owner.db.rpc("withdraw_entry_link", { p_link_id: mistaken, p_reason: "x" })).error
        ?.code,
    ).toBe(LINK_RULE);
    expect(() =>
      ownerSql(`update public.entry_link set kind = 'represents' where id = '${mistaken}'`),
    ).toThrow();
    expect(() => ownerSql(`delete from public.entry_link where id = '${mistaken}'`)).toThrow();
    expect((await readEntryLinks(t.owner.db, t.projectId, t.note)).links).toHaveLength(3);

    // Readers: our full accounts; a limited account only where both ends are in its scope; never
    // an external account.
    expect(await ids(t.owner.db, "entry_link")).toHaveLength(4);
    expect(await ids(t.limitedB.db, "entry_link")).toEqual([]);
    expect(await ids(t.do1.db, "entry_link")).toEqual([]);
  });
});

describe("a new index of the note", () => {
  it("flags every linked entry through the depositing person's act, and changes none", async () => {
    const linked = [t.schematic, t.drawing1, t.drawing2];
    const before = snapshot(linked);
    const deposited = await must(
      depositFile(t.do1.db, t.projectId, t.note, "A", NOTE_PDF.file, fixtureBytes(NOTE_PDF.file)),
    );
    const flags = await must(
      t.owner.db
        .from("entry_flag")
        .select(
          "entry_id, source_entry_id, source_index_label, author_id, source_event_id, link_id",
        ),
    );
    // Not the entry linked by the withdrawn link.
    expect(flags.map((f) => f.entry_id).sort()).toEqual([...linked].sort());
    expect(flags.every((f) => f.source_index_label === "A" && f.author_id === t.do1.userId)).toBe(
      true,
    );
    const file = await must(
      t.owner.db.from("index_file").select("event_id").eq("id", deposited).single(),
    );
    expect(new Set(flags.map((f) => f.source_event_id))).toEqual(new Set([file.event_id]));
    expect(snapshot(linked)).toBe(before);

    // The office reads none of them; a limited account none outside its scope.
    expect(await ids(t.do1.db, "entry_flag")).toEqual([]);
    expect(await ids(t.limitedB.db, "entry_flag")).toEqual([]);
    // The same index deposited on the project manager's GED raises no second flag; the note is
    // read and its inventory settled before it is verified.
    expect((await event(t.checker.db, t.note, "verified")).error?.code).toBe("AR070");
    await readAndSettle(t.owner.db, t.checker.db, deposited);
    for (const [db, kind, extra] of [
      [t.checker.db, "verified", {}],
      [t.approver.db, "approved", {}],
      [t.owner.db, "deposited", { on: TODAY }],
    ] as const)
      await must(event(db, t.note, kind, extra));
    expect(await ids(t.owner.db, "entry_flag")).toHaveLength(3);
    expect(snapshot(linked)).toBe(before);
  });

  it("leaves each flag open until a person clears it", async () => {
    const flag = (
      await must(t.owner.db.from("entry_flag").select("id").eq("entry_id", t.schematic).single())
    ).id;
    const clear = (db: Db) => db.rpc("clear_entry_flag", { p_flag_id: flag, p_outcome: "checked" });
    expect((await clear(t.do1.db)).error?.code).toBe(PERMISSION_DENIED);
    await must(clear(t.checker.db));
    expect((await clear(t.owner.db)).error?.code).toBe(LINK_RULE);
    // The flag stays readable, with its clearance beside it.
    expect(await ids(t.owner.db, "entry_flag")).toHaveLength(3);
    expect(await ids(t.owner.db, "entry_flag_clearance", "flag_id")).toEqual([flag]);
    expect((await readEntryLinks(t.owner.db, t.projectId, t.schematic)).flags).toEqual([]);
  });
});

describe("a remark on the note", () => {
  let comment: string;
  let packageId: string;

  it("lists the linked entries as possible impacts, kept or dropped by a person", async () => {
    const returnId = await must(
      t.owner.db.rpc("import_review_return", {
        p_project_id: t.projectId,
        p_file_name: "NDC-VENT-01-A.xlsx",
        p_sha256: randomUUID().replaceAll("-", "").padEnd(64, "0"),
        p_storage_path: `${t.projectId}/${randomUUID()}`,
        p_source_entry_count: 3,
        p_skipped_entries: [],
        p_comments: [
          "Revoir le débit d'air neuf du niveau 2.",
          "Déjà traité en réunion.",
          "Reprendre le cartouche.",
        ].map((text, i) => ({
          ordinal: i + 1,
          anchor: { kind: "cell", sheet: "Visa", cell: `C${i + 3}` },
          original_text: text,
        })),
        p_document_code: "NDC-VENT-01",
        p_revision: "A",
        p_review_code: "VAO",
        p_returned_on: TODAY,
        p_type: "review_sheet",
      }),
    );
    const [first, answered, elsewhere] = (
      await must(
        t.owner.db.from("comment").select("id").eq("document_id", returnId).order("ordinal"),
      )
    ).map((c) => c.id) as [string, string, string];
    comment = first;
    // A remark moved to another work package never travels with this entry's package.
    await ok(
      t.owner.db.rpc("set_work_package", {
        p_table: "comment",
        p_row_id: elsewhere,
        p_work_package_id: t.B,
      }),
    );
    await must(
      t.owner.db.rpc("sort_remarks", { p_comment_ids: [comment, elsewhere], p_action: "rework" }),
    );
    await must(
      t.owner.db.rpc("sort_remarks", { p_comment_ids: [answered], p_action: "reply_only" }),
    );
    const onRemark = (id: string) =>
      t.checker.db.rpc("decide_remark_impact", {
        p_comment_id: id,
        p_link_id: t.links[0] ?? "",
        p_kept: true,
      });
    // Only a remark that can travel: sorted to rework, in the remarked entry's work package.
    expect((await onRemark(answered)).error?.code).toBe(WRONG_STEP);
    expect((await onRemark(elsewhere)).error?.code).toBe(LINK_RULE);

    const decide = (db: Db, link: string, kept: boolean) =>
      db.rpc("decide_remark_impact", { p_comment_id: comment, p_link_id: link, p_kept: kept });
    const [toSchematic, toDrawing1, toDrawing2] = t.links as [string, string, string];
    expect((await decide(t.do1.db, toSchematic, true)).error?.code).toBe(PERMISSION_DENIED);
    await must(decide(t.checker.db, toSchematic, true));
    await must(decide(t.checker.db, toDrawing1, false));
    await must(decide(t.checker.db, toDrawing1, true)); // latest row wins
    await must(decide(t.checker.db, toDrawing2, true));
    expect(await ids(t.owner.db, "remark_impact")).toHaveLength(4);
    expect(await ids(t.do1.db, "remark_impact")).toEqual([]);
  });

  it("sends the kept ones with the package; the office reads those in its scope only", async () => {
    packageId = await must(t.owner.db.rpc("send_rework_package", { p_entry_id: t.note }));
    const impacts = await must(
      t.owner.db.from("rework_package_impact").select("package_id, comment_id, impacted_entry_id"),
    );
    expect(impacts.map((i) => i.impacted_entry_id).sort()).toEqual(
      [t.schematic, t.drawing1, t.drawing2].sort(),
    );
    expect(impacts.every((i) => i.package_id === packageId && i.comment_id === comment)).toBe(true);
    // The office: the schematic and drawing it produces, never the drawing we produce, nor any
    // link or decision; another office nothing.
    expect(await ids(t.do1.db, "rework_package_impact", "impacted_entry_id")).toEqual(
      [t.schematic, t.drawing1].sort(),
    );
    expect(await ids(t.do1.db, "register_entry")).not.toContain(t.drawing2);
    expect(await ids(t.do2.db, "rework_package_impact")).toEqual([]);
    // Frozen with the package.
    const late = await t.checker.db.rpc("decide_remark_impact", {
      p_comment_id: comment,
      p_link_id: t.links[0] ?? "",
      p_kept: false,
    });
    expect(late.error?.code).toBe(WRONG_STEP);
  });

  it("flags the three again when the office deposits index B", async () => {
    const linked = [t.schematic, t.drawing1, t.drawing2];
    const before = snapshot(linked);
    await must(deposit(t.do1.db, t.note, "B"));
    const flags = await must(
      t.owner.db.from("entry_flag").select("entry_id").eq("source_index_label", "B"),
    );
    expect(flags.map((f) => f.entry_id).sort()).toEqual([...linked].sort());
    expect(snapshot(linked)).toBe(before);
    // Open until a person clears each: the flags of index B and the two of index A left.
    expect(
      (await readEntryLinks(t.owner.db, t.projectId, t.drawing2)).flags.map((f) => f.index),
    ).toEqual(["A", "B"]);
  });
});
