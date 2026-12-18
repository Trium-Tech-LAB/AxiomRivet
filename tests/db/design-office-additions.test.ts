import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { readDepositFile } from "@/lib/execution/import.server";
import {
  readDepositOnArrival,
  readDueDeposits,
  recordOurDepositReading,
} from "@/lib/office/arrival.server";
import { NOTE_DOCX, NOTE_PDF, NOTE_XLSX } from "../fixtures/calc-notes";
import { addExternal } from "./access-setup";
import { depositFile, fixtureBytes } from "./deposit-setup";
import { digest, newUser, noteStored, ownerSql, serviceClient } from "./helpers";
import { event, must, newEntry, registerTeam } from "./register-setup";

// R143: a design office adds an entry of its own with its first index; we confirm or refuse it;
// only a confirmed entry goes on a submission; the server reads every deposit of a design office
// on arrival, and the office reads the outcome and the form check, never the document.

let t: Awaited<ReturnType<typeof registerTeam>> & {
  office: Awaited<ReturnType<typeof newUser>>;
  manager: Awaited<ReturnType<typeof newUser>>;
  wp: string;
  other: string;
  party: string;
};

const stored = async (bytes: Uint8Array) => {
  const sha = createHash("sha256").update(bytes).digest("hex");
  const upload = await serviceClient()
    .storage.from("documents")
    .upload(`${t.projectId}/${sha}`, bytes, { contentType: "application/pdf" });
  if (upload.error && !/exists/i.test(upload.error.message)) throw upload.error;
  return sha;
};

const add = async (
  code: string,
  extra: Partial<{
    wp: string;
    kind: "drawing" | "calculation_note";
    sha: string;
    db: typeof t.office.db;
  }> = {},
) => {
  const db = extra.db ?? t.office.db;
  const sha = extra.sha ?? digest();
  // Whoever deposits, the server stored the bytes for that account: a refusal is for its own reason.
  await noteStored(db, t.projectId, sha);
  return db
    .rpc("add_design_office_entry", {
      p_project_id: t.projectId,
      p_work_package_id: extra.wp ?? t.wp,
      p_code: code,
      p_title: `Document ${code}`,
      p_kind: extra.kind ?? "drawing",
      p_index: "A",
      p_file_name: `${code}.pdf`,
      p_sha256: sha,
      p_byte_size: 10,
    })
    .single();
};

const decide = (db: typeof t.office.db, entryId: string, decision: string, reason = "") =>
  db.rpc("decide_added_entry", { p_entry_id: entryId, p_decision: decision, p_reason: reason });

beforeAll(async () => {
  // The readings here never advance the queue in the background: another test file's runs, with
  // their own model stub, are never claimed from this one.
  vi.stubEnv("AXR_ARRIVALS_IN_PROCESS", "off");
  const team = await registerTeam();
  const [office, manager] = await Promise.all([newUser(), newUser()]);
  const wp = await must(
    team.owner.db.rpc("create_work_package", {
      p_project_id: team.projectId,
      p_code: "CVC",
      p_name: "Lot CVC",
      p_trade: "hvac",
    }),
  );
  const other = await must(
    team.owner.db.rpc("create_work_package", {
      p_project_id: team.projectId,
      p_code: "PLB",
      p_name: "Lot plomberie",
      p_trade: "piping",
    }),
  );
  const party = await must(
    team.owner.db.rpc("create_party", { p_project_id: team.projectId, p_name: "BE Exemple" }),
  );
  await addExternal(team.owner.db, party, office.email, [wp]);
  await must(
    team.owner.db.rpc("grant_role", {
      p_project_id: team.projectId,
      p_email: manager.email,
      p_role: "change_manager",
    }),
  );
  t = { ...team, office, manager, wp, other, party };
}, 120_000);

afterAll(() => {
  vi.unstubAllEnvs();
});

describe("a design office adds an entry", () => {
  it("records the entry, its party and its first index in one call", async () => {
    const added = await must(add("BE-PL-001"));
    const work = await must(t.office.db.rpc("design_office_work", { p_project_id: t.projectId }));
    expect(work.find((w) => w.entry_id === added.entry_id)).toMatchObject({
      index_label: "A",
      holder: "us",
    });
    const additions = await must(
      t.office.db.rpc("design_office_additions", { p_project_id: t.projectId }),
    );
    expect(additions.find((a) => a.entry_id === added.entry_id)).toMatchObject({
      code: "BE-PL-001",
      decision: null,
    });
    // Ours: the entry awaits our confirmation; the office reads none of our tables directly.
    const ours = await must(
      t.owner.db.from("register_entry_addition").select("entry_id, party_id"),
    );
    expect(ours).toContainEqual({ entry_id: added.entry_id, party_id: t.party });
    expect(await must(t.office.db.from("register_entry_addition").select("entry_id"))).toEqual([]);
  });

  it("is refused outside the office's packages, for a taken code and for our own accounts", async () => {
    expect((await add("BE-PL-002", { wp: t.other })).error?.code).toBe("AR280");
    await must(add("BE-PL-003"));
    // A taken code is answered as such, not raised, and counts in the day's limit (no probing).
    expect(await must(add("BE-PL-003"))).toMatchObject({ entry_id: null, code_taken: true });
    await newEntry(t.owner.db, t.projectId, "OURS-001", { work_package_id: t.wp });
    expect((await must(add("OURS-001"))).code_taken).toBe(true);
    // A code a submission took, with no entry behind it, is taken too.
    expect(
      (
        await serviceClient()
          .from("submission")
          .insert({ project_id: t.projectId, document_code: "SUB-ONLY-001", revision: "A" })
      ).error,
    ).toBeNull();
    expect((await must(add("SUB-ONLY-001"))).code_taken).toBe(true);
    expect(
      Number(
        ownerSql(
          `select count(*) from public.register_entry_code_refusal where party_id = '${t.party}'`,
        ),
      ),
    ).toBe(3);
    expect((await add("BE-PL-004", { db: t.owner.db })).error?.code).toBe("42501");
    expect((await add("BE-PL-005", { db: t.outsider.db })).error?.code).toBe("42501");
  });

  it("stops at 50 additions in 24 hours for a party", async () => {
    const before = Number(
      ownerSql(
        `select (select count(*) from public.register_entry_addition where party_id = '${t.party}')
              + (select count(*) from public.register_entry_code_refusal where party_id = '${t.party}')`,
      ),
    );
    const check = () =>
      t.office.db.rpc("check_design_office_addition", {
        p_project_id: t.projectId,
        p_work_package_id: t.wp,
        p_code: "BE-LIM-OVER",
        p_title: "Document",
        p_kind: "drawing",
      });
    // Asked before the file is stored: within the limit, the office's party is answered.
    expect(await must(check())).toBe(t.party);
    // An index the deposit would refuse is refused before any byte is stored.
    expect(
      (
        await t.office.db.rpc("check_design_office_addition", {
          p_project_id: t.projectId,
          p_work_package_id: t.wp,
          p_code: "BE-LIM-IDX",
          p_title: "Document",
          p_kind: "drawing",
          p_index: "A\nB",
        })
      ).error?.code,
    ).toBe("22023");
    for (let i = before; i < 50; i++) await must(add(`BE-LIM-${i}`));
    expect((await add("BE-LIM-OVER")).error?.code).toBe("AR281");
    // Past the limit, the check refuses too, so the screen stores no more bytes.
    expect((await check()).error?.code).toBe("AR281");
    expect(
      (
        await t.office.db.rpc("check_design_office_addition", {
          p_project_id: t.projectId,
          p_work_package_id: t.other,
          p_code: "BE-LIM-OTHER",
          p_title: "Document",
          p_kind: "drawing",
        })
      ).error?.code,
    ).toBe("AR280");
  }, 120_000);
});

describe("our decision on an added entry", () => {
  let entryId: string;
  beforeAll(async () => {
    // A fresh party so the day's limit of the test above does not apply.
    const party = await must(
      t.owner.db.rpc("create_party", { p_project_id: t.projectId, p_name: "BE Second" }),
    );
    const office = await newUser();
    await addExternal(t.owner.db, party, office.email, [t.wp]);
    t.office = office;
    entryId = (await must(add("BE-DEC-001"))).entry_id;
  }, 60_000);

  it("is taken by the owner or a change manager, a refusal with its reason", async () => {
    expect((await decide(t.checker.db, entryId, "confirmed")).error?.code).toBe("42501");
    expect((await decide(t.office.db, entryId, "confirmed")).error?.code).toBe("AR283");
    expect((await decide(t.manager.db, entryId, "refused")).error?.code).toBe("22023");
    await must(decide(t.manager.db, entryId, "refused", "Not one of the deliverables we ordered"));
    // Refused: out of the register's state for everyone, the office reads why.
    expect(
      await must(
        t.owner.db.from("register_entry_state").select("entry_id").eq("entry_id", entryId),
      ),
    ).toEqual([]);
    const work = await must(t.office.db.rpc("design_office_work", { p_project_id: t.projectId }));
    expect(work.some((w) => w.entry_id === entryId)).toBe(false);
    const additions = await must(
      t.office.db.rpc("design_office_additions", { p_project_id: t.projectId }),
    );
    expect(additions.find((a) => a.entry_id === entryId)).toMatchObject({
      decision: "refused",
      reason: "Not one of the deliverables we ordered",
    });
    // No new index on a refused entry.
    const again = await depositFile(
      t.office.db,
      t.projectId,
      entryId,
      "B",
      "x.pdf",
      new Uint8Array([1]),
    );
    expect(again.error?.code).toMatch(/AR005|AR285|42501/);
    // Nor any other event on it.
    expect((await event(t.checker.db, entryId, "verified")).error?.code).toMatch(/AR005|AR285/);
    // The owner takes it back: the latest decision stands.
    await must(decide(t.owner.db, entryId, "confirmed"));
    expect(
      await must(
        t.owner.db.from("register_entry_state").select("entry_id").eq("entry_id", entryId),
      ),
    ).toHaveLength(1);
    const decisions = await must(
      t.owner.db
        .from("register_entry_decision")
        .select("decision")
        .eq("entry_id", entryId)
        .order("seq"),
    );
    expect(decisions.map((d) => d.decision)).toEqual(["refused", "confirmed"]);
  });

  it("is required before a submission, and a submitted entry is never refused", async () => {
    const pending = (await must(add("BE-SUB-001"))).entry_id;
    const insert = (code: string) =>
      serviceClient().from("submission").insert({
        project_id: t.projectId,
        document_code: code,
        revision: "A",
      });
    expect((await insert("BE-SUB-001")).error?.code).toBe("AR285");
    await must(decide(t.owner.db, pending, "confirmed"));
    expect((await insert("BE-SUB-001")).error).toBeNull();
    expect((await decide(t.owner.db, pending, "refused", "Too late")).error?.code).toBe("AR284");
  });

  it("is not taken back once a submission took the code of a refused entry", async () => {
    const refused = (await must(add("BE-SUB-002"))).entry_id;
    await must(decide(t.owner.db, refused, "refused", "Not ordered"));
    // Its code may name a submission of ours, which is not this entry's.
    expect(
      (
        await serviceClient()
          .from("submission")
          .insert({ project_id: t.projectId, document_code: "BE-SUB-002", revision: "A" })
      ).error,
    ).toBeNull();
    expect((await decide(t.owner.db, refused, "confirmed")).error?.code).toBe("AR284");
  });
});

describe("a deposit read on arrival", () => {
  it("is imported by the server, and the office reads the outcome and the form check only", async () => {
    const bytes = fixtureBytes(NOTE_PDF.file);
    const sha = await stored(bytes);
    const added = await must(add("NDC-ARR-01", { kind: "calculation_note", sha }));
    await readDepositOnArrival(added.entry_id, "A");
    const documents = await must(
      t.owner.db
        .from("document")
        .select("type, index_label, fragment(count)")
        .eq("register_entry_id", added.entry_id),
    );
    expect(documents).toHaveLength(1);
    expect(documents[0]).toMatchObject({ type: "execution_document", index_label: "A" });
    expect(documents[0]?.fragment[0]?.count).toBeGreaterThan(0);
    const readings = await must(
      t.office.db.rpc("design_office_readings", { p_project_id: t.projectId }),
    );
    const reading = readings.find((r) => r.entry_id === added.entry_id);
    expect(reading).toMatchObject({ outcome: "read", index_label: "A" });
    expect(reading?.form_check).toMatchObject({ code: "NDC-ARR-01", index: "A" });
    // The office reads neither the document nor the readings' table.
    expect(
      await must(t.office.db.from("document").select("id").eq("register_entry_id", added.entry_id)),
    ).toEqual([]);
    expect(await must(t.office.db.from("deposit_reading").select("id"))).toEqual([]);
    // Read once: a second reading records nothing more.
    await readDepositOnArrival(added.entry_id, "A");
    expect(
      await must(t.owner.db.from("deposit_reading").select("id").eq("entry_id", added.entry_id)),
    ).toHaveLength(1);
  });

  it("records a scan as not read, with its reason", async () => {
    const sha = await stored(fixtureBytes("scan.pdf"));
    const added = await must(add("PLAN-SCAN-01", { sha }));
    await readDepositOnArrival(added.entry_id, "A");
    const readings = await must(
      t.office.db.rpc("design_office_readings", { p_project_id: t.projectId }),
    );
    const reading = readings.find((r) => r.entry_id === added.entry_id);
    expect(reading?.outcome).toBe("not_read");
    expect(reading?.reason).toMatch(/^[a-zA-Z]+$/);
  });

  it("records a failed reading, and shows the office nothing of a file not read yet", async () => {
    // No stored bytes at the recorded digest: the server records a failure, never throws.
    const added = await must(add("BE-FAIL-01"));
    await readDepositOnArrival(added.entry_id, "A");
    const readings = await must(
      t.office.db.rpc("design_office_readings", { p_project_id: t.projectId }),
    );
    const failed = readings.find((r) => r.entry_id === added.entry_id);
    expect(failed).toMatchObject({ outcome: "waiting", reason: null, form_check: null });
    expect(
      await must(
        t.owner.db.from("deposit_reading").select("outcome").eq("entry_id", added.entry_id),
      ),
    ).toEqual([{ outcome: "failed" }]);
  });

  it("goes on with its analyses once one of ours read a deposit whose reading failed", async () => {
    // The bytes are stored after the deposit: the reading on arrival fails, our "Read" recovers.
    const bytes = fixtureBytes(NOTE_XLSX.file);
    const sha = createHash("sha256").update(bytes).digest("hex");
    const added = await must(add("NDC-REC-01", { kind: "calculation_note", sha }));
    await readDepositOnArrival(added.entry_id, "A");
    const outcomes = async () =>
      (
        await must(
          t.owner.db
            .from("deposit_reading")
            .select("outcome")
            .eq("entry_id", added.entry_id)
            .order("seq"),
        )
      ).map((r) => r.outcome);
    expect(await outcomes()).toEqual(["failed"]);
    await stored(bytes);
    const file = await must(
      t.owner.db.from("index_file").select("id").eq("entry_id", added.entry_id).single(),
    );
    expect((await readDepositFile(t.owner.db, file.id)).ok).toBe(true);
    await recordOurDepositReading(file.id);
    expect(await outcomes()).toEqual(["failed", "read"]);
    const readings = await must(
      t.office.db.rpc("design_office_readings", { p_project_id: t.projectId }),
    );
    expect(readings.find((r) => r.entry_id === added.entry_id)?.outcome).toBe("read");
    // The analyses are queued on the document our "Read" imported, as on arrival.
    const documents = await must(
      t.owner.db.from("document").select("id").eq("register_entry_id", added.entry_id),
    );
    expect(documents).toHaveLength(1);
    const kinds = await must(
      t.owner.db
        .from("arrival_analysis")
        .select("kind, document_id")
        .eq("entry_id", added.entry_id),
    );
    expect(kinds.map((k) => k.kind)).toContain("note_tables");
    expect(new Set(kinds.map((k) => k.document_id))).toEqual(new Set([documents[0]?.id]));
    // Once read, recording it again changes nothing.
    await recordOurDepositReading(file.id);
    expect(await outcomes()).toEqual(["failed", "read"]);
  }, 120_000);

  it("is read by the operator's timer when a stopped process never recorded its reading", async () => {
    const bytes = fixtureBytes(NOTE_DOCX.file);
    const sha = await stored(bytes);
    // Added, never read: the process stopped before the reading.
    const added = await must(add("NDC-LOST-01", { kind: "calculation_note", sha }));
    const file = await must(
      t.owner.db.from("index_file").select("id").eq("entry_id", added.entry_id).single(),
    );
    const due = async () =>
      (await must(serviceClient().rpc("arrival_readings_due", { p_limit: 100 }))).map(
        (d) => d.file_id,
      );
    // A reading may still be in progress for two minutes: not due yet.
    expect(await due()).not.toContain(file.id);
    // The file is insert-only: its age is set with the triggers off, as a test alone does.
    const age = (interval: string, where: string) =>
      ownerSql(
        `set session_replication_role = replica;
         update public.index_file set created_at = now() - interval '${interval}' where ${where};`,
      );
    age("5 minutes", `id = '${file.id}'`);
    expect(await due()).toContain(file.id);
    // Only the service role asks.
    expect((await t.owner.db.rpc("arrival_readings_due", {})).error?.code).toBe("42501");
    expect(await readDueDeposits(100)).toBeGreaterThan(0);
    expect(
      await must(
        t.owner.db.from("deposit_reading").select("outcome").eq("entry_id", added.entry_id),
      ),
    ).toEqual([{ outcome: "read" }]);
    expect(await due()).not.toContain(file.id);
    // Older than seven days, a deposit is not read afterwards.
    const old = await must(add("BE-OLD-01"));
    age("8 days", `entry_id = '${old.entry_id}'`);
    const oldFile = await must(
      t.owner.db.from("index_file").select("id").eq("entry_id", old.entry_id).single(),
    );
    expect(await due()).not.toContain(oldFile.id);
  }, 120_000);

  it("is recorded by the service role alone", async () => {
    const added = await must(add("BE-RPC-01"));
    const file = await must(
      t.owner.db.from("index_file").select("id").eq("entry_id", added.entry_id).single(),
    );
    for (const db of [t.office.db, t.owner.db]) {
      const forged = await db.rpc("read_deposit_on_arrival", {
        p_file_id: file.id,
        p_outcome: "read",
        p_fragments: [{ ordinal: 0, text: "forged" }] as never,
      });
      expect(forged.error?.code).toBe("42501");
    }
  });
});
