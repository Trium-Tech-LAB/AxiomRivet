import { createHash } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { importExecutionFile, recordIndexWithFile } from "@/lib/execution/import.server";
import { outcome } from "@/lib/workflow/workflow";
import { type AccessProject, type Account, accessProject } from "./access-setup";
import { depositFile, fixtureBytes } from "./deposit-setup";
import { type Db, digest, newUser, ownerSql, serviceClient } from "./helpers";
import { event, must, newEntry } from "./register-setup";

// Audit of 1.7, second lot: imports and decisions on a remark follow the role and the scope, no
// longer the account that created the project. The rights live in the import functions, behind
// one guard; no account, the owner included, writes those rows or those bytes by hand.

let t: AccessProject;
/** Full access, change manager: did not create the project. */
let manager: Account;
/** Full access, producer. */
let producer: Account;
/** Limited to package A, producer: an in-house design office. */
let inHouse: Account;
/** Full access, no role (a reader): reads, writes nothing. */
let management: Account;
/** Full access, approver only: approves, writes nothing. */
let approver: Account;
/** In-house entries: of package A, of package B, of no package. */
let entries: { a: string; b: string; common: string };

const code = (r: { error: { code?: string } | null }) => r.error?.code;

const fragments = (text: string) => [
  { ordinal: 0, section_path: ["1 Objet"], article: "1", page: 1, text },
];

const specification = (db: Db, extra: Record<string, unknown> = {}) => {
  const sha = digest();
  return db.rpc("import_specification", {
    p_project_id: t.projectId,
    p_file_name: `cctp-${sha.slice(0, 6)}.pdf`,
    p_sha256: sha,
    p_storage_path: `${t.projectId}/${sha}`,
    p_piece_kind: "cctp",
    p_fragments: fragments("Le lot fixe les gaines de ventilation."),
    ...extra,
  });
};

const clientReturn = (db: Db, documentCode: string) => {
  const sha = digest();
  return db.rpc("import_review_return", {
    p_project_id: t.projectId,
    p_file_name: `visa-${sha.slice(0, 6)}.xlsx`,
    p_sha256: sha,
    p_storage_path: `${t.projectId}/${sha}`,
    p_source_entry_count: 1,
    p_skipped_entries: [],
    p_comments: [
      {
        ordinal: 1,
        anchor: { kind: "cell", sheet: "Visa", cell: "C3" },
        original_text: "Reprendre la note de calcul.",
      },
    ],
    p_document_code: documentCode,
    p_revision: "A",
    p_review_code: "VAO",
    p_returned_on: "2025-11-20",
    p_type: "review_sheet",
  });
};

const minutes = (db: Db) => {
  const sha = digest();
  return db.rpc("import_site_minutes", {
    p_project_id: t.projectId,
    p_file_name: `cr-${sha.slice(0, 6)}.pdf`,
    p_sha256: sha,
    p_storage_path: `${t.projectId}/${sha}`,
    p_fragments: fragments("Le lot A reprend le percement de la trémie."),
    p_meeting_number: `R-${sha.slice(0, 6)}`,
  });
};

const execution = (
  db: Db,
  entryId: string,
  index = "A",
  extra: { sha?: string; path?: string } = {},
) => {
  const sha = extra.sha ?? digest();
  return db.rpc("import_execution_document", {
    p_project_id: t.projectId,
    p_file_name: `note-${sha.slice(0, 6)}.pdf`,
    p_sha256: sha,
    p_storage_path: extra.path ?? `${t.projectId}/${sha}`,
    p_fragments: fragments("Débit soufflé retenu : 450 m³/h."),
    p_entry_id: entryId,
    p_index: index,
  });
};

const stage = (db: Db) =>
  db.rpc("stage_intake", {
    p_project_id: t.projectId,
    p_batch_id: crypto.randomUUID(),
    p_files: [
      {
        ordinal: 0,
        path: "cctp.pdf",
        file_name: "cctp.pdf",
        sha256: digest(),
        byte_size: 10,
        kind: "cctp",
        origin: "rule",
      },
    ] as never,
  });

const baselineRows = () =>
  Number(
    ownerSql(`select count(*) from public.baseline_entry where project_id = '${t.projectId}'`),
  );
const documentRows = () =>
  Number(ownerSql(`select count(*) from public.document where project_id = '${t.projectId}'`));

beforeAll(async () => {
  t = await accessProject();
  [manager, producer, inHouse, management, approver] = await Promise.all([
    newUser(),
    newUser(),
    newUser(),
    newUser(),
    newUser(),
  ]);
  const member = async (who: Account, role: string, packages?: string[]) => {
    await must(
      t.owner.db.rpc("add_party_member", {
        p_party_id: t.parties.internal,
        p_email: who.email,
        ...(packages && { p_work_package_ids: packages }),
      }),
    );
    // A reader holds no role: a member of the contractor's party who reads every work package.
    if (role === "reader") return;
    await must(
      t.owner.db.rpc("grant_role", {
        p_project_id: t.projectId,
        p_email: who.email,
        p_role: role as "producer",
      }),
    );
  };
  await member(manager, "change_manager");
  await member(producer, "producer");
  await member(inHouse, "producer", [t.wp.A]);
  await member(management, "reader");
  await member(approver, "approver");
  entries = {
    a: await newEntry(t.owner.db, t.projectId, "NDC-IH-A", { work_package_id: t.wp.A }),
    b: await newEntry(t.owner.db, t.projectId, "NDC-IH-B", { work_package_id: t.wp.B }),
    common: await newEntry(t.owner.db, t.projectId, "NDC-IH-0"),
  };
  for (const entry of Object.values(entries))
    await must(event(t.owner.db, entry, "drafted", { index: "A" }));
}, 120_000);

describe("imports by role (audit of 1.7, P1-1)", () => {
  it("lets a change manager who did not create the project import every kind of piece", async () => {
    const before = baselineRows();
    const piece = await specification(manager.db, { p_work_package_ids: [t.wp.C] });
    expect(piece.error).toBeNull();
    expect(baselineRows()).toBe(before + 1);
    expect((await clientReturn(manager.db, "NDC-M")).error).toBeNull();
    expect((await minutes(manager.db)).error).toBeNull();
    expect((await stage(manager.db)).error).toBeNull();
    expect((await execution(manager.db, entries.b)).error).toBeNull();
    // What it imported is read like any other piece: by the owner too.
    const read = await t.owner.db
      .from("document")
      .select("id")
      .eq("id", piece.data ?? "");
    expect(read.data).toHaveLength(1);
  });

  it("lets a producer import a client's return and an execution document, never a contract piece", async () => {
    expect((await clientReturn(producer.db, "NDC-P")).error).toBeNull();
    expect((await execution(producer.db, entries.common)).error).toBeNull();
    const [baseline, documents] = [baselineRows(), documentRows()];
    expect(code(await specification(producer.db))).toBe("42501");
    expect(code(await minutes(producer.db))).toBe("42501");
    expect(code(await stage(producer.db))).toBe("42501");
    expect([baselineRows(), documentRows()]).toEqual([baseline, documents]);
  });

  it("refuses every import to a reader, an approver, a design office and a revoked account", async () => {
    const documents = documentRows();
    for (const who of [management, approver, t.do1, t.revoked]) {
      expect(code(await specification(who.db))).toBe("42501");
      expect(code(await clientReturn(who.db, "NDC-X"))).toBe("42501");
      expect(code(await minutes(who.db))).toBe("42501");
      expect(code(await stage(who.db))).toBe("42501");
      expect(code(await execution(who.db, entries.a))).toBe("42501");
    }
    expect(documentRows()).toBe(documents);
  });

  it("keeps an account limited to its packages to their execution documents", async () => {
    // The in-house design office of package A: its note, read within the package.
    const own = await execution(inHouse.db, entries.a);
    expect(own.error).toBeNull();
    const linked = await t.owner.db
      .from("document_work_package")
      .select("work_package_id")
      .eq("document_id", own.data ?? "");
    expect(linked.data?.map((r) => r.work_package_id)).toEqual([t.wp.A]);
    expect(
      (
        await inHouse.db
          .from("document")
          .select("id")
          .eq("id", own.data ?? "")
      ).data,
    ).toHaveLength(1);
    // Another package, and no package (common to the contractor): the same refusal.
    const refusals = [
      await execution(inHouse.db, entries.b),
      await execution(inHouse.db, entries.common),
      await execution(inHouse.db, crypto.randomUUID()),
    ];
    expect(refusals.map(code)).toEqual(["42501", "42501", "42501"]);
    expect(new Set(refusals.map((r) => r.error?.message)).size).toBe(1);
    // Never a client's return (it is common to every package) nor a contract piece, whatever
    // its roles: the fixture's limited account is a contributor.
    expect(code(await clientReturn(inHouse.db, "NDC-L"))).toBe("42501");
    expect(code(await specification(t.limited.db))).toBe("42501");
    expect(code(await clientReturn(t.limited.db, "NDC-L"))).toBe("42501");
    expect(code(await stage(t.limited.db))).toBe("42501");
    // The design office of package A does not read the in-house note of package A.
    expect(
      (
        await t.do1.db
          .from("document")
          .select("id")
          .eq("id", own.data ?? "")
      ).data,
    ).toEqual([]);
  });

  it("stores an execution document under its digest only, and tells nothing of another file", async () => {
    const sha = digest();
    expect(
      code(await execution(inHouse.db, entries.a, "A", { sha, path: `${t.projectId}/other` })),
    ).toBe("22023");
    // The bytes of a piece the account does not read: the refusal of an entry it does not read.
    const hidden = await must(
      t.owner.db.from("document").select("sha256").eq("id", t.docs.cctpB).single(),
    );
    const known = await execution(inHouse.db, entries.a, "A", { sha: hidden.sha256 });
    const unknown = await execution(inHouse.db, entries.b);
    expect([code(known), known.error?.message]).toEqual([code(unknown), unknown.error?.message]);
  });

  it("reads a deposited index from its own bytes, and takes no in-house file after verification", async () => {
    // A design office deposited index A of its entry: another file is not that index.
    const office = await newEntry(t.owner.db, t.projectId, "NDC-DO-A", { work_package_id: t.wp.A });
    await must(
      t.owner.db.rpc("assign_register_entry", { p_entry_id: office, p_party_id: t.parties.X }),
    );
    const bytes = new TextEncoder().encode(`fabricated deposit ${digest()}`);
    const deposit = createHash("sha256").update(bytes).digest("hex");
    await must(depositFile(t.do1.db, t.projectId, office, "A", "note.pdf", bytes));
    expect(code(await execution(manager.db, office))).toBe("AR005");
    expect((await execution(manager.db, office, "A", { sha: deposit })).error).toBeNull();
    // Returned at verification and deposited again: the first bytes are no longer that index
    // (adversarial review), for the manager as for a producer.
    await must(
      event(t.checker.db, office, "verification_returned", { index: "A", reason: "A reprendre." }),
    );
    const again = new TextEncoder().encode(`fabricated deposit ${digest()}`);
    const second = createHash("sha256").update(again).digest("hex");
    await must(depositFile(t.do1.db, t.projectId, office, "A", "note-2.pdf", again));
    for (const who of [manager, producer])
      expect(code(await execution(who.db, office, "A", { sha: deposit }))).toBe("AR005");
    expect((await execution(producer.db, office, "A", { sha: second })).error).toBeNull();
    // In house: once the index is verified, the producer attaches no other file.
    const entry = await newEntry(t.owner.db, t.projectId, "NDC-IH-V", {
      work_package_id: t.wp.A,
      kind: "method_statement",
    });
    await must(event(t.owner.db, entry, "drafted", { index: "A" }));
    await must(event(t.checker.db, entry, "verified", { index: "A" }));
    expect(code(await execution(inHouse.db, entry))).toBe("AR005");
    expect(code(await execution(producer.db, entry))).toBe("AR005");
    // An index that was never recorded takes no file either.
    expect(code(await execution(inHouse.db, entries.a, "Z"))).toBe("AR005");
  });

  it("writes no row by hand: the tables and the storage are closed to every account, the owner included", async () => {
    const documentId = await must(execution(producer.db, entries.b, "A"));
    for (const who of [t.owner, manager, producer, inHouse, t.do1, t.revoked]) {
      const sha = digest();
      const row = {
        project_id: t.projectId,
        type: "specification" as const,
        file_name: "forged.pdf",
        sha256: sha,
        storage_path: `${t.projectId}/${sha}`,
      };
      expect(code(await who.db.from("document").insert(row))).toBe("42501");
      expect(
        code(
          await who.db.from("fragment").insert({
            project_id: t.projectId,
            document_id: documentId,
            ordinal: 99,
            section_path: [],
            text: "Texte ajouté à la main dans une pièce importée.",
          }),
        ),
      ).toBe("42501");
      expect(
        code(
          await who.db.from("comment").insert({
            project_id: t.projectId,
            document_id: t.returns.own,
            ordinal: 99,
            anchor: { kind: "cell", sheet: "Visa", cell: "C9" },
            original_text: "Remarque ajoutée à la main.",
          }),
        ),
      ).toBe("42501");
      expect(
        code(
          await who.db
            .from("submission")
            .insert({ project_id: t.projectId, document_code: "NDC-F", revision: "A" }),
        ),
      ).toBe("42501");
      const stored = await who.db.storage
        .from("documents")
        .upload(`${t.projectId}/${sha}`, new Blob(["fabricated"]), {
          contentType: "application/pdf",
        });
      expect(stored.error, who.email).not.toBeNull();
    }
  });

  it("stores every document under its own digest, so no row opens another file", async () => {
    // A producer's return whose path names the file of a piece of package B: who reads the row
    // would read that file (adversarial review).
    const hidden = await must(
      t.owner.db.from("document").select("storage_path").eq("id", t.docs.cctpB).single(),
    );
    const sha = digest();
    const aliased = await producer.db.rpc("import_comments", {
      p_project_id: t.projectId,
      p_type: "review_sheet",
      p_file_name: "visa.xlsx",
      p_sha256: sha,
      p_storage_path: hidden.storage_path as string,
      p_source_entry_count: 0,
      p_skipped_entries: [],
      p_comments: [],
    });
    expect(code(aliased)).toBe("23514");
    // By hand, as the owner: the account has no insert on the table at all.
    const row = {
      project_id: t.projectId,
      type: "review_sheet" as const,
      file_name: "visa.xlsx",
      sha256: sha,
      storage_path: hidden.storage_path,
      source_entry_count: 0,
    };
    expect(code(await t.owner.db.from("document").insert(row))).toBe("42501");
    // With the server's own key, the table's check still refuses a path that is not the digest's.
    expect(code(await serviceClient().from("document").insert(row))).toBe("23514");
  });

  it("never lists a design office's deposit among the staged files to purge", async () => {
    const office = await newEntry(t.owner.db, t.projectId, "NDC-DO-P", { work_package_id: t.wp.A });
    await must(
      t.owner.db.rpc("assign_register_entry", { p_entry_id: office, p_party_id: t.parties.X }),
    );
    const bytes = new TextEncoder().encode(`fabricated deposit ${digest()}`);
    const sha = createHash("sha256").update(bytes).digest("hex");
    await must(depositFile(t.do1.db, t.projectId, office, "A", "note.pdf", bytes));
    // The same bytes staged in a drop nobody confirms, by a manager who sent no byte.
    const staged = await manager.db.rpc("stage_intake", {
      p_project_id: t.projectId,
      p_batch_id: crypto.randomUUID(),
      p_files: [
        {
          ordinal: 0,
          path: "note.pdf",
          file_name: "note.pdf",
          sha256: sha,
          byte_size: bytes.length,
          kind: "technical_note",
          origin: "rule",
        },
      ] as never,
    });
    expect(staged.error).toBeNull();
    expect(
      ownerSql(`select count(*) from public.intake_expired_objects('0 seconds') o
        where o = '${t.projectId}/${sha}'`),
    ).toBe("0");
  });

  it("uses no other spelling of the project id for the stored object", async () => {
    await expect(
      importExecutionFile(
        t.owner.db,
        t.projectId.toUpperCase(),
        {
          name: "note.docx",
          type: "",
          bytes: fixtureBytes("note-calcul-be.docx"),
        },
        { entryId: entries.a, index: "A" },
      ),
    ).resolves.toMatchObject({ ok: false });
  });

  it("imports through the server for an in-house producer, and stores nothing on a refusal", async () => {
    const objects = () =>
      Number(
        ownerSql(`select count(*) from storage.objects where bucket_id = 'documents'
          and name like '${t.projectId}/%'`),
      );
    const note = {
      name: "note-calcul-be.docx",
      type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      bytes: fixtureBytes("note-calcul-be.docx"),
    };
    const before = objects();
    // An entry of another package is one it does not read; management reads it and imports nothing.
    expect(
      await importExecutionFile(inHouse.db, t.projectId, note, { entryId: entries.b, index: "A" }),
    ).toEqual({ ok: false, error: "unknownEntry" });
    expect(
      await importExecutionFile(management.db, t.projectId, note, {
        entryId: entries.b,
        index: "A",
      }),
    ).toEqual({ ok: false, error: "forbidden" });
    expect(objects()).toBe(before);
    // Its own entry: the index is recorded with its file, stored by the server under its digest.
    const entry = await newEntry(t.owner.db, t.projectId, "NDC-IH-S", { work_package_id: t.wp.A });
    const recorded = await recordIndexWithFile(
      inHouse.db,
      t.projectId,
      note,
      { entryId: entry, index: "A" },
      async () => outcome((await event(inHouse.db, entry, "drafted", { index: "A" })).error),
    );
    expect(recorded).toEqual({ ok: true });
    expect(objects()).toBe(before + 1);
    const stored = await must(
      inHouse.db.from("document").select("sha256, storage_path").eq("register_entry_id", entry),
    );
    const sha = createHash("sha256").update(note.bytes).digest("hex");
    const path = `${t.projectId}/${sha}`;
    expect(stored).toEqual([{ sha256: sha, storage_path: path }]);
    // The same account reads its bytes back; the design office of the package does not.
    expect((await inHouse.db.storage.from("documents").download(path)).error).toBeNull();
    expect((await t.do1.db.storage.from("documents").download(path)).error).not.toBeNull();
  });
});

describe("decisions on a remark by its followers (audit of 1.7, P1-1)", () => {
  const assess = (
    db: Db,
    extra: Partial<{
      p_origin: "human" | "llm";
      p_citations: { fragment_id: string; passage: string }[];
      p_status: "proposed" | "validated";
    }> = {},
  ) =>
    db.rpc("record_assessment", {
      p_comment_id: t.comment.id,
      p_technical_merit: "justified",
      p_contract_status: "in_scope",
      p_proposed_reply: "Voir article 1.",
      p_origin: "human",
      p_status: "proposed",
      ...extra,
    });

  it("lets a change manager and an in-scope limited account record a decision", async () => {
    expect((await assess(manager.db, { p_status: "validated" })).error).toBeNull();
    // The fixture's limited account follows the remark of its package A.
    expect((await assess(t.limited.db)).error).toBeNull();
    // What the manager decided is read by the owner.
    const read = await t.owner.db
      .from("assessment")
      .select("author_id")
      .eq("comment_id", t.comment.id)
      .eq("status", "validated");
    expect(read.data?.map((r) => r.author_id)).toContain(manager.userId);
  });

  it("refuses management, a design office and a revoked account, as an unknown remark", async () => {
    const unknown = await t.owner.db.rpc("record_assessment", {
      p_comment_id: crypto.randomUUID(),
      p_technical_merit: "justified",
      p_contract_status: "in_scope",
      p_proposed_reply: "Voir article 1.",
      p_origin: "human",
      p_status: "proposed",
    });
    expect(code(unknown)).toBe("23503");
    for (const who of [management, t.do1, t.revoked])
      expect(code(await assess(who.db))).toBe("23503");
  });

  it("gives a limited account no word on a fragment it does not read", async () => {
    const hidden = await must(
      t.owner.db.from("fragment").select("id, text").eq("document_id", t.docs.cctpB).single(),
    );
    const truth = await assess(t.limited.db, {
      p_citations: [{ fragment_id: hidden.id, passage: hidden.text }],
    });
    const guess = await assess(t.limited.db, {
      p_citations: [{ fragment_id: hidden.id, passage: "un passage qui n'y est pas du tout" }],
    });
    expect(truth.error).not.toBeNull();
    expect([code(truth), truth.error?.message]).toEqual([code(guess), guess.error?.message]);
    // A fragment of its own package is cited as before.
    const own = await must(
      t.owner.db.from("fragment").select("id, text").eq("document_id", t.docs.cctpA).single(),
    );
    expect(
      (await assess(t.limited.db, { p_citations: [{ fragment_id: own.id, passage: own.text }] }))
        .error,
    ).toBeNull();
  });

  it("keeps the model's proposals to accounts that read every piece", async () => {
    const proposal = {
      p_origin: "llm" as const,
      p_citations: [] as { fragment_id: string; passage: string }[],
    };
    const undetermined = (db: Db) =>
      db.rpc("record_assessment", {
        p_comment_id: t.comment.id,
        p_technical_merit: "undetermined",
        p_contract_status: "undetermined",
        p_proposed_reply: "",
        p_status: "proposed",
        p_undetermined_reason: "noSource",
        p_model: "simulated",
        p_prompt_version: "assess-1",
        ...proposal,
      });
    expect(code(await undetermined(t.limited.db))).toBe("23503");
  });

  it("lets a follower link remarks and replies, and read them; a design office reads none", async () => {
    const replies = async (db: Db) =>
      (await db.from("reply").select("id").eq("project_id", t.projectId)).data?.length ?? 0;
    const sha = digest();
    const returned = await must(
      t.owner.db.from("review_return").select("id").eq("document_id", t.returns.own).single(),
    );
    const sheet = await producer.db.rpc("import_reply_sheet", {
      p_review_return_id: returned.id,
      p_file_name: "reponses.xlsx",
      p_sha256: sha,
      p_storage_path: `${t.projectId}/${sha}`,
      p_source_entry_count: 1,
      p_skipped_entries: [],
      p_replies: [
        {
          ordinal: 1,
          anchor: { kind: "cell", sheet: "Visa", cell: "D3" },
          reference: "1",
          remark_text: "Preciser le registre des gaines.",
          reply_text: "Voir article 1.",
        },
      ],
    });
    expect(sheet.error).toBeNull();
    expect(
      code(
        await t.do1.db.rpc("import_reply_sheet", {
          p_review_return_id: returned.id,
          p_file_name: "reponses.xlsx",
          p_sha256: digest(),
          p_storage_path: `${t.projectId}/${sha}`,
          p_source_entry_count: 0,
          p_skipped_entries: [],
          p_replies: [],
        }),
      ),
    ).toBe("42501");
    const reply = await must(
      manager.db
        .from("reply")
        .select("id")
        .eq("document_id", sheet.data ?? "")
        .single(),
    );
    // A row of a reply sheet repeats the remark it answers: an account limited to its packages
    // reads it only once it is attached to a remark it reads.
    const otherPackage = await newUser();
    await must(
      t.owner.db.rpc("add_party_member", {
        p_party_id: t.parties.internal,
        p_email: otherPackage.email,
        p_work_package_ids: [t.wp.B],
      }),
    );
    await must(
      t.owner.db.rpc("grant_role", {
        p_project_id: t.projectId,
        p_email: otherPackage.email,
        p_role: "producer",
      }),
    );
    expect(await replies(manager.db)).toBeGreaterThan(0);
    for (const who of [t.limited, otherPackage, t.do1, t.revoked])
      expect(await replies(who.db)).toBe(0);
    const link = {
      project_id: t.projectId,
      reply_id: reply.id,
      comment_id: t.comment.id,
      method: "similarity" as const,
      decision: "confirmed" as const,
    };
    // Nobody opens a reply to themself by writing its link: not the design office, not
    // management, not the follower of the remark that does not read the reply yet.
    for (const who of [t.do1, management, t.limited, otherPackage])
      expect(code(await who.db.from("reply_link").insert({ ...link, author_id: who.userId }))).toBe(
        "42501",
      );
    expect(
      (await manager.db.from("reply_link").insert({ ...link, author_id: manager.userId })).error,
    ).toBeNull();
    const links = async (db: Db) =>
      (await db.from("reply_link").select("id").eq("reply_id", reply.id)).data?.length;
    // Attached to the remark of package A: read by the account of package A, by no other.
    expect([await replies(t.limited.db), await links(t.limited.db)]).toEqual([1, 1]);
    for (const who of [otherPackage, t.do1, t.revoked])
      expect([await replies(who.db), await links(who.db)]).toEqual([0, 0]);
    // The follower now decides on the pair it reads; once rejected, the reply is closed again.
    expect(
      (
        await t.limited.db
          .from("reply_link")
          .insert({ ...link, decision: "rejected", author_id: t.limited.userId })
      ).error,
    ).toBeNull();
    expect(await replies(t.limited.db)).toBe(0);
    // One-way for a limited account: the pair it no longer reads is attached anew by an account
    // that reads every work package.
    expect(
      code(await t.limited.db.from("reply_link").insert({ ...link, author_id: t.limited.userId })),
    ).toBe("42501");
  });

  it("reads the file of a return or of a reply sheet only when none of its rows is hidden", async () => {
    const pathOf = async (documentId: string) =>
      (await must(t.owner.db.from("document").select("storage_path").eq("id", documentId).single()))
        .storage_path as string;
    const reads = async (db: Db, path: string) =>
      (await db.rpc("can_read_object", { p_name: path })).data;
    // The fixture's return holds one remark, of package A: its file is read like its remark.
    const returned = await pathOf(t.returns.own);
    expect(await reads(t.limited.db, returned)).toBe(true);
    expect(await reads(inHouse.db, returned)).toBe(true);
    const packageB = await newUser();
    await must(
      t.owner.db.rpc("add_party_member", {
        p_party_id: t.parties.internal,
        p_email: packageB.email,
        p_work_package_ids: [t.wp.B],
      }),
    );
    expect(
      (await packageB.db.from("document").select("id").eq("id", t.returns.own)).data,
    ).toHaveLength(1);
    expect(await reads(packageB.db, returned)).toBe(false);
    expect(await reads(manager.db, returned)).toBe(true);
    // A reply sheet with a row attached to no remark the account reads: its file stays closed.
    const sheets = await must(
      t.owner.db
        .from("document")
        .select("storage_path")
        .eq("project_id", t.projectId)
        .eq("type", "reply_sheet"),
    );
    expect(sheets.length).toBeGreaterThan(0);
    for (const sheet of sheets) {
      expect(await reads(t.limited.db, sheet.storage_path as string)).toBe(false);
      expect(await reads(manager.db, sheet.storage_path as string)).toBe(true);
      expect(await reads(t.do1.db, sheet.storage_path as string)).toBe(false);
    }
  });

  it("keeps the cache of read drawings to accounts that read every work package", async () => {
    const row = (who: Account, engine: string) =>
      who.db.from("comment_ocr").insert({
        comment_id: t.comment.id,
        project_id: t.projectId,
        zone: [0, 0, 1, 1],
        origin: "callout",
        words: "texte fabriqué",
        word_count: 2,
        engine,
      });
    // One row per remark and engine, never corrected, and its words go to the model: a limited
    // follower writes none (adversarial review).
    for (const who of [t.limited, inHouse, t.do1, management])
      expect(code(await row(who, `fab-${who.userId}`))).toBe("42501");
    expect((await row(manager, "fab-manager")).error).toBeNull();
    expect(
      (await t.limited.db.from("comment_ocr").select("engine").eq("comment_id", t.comment.id)).data,
    ).toEqual([{ engine: "fab-manager" }]);
    expect(
      (await t.do1.db.from("comment_ocr").select("engine").eq("comment_id", t.comment.id)).data,
    ).toEqual([]);
  });
});

// Kept last: nothing above depends on it.
describe("the service role path", () => {
  it("is not a way around the guard: the functions need a signed-in member", async () => {
    expect(code(await specification(serviceClient()))).toBe("42501");
    expect(code(await execution(serviceClient(), entries.a))).toBe("42501");
  });
});
