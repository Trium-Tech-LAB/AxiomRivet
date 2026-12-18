import { createHash, randomUUID } from "node:crypto";
import { Document, Packer, Paragraph, Table, TableCell, TableRow } from "docx";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { CallCapError, SimulatedModel } from "@/lib/llm";
import { readDepositOnArrival } from "@/lib/office/arrival.server";
import { advanceArrivals } from "@/lib/office/arrival-queue.server";
import { addExternal, ok } from "./access-setup";
import { fixtureBytes } from "./deposit-setup";
import { newUser, noteStored, ownerSql, serviceClient } from "./helpers";
import { event, must, registerTeam } from "./register-setup";

// R143, part 2: the analyses run on a design office's deposit once read, without a click. The
// note's tables are checked by the engine (and Lean) on the values read, possible gaps only; the
// model proposes the note's inventory; the office reads every finding on its own index and the
// model's proposals as they came out, never a decision or a value of ours.

let t: Awaited<ReturnType<typeof registerTeam>> & {
  office: Awaited<ReturnType<typeof newUser>>;
  wp: string;
};

const cellRow = (cells: string[]) =>
  new TableRow({ children: cells.map((c) => new TableCell({ children: [new Paragraph(c)] })) });

/** A fabricated note: one table adds up, the other does not (200 + 150 is not 300). */
async function noteDocx(title: string) {
  const doc = new Document({
    sections: [
      {
        children: [
          new Paragraph(title),
          new Paragraph("Tableau des débits, niveau 1"),
          new Table({
            rows: [
              cellRow(["Local", "Débit soufflé"]),
              cellRow(["Bureau 1", "100 m3/h"]),
              cellRow(["Bureau 2", "150 m3/h"]),
              cellRow(["Total", "250 m3/h"]),
            ],
          }),
          new Paragraph("Tableau des débits, niveau 2"),
          new Table({
            rows: [
              cellRow(["Local", "Débit soufflé"]),
              cellRow(["Salle 1", "200 m3/h"]),
              cellRow(["Salle 2", "150 m3/h"]),
              cellRow(["Total", "300 m3/h"]),
            ],
          }),
          new Paragraph("Puissance de la batterie : 12 kW."),
        ],
      },
    ],
  });
  return new Uint8Array(await Packer.toBuffer(doc));
}

const stored = async (bytes: Uint8Array) => {
  const sha = createHash("sha256").update(bytes).digest("hex");
  const upload = await serviceClient()
    .storage.from("documents")
    .upload(`${t.projectId}/${sha}`, bytes, {
      contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    });
  if (upload.error && !/exists/i.test(upload.error.message)) throw upload.error;
  return sha;
};

/** The office adds a note (or another kind) with its file; the server reads it on arrival. */
async function addNote(
  code: string,
  kind: "calculation_note" | "drawing" | "datasheet" = "calculation_note",
  file?: { name: string; bytes: Uint8Array },
) {
  const bytes = file?.bytes ?? (await noteDocx(`Note ${code}`));
  const sha = await stored(bytes);
  await noteStored(t.office.db, t.projectId, sha);
  const added = await must(
    t.office.db
      .rpc("add_design_office_entry", {
        p_project_id: t.projectId,
        p_work_package_id: t.wp,
        p_code: code,
        p_title: `Note ${code}`,
        p_kind: kind,
        p_index: "A",
        p_file_name: file?.name ?? `${code}.docx`,
        p_sha256: sha,
        p_byte_size: bytes.length,
      })
      .single(),
  );
  if (!added.entry_id) throw new Error("code taken");
  return added.entry_id;
}

const officeFindings = async () =>
  must(t.office.db.rpc("design_office_findings", { p_project_id: t.projectId }));

const simulated = async () => new SimulatedModel();

beforeAll(async () => {
  vi.stubEnv("LLM_PROVIDER", "simulated");
  // The test advances the queue itself, one process: no run in the background.
  vi.stubEnv("AXR_ARRIVALS_IN_PROCESS", "off");
  const team = await registerTeam();
  const office = await newUser();
  const wp = await must(
    team.owner.db.rpc("create_work_package", {
      p_project_id: team.projectId,
      p_code: "CVC",
      p_name: "Lot CVC",
      p_trade: "hvac",
    }),
  );
  const party = await must(
    team.owner.db.rpc("create_party", { p_project_id: team.projectId, p_name: "BE Exemple" }),
  );
  await addExternal(team.owner.db, party, office.email, [wp]);
  t = { ...team, office, wp };
}, 120_000);

afterAll(() => {
  vi.unstubAllEnvs();
});

describe("analyses on arrival", () => {
  let entryId: string;
  beforeAll(async () => {
    entryId = await addNote("NDC-ARR-T1");
    // The reading, then the analyses without a model, within the deposit's request.
    await readDepositOnArrival(entryId, "A");
    // The model's runs, as the queue advances them.
    await advanceArrivals(20, undefined, simulated);
  }, 120_000);

  it("checks the note's tables on the values read: a possible gap with its passages, the office reads it", async () => {
    const mine = (await officeFindings()).filter((a) => a.entry_id === entryId);
    const tables = mine.find((a) => a.kind === "note_tables");
    expect(tables).toMatchObject({ state: "done", index_label: "A" });
    // Checks run and gaps found; never how many found none.
    expect(Object.keys(tables?.counts as object).sort()).toEqual(["checks", "gaps"]);
    const gaps = tables?.findings as {
      detail: { check: string };
      sources: { passage: string }[];
    }[];
    expect(gaps).toHaveLength(1);
    expect(gaps[0]?.detail.check).toBe("table_total");
    expect(gaps[0]?.sources.some((s) => s.passage.includes("300 m3/h"))).toBe(true);
    expect(JSON.stringify(gaps)).not.toMatch(/satisfied|violated|"state"/);
    // The model's inventory ran too, queued then advanced.
    expect(mine.find((a) => a.kind === "note_inventory")?.state).toBe("done");
  });

  it("writes as the analysis, never as a person: no author, no actor in the audit chain", async () => {
    const analyses = await must(
      t.owner.db.from("arrival_analysis").select("id, kind").eq("entry_id", entryId),
    );
    expect(analyses.map((a) => a.kind).sort()).toEqual(["note_inventory", "note_tables"]);
    const ids = analyses.map((a) => a.id);
    const examined = ownerSql(
      `select count(*) from public.note_examination where arrival_analysis_id in ('${ids.join("','")}') and author_id is null`,
    );
    expect(Number(examined)).toBeGreaterThan(0);
    const actors = ownerSql(
      `select count(*) from public.audit_event where table_name in ('arrival_finding', 'note_examination', 'note_item')
         and row_id in (select id::text from public.arrival_finding where analysis_id in ('${ids.join("','")}')
           union select id::text from public.note_examination where arrival_analysis_id in ('${ids.join("','")}'))
         and actor_id is not null`,
    );
    expect(Number(actors)).toBe(0);
  });

  it("shows the office the model's proposals as they came out, never our correction or decision", async () => {
    const document = await must(
      t.owner.db
        .from("document")
        .select("id")
        .eq("register_entry_id", entryId)
        .eq("type", "execution_document")
        .single(),
    );
    const proposed = await must(
      t.owner.db
        .from("note_item")
        .select("id, item_id, value, unit, arrival_analysis_id, author_id")
        .eq("document_id", document.id)
        .not("arrival_analysis_id", "is", null)
        .order("seq"),
    );
    // The simulated model proposes; whatever it proposed is the analysis's, with no author.
    expect(proposed.length).toBeGreaterThan(1);
    for (const p of proposed) expect(p.author_id).toBeNull();
    const [corrected, rejected] = proposed;
    if (!corrected || !rejected) throw new Error("two proposals expected");
    // One of ours corrects and validates one proposal, and rejects another.
    await must(
      t.checker.db.rpc("decide_note_item", {
        p_revises_id: corrected.id,
        p_status: "validated",
        p_value: `${corrected.value}1`,
      }),
    );
    await must(
      t.checker.db.rpc("decide_note_item", { p_revises_id: rejected.id, p_status: "rejected" }),
    );
    // And adds an item of its own.
    const fragment = await must(
      t.owner.db
        .from("fragment")
        .select("id")
        .eq("document_id", document.id)
        .like("text", "%12 kW%")
        .limit(1)
        .single(),
    );
    const mine = await must(
      t.checker.db.rpc("propose_note_item", {
        p_document_id: document.id,
        p_quantity: "Puissance batterie",
        p_value: "12",
        p_unit: "kW",
        p_inputs: [],
        p_fragment_id: fragment.id,
        p_passage: "12 kW",
      }),
    );
    const ours = await must(t.checker.db.rpc("note_items", { p_document_id: document.id }));
    expect(ours.find((i) => i.item_id === corrected.item_id)).toMatchObject({
      status: "validated",
      value: `${corrected.value}1`,
    });
    expect(ours.find((i) => i.item_id === rejected.item_id)?.state).toBe("rejected");
    const theirs = await must(t.office.db.rpc("note_items", { p_document_id: document.id }));
    for (const p of [corrected, rejected])
      expect(theirs.find((i) => i.item_id === p.item_id)).toMatchObject({
        status: "proposed",
        state: "proposed",
        value: p.value,
        outcome: null,
        decided_by: null,
        check_id: null,
        result_state: null,
        input_name: null,
      });
    // A line a person of ours wrote is not the office's to read.
    expect(theirs.some((i) => i.row_id === mine)).toBe(false);
    expect(theirs.every((i) => i.origin === "llm")).toBe(true);
    // Nor are our decisions, counted: its list counts what its items show it.
    const list = await must(t.office.db.rpc("note_list", { p_project_id: t.projectId }));
    expect(list.find((n) => n.document_id === document.id)).toMatchObject({
      checked: 0,
      reviewed: 0,
      not_applicable: 0,
      rejected: 0,
      pending: theirs.length,
      items: theirs.length,
    });
  });

  it("is read by the office only through its own function, and recorded by the server alone", async () => {
    for (const table of ["arrival_analysis", "arrival_attempt", "arrival_finding"] as const)
      expect(await must(t.office.db.from(table).select("id"))).toEqual([]);
    // Our accounts read the runs, not the office's function.
    expect(
      await must(t.owner.db.rpc("design_office_findings", { p_project_id: t.projectId })),
    ).toEqual([]);
    for (const db of [t.office.db, t.owner.db]) {
      expect((await db.rpc("claim_arrival_analysis", {})).error?.code).toBe("42501");
      expect(
        (
          await db.rpc("finish_arrival_analysis", {
            p_analysis_id: randomUUID(),
            p_token: randomUUID(),
            p_outcome: "done",
          })
        ).error?.code,
      ).toBe("42501");
    }
    expect((await t.owner.db.rpc("set_arrival_model_analyses", { p_on: false })).error?.code).toBe(
      "42501",
    );
  });
});

describe("the analyses of other kinds", () => {
  it("reads a drawing's tags with the project's pattern; without one there is nothing to read", async () => {
    const entryId = await addNote("PLAN-ARR-T5", "drawing", {
      name: "plan-reperes-cvc.pdf",
      bytes: fixtureBytes("plan-reperes-cvc.pdf"),
    });
    await readDepositOnArrival(entryId, "A");
    const tags = (await officeFindings()).find((a) => a.entry_id === entryId && a.kind === "tags");
    expect(tags?.state).toBe("not_applicable");
  }, 120_000);

  it("compares a datasheet with the validated requirements, queued with the model", async () => {
    const entryId = await addNote("FT-ARR-T6", "datasheet", {
      name: "datasheet-cta-01.docx",
      bytes: fixtureBytes("datasheet-cta-01.docx"),
    });
    await readDepositOnArrival(entryId, "A");
    const queued = (await officeFindings()).find(
      (a) => a.entry_id === entryId && a.kind === "datasheet_comparison",
    );
    // Not within the deposit's request: it waits for the queue.
    expect(queued?.state).toBe("running");
    await advanceArrivals(20, undefined, simulated);
    const compared = (await officeFindings()).find((a) => a.analysis_id === queued?.analysis_id);
    expect(compared?.state).toBe("done");
    // Only gaps and values to compare reach the office, never a row found within its bound.
    for (const d of (compared?.differences ?? []) as { flag: string }[])
      expect(["gap", "to_compare"]).toContain(d.flag);
    const comparison = await must(
      t.owner.db
        .from("datasheet_comparison")
        .select("author_id, arrival_analysis_id")
        .eq("arrival_analysis_id", queued?.analysis_id ?? "")
        .single(),
    );
    expect(comparison.author_id).toBeNull();
  }, 120_000);
});

describe("the queue", () => {
  it("resumes a run a stopped process left, once its lease expired", async () => {
    const entryId = await addNote("NDC-ARR-T2");
    await readDepositOnArrival(entryId, "A");
    const inventory = await must(
      t.owner.db
        .from("arrival_analysis")
        .select("id")
        .eq("entry_id", entryId)
        .eq("kind", "note_inventory")
        .single(),
    );
    // A process claimed the run and stopped: its lease ran out.
    ownerSql(
      `insert into public.arrival_attempt (project_id, analysis_id, entry_id, outcome, token, lease_until)
       select project_id, id, entry_id, 'started', gen_random_uuid(), now() - interval '1 minute'
       from public.arrival_analysis where id = '${inventory.id}'`,
    );
    await advanceArrivals(20, undefined, simulated);
    const attempts = await must(
      t.owner.db
        .from("arrival_attempt")
        .select("outcome, error_code")
        .eq("analysis_id", inventory.id)
        .order("seq"),
    );
    expect(attempts.map((a) => a.outcome)).toEqual(["started", "failed", "started", "done"]);
    expect(attempts[1]?.error_code).toBe("lease_expired");
  }, 120_000);

  it("waits past the monthly cap, and runs again when one of ours asks", async () => {
    const entryId = await addNote("NDC-ARR-T3");
    await readDepositOnArrival(entryId, "A");
    const capped = async () =>
      Object.assign(new SimulatedModel(), {
        proposeNoteItems: async () => {
          throw new CallCapError("cap", { cap: 1, used: 1, resetsOn: "2027-01-01" });
        },
      });
    await advanceArrivals(20, undefined, capped);
    const inventory = (await officeFindings()).find(
      (a) => a.entry_id === entryId && a.kind === "note_inventory",
    );
    expect(inventory?.state).toBe("waiting");
    // Not tried again at once, nor asked again by the office.
    expect(await advanceArrivals(20, undefined, simulated)).toBe(0);
    expect(
      (
        await t.office.db.rpc("request_arrival_analysis", {
          p_analysis_id: inventory?.analysis_id ?? "",
        })
      ).error?.code,
    ).toBe("AR287");
    await must(
      t.checker.db.rpc("request_arrival_analysis", { p_analysis_id: inventory?.analysis_id ?? "" }),
    );
    await advanceArrivals(20, undefined, simulated);
    expect(
      (await officeFindings()).find((a) => a.analysis_id === inventory?.analysis_id)?.state,
    ).toBe("done");
  }, 120_000);

  it("refuses a write from a process whose lease is not the run's latest", async () => {
    const entryId = await addNote("NDC-ARR-T4");
    // Read, not analysed yet: the runs wait in the queue.
    const service = serviceClient();
    await readDepositOnArrival(entryId, "A");
    const claimed = await service.rpc("claim_arrival_analysis", { p_seconds: 60 });
    expect(claimed.error).toBeNull();
    const run = claimed.data?.[0];
    if (!run) throw new Error("nothing claimed");
    const forged = await service.rpc("finish_arrival_analysis", {
      p_analysis_id: run.analysis_id,
      p_token: run.analysis_id,
      p_outcome: "done",
    });
    expect(forged.error?.code).toBe("AR286");
    // The run's own lease ends it.
    expect(
      (
        await service.rpc("finish_arrival_analysis", {
          p_analysis_id: run.analysis_id,
          p_token: run.token,
          p_outcome: "requeued",
        })
      ).error,
    ).toBeNull();
    // A second finish under the same token: its lease is no longer the latest attempt.
    expect(
      (
        await service.rpc("finish_arrival_analysis", {
          p_analysis_id: run.analysis_id,
          p_token: run.token,
          p_outcome: "done",
        })
      ).error?.code,
    ).toBe("AR286");
    await advanceArrivals(20, undefined, simulated);
  }, 120_000);

  it("takes up a superseded run again when its bytes are read again as the entry's latest", async () => {
    const entryId = await addNote("NDC-ARR-T5");
    await readDepositOnArrival(entryId, "A");
    const runs = await must(
      t.owner.db.from("arrival_analysis").select("id, kind").eq("entry_id", entryId),
    );
    const inventory = runs.find((r) => r.kind === "note_inventory");
    if (!inventory) throw new Error("no inventory run");
    // Another file became the entry's latest before the run went: it was left superseded.
    ownerSql(
      `insert into public.arrival_attempt (project_id, analysis_id, entry_id, outcome)
       select project_id, id, entry_id, 'superseded'
       from public.arrival_analysis where id = '${inventory.id}'`,
    );
    const latestOutcome = async (id: string) =>
      (
        await must(
          t.owner.db
            .from("arrival_attempt")
            .select("outcome")
            .eq("analysis_id", id)
            .order("seq", { ascending: false })
            .limit(1)
            .single(),
        )
      ).outcome;
    const before = new Map(
      await Promise.all(runs.map(async (r) => [r.id, await latestOutcome(r.id)] as const)),
    );
    // The same bytes read again: the document is the entry's latest once more.
    ownerSql(
      `insert into public.deposit_reading (project_id, entry_id, file_id, index_label, outcome,
         document_id, depositor_id)
       select project_id, entry_id, file_id, index_label, outcome, document_id, depositor_id
       from public.deposit_reading where entry_id = '${entryId}' and outcome = 'read'
       order by seq desc limit 1`,
    );
    expect(await latestOutcome(inventory.id)).toBe("requeued");
    // Only the superseded run is taken up again; the others keep their outcome.
    for (const r of runs.filter((r) => r.id !== inventory.id)) {
      expect(await latestOutcome(r.id)).toBe(before.get(r.id));
    }
    await advanceArrivals(20, undefined, simulated);
    expect(await latestOutcome(inventory.id)).toBe("done");
  }, 120_000);
});

describe("the entry's current document", () => {
  it("follows the order of the deposits, not the order the readings finished in", async () => {
    const entryId = await addNote("NDC-ORD-T1");
    await readDepositOnArrival(entryId, "A");
    // Returned by our checker, the office deposits index B, read on arrival: the current one.
    const returned = await event(t.checker.db, entryId, "verification_returned", {
      reason: "Totals to rework",
    });
    expect(returned.error).toBeNull();
    const bytes = await noteDocx("Note NDC-ORD-T1, index B");
    const sha = await stored(bytes);
    await noteStored(t.office.db, t.projectId, sha);
    const again = await t.office.db.rpc("deposit_index_file", {
      p_entry_id: entryId,
      p_index: "B",
      p_file_name: "NDC-ORD-T1-B.docx",
      p_sha256: sha,
      p_byte_size: bytes.length,
    });
    expect(again.error).toBeNull();
    await readDepositOnArrival(entryId, "B");
    const readings = await must(
      t.owner.db
        .from("deposit_reading")
        .select("file_id, document_id, outcome")
        .eq("entry_id", entryId)
        .eq("outcome", "read")
        .order("seq"),
    );
    expect(readings).toHaveLength(2);
    const [first, second] = readings;
    const superseded = (documentId: string | null | undefined) =>
      ownerSql(`select public.arrival_superseded('${entryId}', '${documentId}')`);
    expect(superseded(second?.document_id)).toBe("f");
    expect(superseded(first?.document_id)).toBe("t");
    const shown = async () =>
      (await officeFindings()).filter((a) => a.entry_id === entryId).map((a) => a.analysis_id);
    const before = await shown();
    expect(before.length).toBeGreaterThan(0);
    // The first file's reading recorded late (a recovered failure): the second stays current.
    ownerSql(
      `insert into public.deposit_reading (project_id, entry_id, file_id, index_label, outcome,
         document_id, depositor_id)
       select project_id, entry_id, file_id, index_label, outcome, document_id, depositor_id
       from public.deposit_reading where file_id = '${first?.file_id}' and outcome = 'read'`,
    );
    expect(superseded(second?.document_id)).toBe("f");
    expect(superseded(first?.document_id)).toBe("t");
    // The office still reads the second file's findings, and only them.
    expect((await shown()).sort()).toEqual(before.sort());
    // Its screen shows the latest deposited file's reading, not the one read last.
    const readingsShown = (
      await must(t.office.db.rpc("design_office_readings", { p_project_id: t.projectId }))
    ).filter((r) => r.entry_id === entryId);
    const latest = [...readingsShown].sort((a, b) => b.deposit_seq - a.deposit_seq)[0];
    expect(latest?.file_id).toBe(second?.file_id);
    expect([...readingsShown].sort((a, b) => b.read_at.localeCompare(a.read_at))[0]?.file_id).toBe(
      first?.file_id,
    );
  }, 120_000);
});

describe("what the office's analyses rest on", () => {
  it("compares a datasheet only with requirements on pieces the office reads", async () => {
    const piece = async (kind: "cctp" | "ccap", text: string) => {
      const sha = createHash("sha256").update(`${kind} ${randomUUID()}`).digest("hex");
      const id = await must(
        t.owner.db.rpc("import_specification", {
          p_project_id: t.projectId,
          p_file_name: `${kind}-arrival.pdf`,
          p_sha256: sha,
          p_storage_path: `${t.projectId}/${sha}`,
          p_piece_kind: kind,
          p_work_package_ids: [],
          p_fragments: [{ ordinal: 0, section_path: ["1 Objet"], article: "1", page: 1, text }],
        }),
      );
      // Linked to the office's package: a CCTP it then reads, a CCAP never.
      await ok(
        t.owner.db.rpc("link_document_work_package", {
          p_document_id: id,
          p_work_package_id: t.wp,
          p_confirm_external: true,
        }),
      );
      const fragment = await must(
        t.owner.db.from("fragment").select("id").eq("document_id", id).single(),
      );
      const proposed = await must(
        t.owner.db.rpc("propose_requirement", {
          p_fragment_id: fragment.id,
          p_text: text,
          p_passage: text,
          p_origin: "human",
          p_quantity_kind: "volume_flow",
          p_comparator: "ge",
          p_threshold: "500",
          p_unit: "m3/h",
        }),
      );
      const version = await must(
        t.owner.db.rpc("decide_requirement", {
          p_revises_id: proposed,
          p_status: "validated",
          p_text: text,
          p_passage: text,
          p_quantity_kind: "volume_flow",
          p_comparator: "ge",
          p_threshold: "500",
          p_unit: "m3/h",
        }),
      );
      return { id, version };
    };
    const cctp = await piece("cctp", "Débit soufflé minimal de la centrale : 500 m3/h.");
    const ccap = await piece("ccap", "Débit soufflé minimal exigé au marché : 500 m3/h.");
    // Another file than the earlier datasheet's: a project holds one document per content.
    const entryId = await addNote("FT-ARR-T8", "datasheet", {
      name: "datasheet-cir-01.docx",
      bytes: fixtureBytes("datasheet-cir-01.docx"),
    });
    await readDepositOnArrival(entryId, "A");
    const document = await must(
      t.owner.db
        .from("document")
        .select("id")
        .eq("register_entry_id", entryId)
        .eq("type", "execution_document")
        .single(),
    );
    const service = serviceClient();
    const [run] = await must(service.rpc("claim_arrival_analysis", { p_document_id: document.id }));
    if (run?.kind !== "datasheet_comparison") throw new Error("the datasheet's run");
    // The CCAP is never the office's to read: the comparison leaves it out...
    const readable = await must(
      service.rpc("arrival_readable_documents", {
        p_analysis_id: run.analysis_id,
        p_token: run.token,
        p_document_ids: [cctp.id, ccap.id],
      }),
    );
    expect(readable).toEqual([cctp.id]);
    // ...and the database refuses a row resting on it.
    const refused = await service.rpc("record_arrival_datasheet_comparison", {
      p_analysis_id: run.analysis_id,
      p_token: run.token,
      p_outcome: "compared",
      p_requirement_count: 1,
      p_removed: 0,
      p_model: "simulated",
      p_prompt_version: "test",
      p_rows: [{ kind: "gap", requirement_version_id: ccap.version }],
    });
    expect(refused.error?.code).toBe("AR288");
    const finished = await service.rpc("finish_arrival_analysis", {
      p_analysis_id: run.analysis_id,
      p_token: run.token,
      p_outcome: "requeued",
    });
    expect(finished.error).toBeNull();
  }, 120_000);
});

describe("the queue, once runs failed for good", () => {
  it("still claims a fresh run behind two hundred older runs that failed three times", async () => {
    const template = await must(
      t.owner.db
        .from("arrival_analysis")
        .select("entry_id, file_id, document_id")
        .eq("project_id", t.projectId)
        .limit(1)
        .single(),
    );
    // Two hundred older runs of copies of a document, each failed three times.
    ownerSql(`
      with copies as (
        insert into public.document
        select (jsonb_populate_record(null::public.document, to_jsonb(d) || jsonb_build_object(
          'id', gen_random_uuid(), 'sha256', x.sha, 'storage_path', d.project_id || '/' || x.sha))).*
        from public.document d,
          (select encode(sha256(random()::text::bytea), 'hex') as sha
           from generate_series(1, 200)) x
        where d.id = '${template.document_id}'
        returning id, project_id),
      runs as (
        insert into public.arrival_analysis (project_id, entry_id, file_id, document_id, kind,
          depositor_id, created_at)
        select c.project_id, '${template.entry_id}', '${template.file_id}', c.id, 'tags',
          '${t.office.userId}', now() - interval '1 day'
        from copies c
        returning id, project_id, entry_id)
      insert into public.arrival_attempt (project_id, analysis_id, entry_id, outcome, error_code,
        created_at)
      select r.project_id, r.id, r.entry_id, 'failed', 'test', now() - interval '1 day'
      from runs r, generate_series(1, 3)`);
    const entryId = await addNote("NDC-ARR-T9");
    await readDepositOnArrival(entryId, "A");
    await advanceArrivals(20, undefined, simulated);
    const inventory = (await officeFindings()).find(
      (a) => a.entry_id === entryId && a.kind === "note_inventory",
    );
    expect(inventory?.state).toBe("done");
  }, 120_000);
});
