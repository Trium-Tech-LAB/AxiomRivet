import { createHash, randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { addExternal } from "./access-setup";
import { type Db, newUser, noteStored, ownerSql, serviceClient } from "./helpers";
import { must, newEntry, registerTeam, TODAY } from "./register-setup";

// R13: an order to a design office covers its entries with due dates entered by a person, ships a
// frozen input package, is acknowledged by the office, and alerts both sides when a packaged piece
// gets a new revision. Declared hours exist on a deposit only under the order's accepted clause.

const PERMISSION_DENIED = "42501";
const INVALID = "22023";
const PARTY_RULE = "AR030";
const SHARE_RULE = "AR031";
const ORDER_RULE = "AR050";

const ORDER_TABLES = [
  "party_order",
  "party_order_entry",
  "party_order_piece",
  "party_order_ack",
  "party_order_clause",
  "piece_revision",
] as const;

const inDays = (days: number) => {
  const d = new Date(`${TODAY}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

type Account = Awaited<ReturnType<typeof newUser>>;
let t: Awaited<ReturnType<typeof registerTeam>> & {
  do1: Account;
  do2: Account;
  X: string;
  Y: string;
  internal: string;
  entries: Record<"a" | "a3" | "a4" | "a5" | "b", string>;
  docs: Record<"cctpA" | "cctpA2" | "drawingA" | "ccapA" | "cctpB", string>;
};

/** A piece of the contract whose stored bytes are the ones its digest names. */
async function storedPiece(
  owner: Db,
  projectId: string,
  kind: "cctp" | "ccap" | "drawing",
  packages: string[],
) {
  const bytes = new TextEncoder().encode(`fabricated ${kind} ${randomUUID()}`);
  const sha = createHash("sha256").update(bytes).digest("hex");
  const path = `${projectId}/${sha}`;
  const upload = await serviceClient()
    .storage.from("documents")
    .upload(path, bytes, { contentType: "application/pdf" });
  if (upload.error) throw upload.error;
  return must(
    owner.rpc("import_specification", {
      p_project_id: projectId,
      p_file_name: `${kind}-${sha.slice(0, 6)}.pdf`,
      p_sha256: sha,
      p_storage_path: path,
      p_piece_kind: kind,
      p_work_package_ids: packages,
      p_fragments:
        kind === "drawing"
          ? []
          : [{ ordinal: 0, section_path: ["1 Objet"], article: "1", page: 1, text: "Objet." }],
    }),
  );
}

const send = (
  db: Db,
  party: string,
  entries: { id: string; due: string }[],
  documents: string[],
  extra: { formats?: ("pdf_text_layer" | "xlsx" | "docx" | "dwg")[]; clause?: boolean } = {},
) =>
  db.rpc("send_order", {
    p_party_id: party,
    p_entries: entries.map((e) => ({ entry_id: e.id, due_on: e.due })),
    p_instructions: "Note de calcul des débits, hypothèses citées.",
    p_formats: extra.formats ?? ["pdf_text_layer"],
    p_document_ids: documents,
    p_hours_clause: extra.clause ?? false,
  });

async function ids(db: Db, table: string): Promise<string[]> {
  // biome-ignore lint/suspicious/noExplicitAny: the new tables, by name.
  const { data, error } = await (db as any).from(table).select("id");
  if (error) throw new Error(`${table}: ${error.message}`);
  return (data as { id: string }[]).map((r) => r.id).sort();
}

/** A deposit by the office, its bytes stored as the server stores them. */
async function deposit(db: Db, entryId: string, hours?: number) {
  const bytes = new TextEncoder().encode(randomUUID());
  const sha = createHash("sha256").update(bytes).digest("hex");
  await serviceClient()
    .storage.from("documents")
    .upload(`${t.projectId}/${sha}`, bytes, { contentType: "application/pdf" });
  await noteStored(db, t.projectId, sha);
  return db.rpc("deposit_index_file", {
    p_entry_id: entryId,
    p_index: "A",
    p_file_name: "note-A.pdf",
    p_sha256: sha,
    p_byte_size: bytes.length,
    p_declared_hours: hours,
  });
}

beforeAll(async () => {
  const team = await registerTeam();
  const [do1, do2] = await Promise.all([newUser(), newUser()]);
  const { owner, projectId } = team;
  const wp = (code: string) =>
    must(
      owner.db.rpc("create_work_package", {
        p_project_id: projectId,
        p_code: code,
        p_name: `Lot ${code}`,
        p_trade: "hvac",
      }),
    );
  const A = await wp("A");
  const B = await wp("B");
  const docs = {
    cctpA: await storedPiece(owner.db, projectId, "cctp", [A]),
    cctpA2: await storedPiece(owner.db, projectId, "cctp", [A]),
    drawingA: await storedPiece(owner.db, projectId, "drawing", [A]),
    ccapA: await storedPiece(owner.db, projectId, "ccap", [A]),
    cctpB: await storedPiece(owner.db, projectId, "cctp", [B]),
  };
  const party = (name: string) =>
    must(owner.db.rpc("create_party", { p_project_id: projectId, p_name: name }));
  const X = await party("BE Exemple A");
  const Y = await party("BE Exemple B");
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
  const entries = {
    a: await newEntry(owner.db, projectId, "NDC-OR-A", { work_package_id: A }),
    a3: await newEntry(owner.db, projectId, "NDC-OR-A3", { work_package_id: A }),
    a4: await newEntry(owner.db, projectId, "NDC-OR-A4", { work_package_id: A }),
    a5: await newEntry(owner.db, projectId, "NDC-OR-A5", { work_package_id: A }),
    b: await newEntry(owner.db, projectId, "NDC-OR-B", { work_package_id: B }),
  };
  for (const [entry, partyId] of [
    [entries.a, X],
    [entries.a3, X],
    [entries.a4, X],
    [entries.a5, X],
    [entries.b, Y],
  ] as const)
    await must(owner.db.rpc("assign_register_entry", { p_entry_id: entry, p_party_id: partyId }));
  await addExternal(owner.db, X, do1.email, [A]);
  await addExternal(owner.db, Y, do2.email, [B]);
  t = { ...team, do1, do2, X, Y, internal, entries, docs };
}, 300_000);

describe("sending an order", () => {
  let orderId: string;

  it("is refused outside its rules, with the code of each refusal", async () => {
    const a = [{ id: t.entries.a, due: inDays(7) }];
    // A role of ours, and an external account.
    expect((await send(t.checker.db, t.X, a, [t.docs.cctpA])).error?.code).toBe(PERMISSION_DENIED);
    expect((await send(t.do1.db, t.X, a, [t.docs.cctpA])).error?.code).toBe(PERMISSION_DENIED);
    // To our own party, or for an entry another party produces.
    expect((await send(t.owner.db, t.internal, a, [t.docs.cctpA])).error?.code).toBe(PARTY_RULE);
    expect(
      (await send(t.owner.db, t.X, [{ id: t.entries.b, due: inDays(7) }], [t.docs.cctpA])).error
        ?.code,
    ).toBe(PARTY_RULE);
    // A piece the party does not read: the CCAP, another package's CCTP.
    expect((await send(t.owner.db, t.X, a, [t.docs.ccapA])).error?.code).toBe(SHARE_RULE);
    expect((await send(t.owner.db, t.X, a, [t.docs.cctpB])).error?.code).toBe(SHARE_RULE);
    // A due date already past, DWG without its PDF export, no piece, no instructions.
    expect(
      (await send(t.owner.db, t.X, [{ id: t.entries.a, due: inDays(-1) }], [t.docs.cctpA])).error
        ?.code,
    ).toBe(INVALID);
    expect((await send(t.owner.db, t.X, a, [t.docs.cctpA], { formats: ["dwg"] })).error?.code).toBe(
      INVALID,
    );
    expect((await send(t.owner.db, t.X, a, [])).error?.code).toBe(INVALID);
    const blank = await t.owner.db.rpc("send_order", {
      p_party_id: t.X,
      p_entries: [{ entry_id: t.entries.a, due_on: inDays(7) }],
      p_instructions: "  ",
      p_formats: ["pdf_text_layer"],
      p_document_ids: [t.docs.cctpA],
    });
    expect(blank.error?.code).toBe(INVALID);
    expect(await ids(t.owner.db, "party_order")).toEqual([]);
  });

  it("stores the due dates entered by a person with the source `manual`", async () => {
    orderId = await must(
      send(
        t.owner.db,
        t.X,
        [{ id: t.entries.a, due: inDays(14) }],
        [t.docs.cctpA, t.docs.drawingA],
        {
          formats: ["dwg", "pdf_text_layer"],
          clause: true,
        },
      ),
    );
    const entries = await must(
      t.owner.db
        .from("party_order_entry")
        .select("entry_id, due_on, due_source")
        .eq("order_id", orderId),
    );
    expect(entries).toEqual([{ entry_id: t.entries.a, due_on: inDays(14), due_source: "manual" }]);
    const order = await must(
      t.owner.db
        .from("party_order")
        .select("formats, hours_clause, author_id")
        .eq("id", orderId)
        .single(),
    );
    expect(order).toEqual({
      formats: ["pdf_text_layer", "dwg"],
      hours_clause: true,
      author_id: t.owner.userId,
    });
  });

  it("freezes a package whose digests are those of the stored pieces", async () => {
    const pieces = await must(
      t.owner.db
        .from("party_order_piece")
        .select("document_id, sha256, file_name")
        .eq("order_id", orderId),
    );
    expect(pieces.map((p) => p.document_id).sort()).toEqual([t.docs.cctpA, t.docs.drawingA].sort());
    for (const p of pieces) {
      const doc = await must(
        t.owner.db
          .from("document")
          .select("storage_path, file_name")
          .eq("id", p.document_id)
          .single(),
      );
      const stored = await t.owner.db.storage.from("documents").download(doc.storage_path ?? "");
      if (stored.error) throw stored.error;
      const bytes = new Uint8Array(await stored.data.arrayBuffer());
      expect(createHash("sha256").update(bytes).digest("hex")).toBe(p.sha256);
      expect(p.file_name).toBe(doc.file_name);
    }
    // Insert-only, for everyone: no direct write, no update, no delete.
    const direct = await t.owner.db.from("party_order_ack").insert({
      project_id: t.projectId,
      party_id: t.X,
      order_id: orderId,
      author_id: t.owner.userId,
    });
    expect(direct.error?.code).toBe(PERMISSION_DENIED);
    expect(() =>
      ownerSql(`update public.party_order_piece set sha256 = repeat('0', 64)
        where order_id = '${orderId}'`),
    ).toThrow();
    expect(() => ownerSql(`delete from public.party_order where id = '${orderId}'`)).toThrow();
    const audited = ownerSql(`select count(*) from public.audit_event
      where table_name in ('party_order', 'party_order_entry', 'party_order_piece')
        and project_id = '${t.projectId}'`);
    expect(Number(audited)).toBe(4);
  });

  it("is read by the party it goes to, and by no account of another party", async () => {
    for (const table of ORDER_TABLES.slice(0, 3)) {
      expect((await ids(t.do1.db, table)).length).toBeGreaterThan(0);
      expect(await ids(t.do2.db, table)).toEqual([]);
      expect(await ids(t.outsider.db, table)).toEqual([]);
    }
    expect(await must(t.do2.db.rpc("order_input_changes", { p_project_id: t.projectId }))).toEqual(
      [],
    );
    // Another party cannot act on it either.
    expect((await t.do2.db.rpc("acknowledge_order", { p_order_id: orderId })).error?.code).toBe(
      PERMISSION_DENIED,
    );
  });

  it("is acknowledged once, by an account of its party", async () => {
    expect((await t.owner.db.rpc("acknowledge_order", { p_order_id: orderId })).error?.code).toBe(
      PERMISSION_DENIED,
    );
    const ack = await must(t.do1.db.rpc("acknowledge_order", { p_order_id: orderId }));
    expect(await ids(t.owner.db, "party_order_ack")).toEqual([ack]);
    expect((await t.do1.db.rpc("acknowledge_order", { p_order_id: orderId })).error?.code).toBe(
      ORDER_RULE,
    );
    expect(await ids(t.do2.db, "party_order_ack")).toEqual([]);
  });

  it("alerts both sides when a packaged piece gets a new revision, naming it", async () => {
    const before = await must(t.owner.db.rpc("order_input_changes", { p_project_id: t.projectId }));
    expect(before).toEqual([]);
    // Only one of ours, and only with a piece of the same kind.
    expect(
      (
        await t.do1.db.rpc("record_piece_revision", {
          p_document_id: t.docs.cctpA,
          p_revised_by_document_id: t.docs.cctpA2,
        })
      ).error?.code,
    ).toBe(PERMISSION_DENIED);
    expect(
      (
        await t.owner.db.rpc("record_piece_revision", {
          p_document_id: t.docs.cctpA,
          p_revised_by_document_id: t.docs.drawingA,
        })
      ).error?.code,
    ).toBe(INVALID);
    await must(
      t.owner.db.rpc("record_piece_revision", {
        p_document_id: t.docs.cctpA,
        p_revised_by_document_id: t.docs.cctpA2,
      }),
    );
    const name = (
      await must(t.owner.db.from("document").select("file_name").eq("id", t.docs.cctpA).single())
    ).file_name;
    for (const db of [t.owner.db, t.do1.db]) {
      const changes = await must(db.rpc("order_input_changes", { p_project_id: t.projectId }));
      expect(changes.map((c) => [c.order_id, c.document_id, c.file_name])).toEqual([
        [orderId, t.docs.cctpA, name],
      ]);
    }
    expect(await must(t.do2.db.rpc("order_input_changes", { p_project_id: t.projectId }))).toEqual(
      [],
    );
    // The office never reads the revision itself; nothing was added to the package.
    expect(await ids(t.do1.db, "piece_revision")).toEqual([]);
    expect((await ids(t.owner.db, "party_order_piece")).length).toBe(2);
    // The earlier piece is not sent again, nor revised twice.
    expect(
      (await send(t.owner.db, t.X, [{ id: t.entries.a, due: inDays(7) }], [t.docs.cctpA])).error
        ?.code,
    ).toBe(ORDER_RULE);
    expect(
      (
        await t.owner.db.rpc("record_piece_revision", {
          p_document_id: t.docs.cctpA,
          p_revised_by_document_id: t.docs.cctpA2,
        })
      ).error?.code,
    ).toBe(ORDER_RULE);

    // A revision recorded by mistake is undone by taking the piece out of the baseline and
    // putting it back (audit lot 5): the alert goes, and the piece is the latest index again.
    const revised = () => must(t.owner.db.rpc("revised_pieces", { p_project_id: t.projectId }));
    expect(await revised()).toEqual([t.docs.cctpA]);
    expect(await must(t.do1.db.rpc("revised_pieces", { p_project_id: t.projectId }))).toEqual([]);
    for (const inBaseline of [false, true])
      await must(
        t.owner.db.rpc("record_baseline_entry", {
          p_document_id: t.docs.cctpA,
          p_in_baseline: inBaseline,
          p_effective_on: inBaseline ? inDays(0) : (null as unknown as string),
          p_reason: "Revision recorded by mistake",
        }),
      );
    expect(await revised()).toEqual([]);
    for (const db of [t.owner.db, t.do1.db])
      expect(await must(db.rpc("order_input_changes", { p_project_id: t.projectId }))).toEqual([]);

    // Put back, the piece is revised again from the orders screen: a new revision, the one in
    // effect, read once and dated by its own row.
    const again = await must(
      t.owner.db.rpc("record_piece_revision", {
        p_document_id: t.docs.cctpA,
        p_revised_by_document_id: t.docs.cctpA2,
      }),
    );
    const row = await must(
      t.owner.db.from("piece_revision").select("created_at").eq("id", again).single(),
    );
    expect(await revised()).toEqual([t.docs.cctpA]);
    const changes = await must(
      t.owner.db.rpc("order_input_changes", { p_project_id: t.projectId }),
    );
    expect(changes.map((c) => [c.order_id, c.document_id, Date.parse(c.revised_at)])).toEqual([
      [orderId, t.docs.cctpA, Date.parse(row.created_at)],
    ]);
  });
});

describe("declared hours (R12)", () => {
  it("are recorded on a deposit only when its order carries the clause, accepted", async () => {
    const order = async (entry: string, clause: boolean) =>
      must(send(t.owner.db, t.X, [{ id: entry, due: inDays(10) }], [t.docs.cctpA2], { clause }));
    const [withClause] = await must(
      t.owner.db.from("party_order_entry").select("order_id").eq("entry_id", t.entries.a),
    );
    const refusedOrder = await order(t.entries.a3, true);
    const noClause = await order(t.entries.a4, false);

    // Only the party decides, once, and only on an order that carries the clause.
    expect(
      (
        await t.owner.db.rpc("decide_hours_clause", {
          p_order_id: withClause?.order_id ?? "",
          p_decision: "accepted",
        })
      ).error?.code,
    ).toBe(PERMISSION_DENIED);
    await must(
      t.do1.db.rpc("decide_hours_clause", {
        p_order_id: withClause?.order_id ?? "",
        p_decision: "accepted",
      }),
    );
    expect(
      (
        await t.do1.db.rpc("decide_hours_clause", {
          p_order_id: withClause?.order_id ?? "",
          p_decision: "refused",
        })
      ).error?.code,
    ).toBe(ORDER_RULE);
    await must(
      t.do1.db.rpc("decide_hours_clause", { p_order_id: refusedOrder, p_decision: "refused" }),
    );
    expect(
      (await t.do1.db.rpc("decide_hours_clause", { p_order_id: noClause, p_decision: "accepted" }))
        .error?.code,
    ).toBe(ORDER_RULE);

    // Refused clause, no clause, no order: no hours, and the deposit itself goes through.
    for (const entry of [t.entries.a3, t.entries.a4, t.entries.a5]) {
      expect((await deposit(t.do1.db, entry, 12)).error?.code).toBe(ORDER_RULE);
      await must(deposit(t.do1.db, entry));
    }
    expect((await deposit(t.do1.db, t.entries.a, -1)).error?.code).toBe(INVALID);
    const file = await must(deposit(t.do1.db, t.entries.a, 12.5));
    const rows = await must(
      t.owner.db
        .from("index_file")
        .select("id, entry_id, declared_hours")
        .in("entry_id", [t.entries.a, t.entries.a3, t.entries.a4, t.entries.a5]),
    );
    expect(Object.fromEntries(rows.map((r) => [r.entry_id, r.declared_hours]))).toEqual({
      [t.entries.a]: 12.5,
      [t.entries.a3]: null,
      [t.entries.a4]: null,
      [t.entries.a5]: null,
    });
    expect(rows.find((r) => r.entry_id === t.entries.a)?.id).toBe(file);
  });

  it("carry no amount: no column of an order, a package or a deposit holds money or a rate", () => {
    const columns =
      ownerSql(`select table_name || '.' || column_name from information_schema.columns
      where table_schema = 'public' and table_name in ('party_order', 'party_order_entry',
        'party_order_piece', 'party_order_ack', 'party_order_clause', 'piece_revision',
        'index_file')`).split("\n");
    expect(columns.length).toBeGreaterThan(30);
    expect(columns.filter((c) => /price|amount|rate|cost|fee|eur|currency|money/i.test(c))).toEqual(
      [],
    );
  });
});
