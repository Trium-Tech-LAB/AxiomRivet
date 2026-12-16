import { createHash, randomUUID } from "node:crypto";
import { Document, Packer, Paragraph, Table, TableCell, TableRow } from "docx";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { CallCapError, SimulatedModel } from "@/lib/llm";
import { readDepositOnArrival } from "@/lib/office/arrival.server";
import { advanceArrivals } from "@/lib/office/arrival-queue.server";
import { addExternal } from "./access-setup";
import { fixtureBytes } from "./deposit-setup";
import { newUser, ownerSql, serviceClient } from "./helpers";
import { must, registerTeam } from "./register-setup";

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
    const proposed = await must(
      t.owner.db
        .from("note_item")
        .select("id, item_id, value, arrival_analysis_id, author_id")
        .not("arrival_analysis_id", "is", null),
    );
    // The simulated model proposes; whatever it proposed is the analysis's, with no author.
    for (const p of proposed) expect(p.author_id).toBeNull();
    const document = await must(
      t.owner.db
        .from("document")
        .select("id")
        .eq("register_entry_id", entryId)
        .eq("type", "execution_document")
        .single(),
    );
    const fragment = await must(
      t.owner.db
        .from("fragment")
        .select("id, text")
        .eq("document_id", document.id)
        .like("text", "%12 kW%")
        .limit(1)
        .single(),
    );
    // A person of ours proposes an item, then corrects and validates it.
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
    await must(
      t.checker.db.rpc("decide_note_item", {
        p_revises_id: mine,
        p_status: "validated",
        p_value: "13",
      }),
    );
    const item = await must(t.owner.db.from("note_item").select("item_id").eq("id", mine).single());
    const ours = await must(t.checker.db.rpc("note_items", { p_document_id: document.id }));
    expect(ours.find((i) => i.item_id === item.item_id)).toMatchObject({
      status: "validated",
      value: "13",
    });
    const theirs = await must(t.office.db.rpc("note_items", { p_document_id: document.id }));
    expect(theirs.find((i) => i.item_id === item.item_id)).toMatchObject({
      status: "proposed",
      value: "12",
      decided_by: null,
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
});
