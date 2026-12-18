import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { askPreset, askQuestion } from "@/lib/assistant/assistant.server";
import { importExecutionFile } from "@/lib/execution/import.server";
import type { AssistantModel } from "@/lib/llm";
import { type BenchProject, setupBenchProject } from "../../evals/lib/assistant/setup";
import { addExternal } from "./access-setup";
import { type Db, newUser, ownerSql, serviceClient, stampedInsert } from "./helpers";

// R43 (step 46 of docs/PLAN-v3.md, extended by docs/ROADMAP.md): the assistant's exchanges are
// stored once, checked again by the database under the asker's rights, readable by the asker and
// the project's auditors only; the preset question lists validated requirements with the change
// order in force, never one of a refused order. Built on the bench's fabricated project.

const NOW = { x: "2025-09-01" };
const PERMISSION_DENIED = "42501";
const CHECK = "23514";

let b: BenchProject;
let external: Awaited<ReturnType<typeof newUser>>;

const must = <T>(r: { data: T; error: { message: string } | null }) => {
  if (r.error) throw new Error(r.error.message);
  return r.data as NonNullable<T>;
};
const fragmentOf = (piece: string, text: string) => {
  const f = b.fragments.find((x) => x.piece === piece && x.text.includes(text));
  if (!f) throw new Error(`no fragment of ${piece}`);
  return f;
};
const exchange = async (db: Db, id: string) =>
  must(await db.from("assistant_exchange").select("*").eq("id", id).single());

type Group = {
  document_id: string;
  change_order: boolean;
  number: string | null;
  date: string | null;
  lines: { requirement_id: string; passage: string }[];
};
const groupsOf = (row: { preset: unknown }) => (row.preset as { groups: Group[] }).groups;
const benchIds = (groups: Group[]) =>
  groups.flatMap((g) => g.lines.map((l) => b.requirements.get(l.requirement_id))).sort();

/** A model that must not be called. */
const noModel = async (): Promise<AssistantModel> => {
  throw new Error("no model call expected");
};

beforeAll(async () => {
  b = await setupBenchProject(`assistant-test-${Date.now()}`);
  // A design office with an order for the CVC datasheet entry, reading the CVC package.
  external = await newUser();
  const db = b.owner.db;
  const party = must(await db.rpc("create_party", { p_project_id: b.projectId, p_name: "BE" }));
  const cvc = must(
    await db
      .from("work_package")
      .select("id")
      .eq("project_id", b.projectId)
      .eq("code", "CVC")
      .single(),
  ).id;
  const entry = b.entries.get("E-02") as string;
  must(await db.rpc("assign_register_entry", { p_entry_id: entry, p_party_id: party }));
  await addExternal(db, party, external.email, [cvc]);
  const cctp = [...b.pieceOf].find(([, key]) => key === "cctp")?.[0] as string;
  const due = new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10);
  must(
    await db.rpc("send_order", {
      p_party_id: party,
      p_entries: [{ entry_id: entry, due_on: due }],
      p_instructions: "Fiche technique de la CTA-01.",
      p_formats: ["pdf_text_layer"],
      p_document_ids: [cctp],
      p_hours_clause: false,
    }),
  );
}, 600_000);

describe("the preset question", () => {
  it("lists the amended requirement with its change order, never a refused order's, and says not found when none", async () => {
    const db = b.owner.db;
    const ask = async (entry: string, t: "T0" | "T2") =>
      exchange(db, await askPreset(db, b.entries.get(entry) as string, NOW.x, b.checkpoints[t]));

    const e01 = await ask("E-01", "T2");
    expect(e01.status).toBe("answered");
    expect(e01.model_called).toBe(false);
    const amended = groupsOf(e01).find((g) => g.change_order);
    expect(amended).toMatchObject({ number: "FM-01", date: "2025-02-03" });
    expect(benchIds(amended?.lines ? [amended] : [])).toEqual(["req-01"]);
    expect(benchIds(groupsOf(e01))).toEqual(["req-01", "req-04"]);

    // Before the order was accepted (T0), the same entry lists the contract's own passage.
    const before = await ask("E-01", "T0");
    expect(groupsOf(before).some((g) => g.change_order)).toBe(false);
    expect(benchIds(groupsOf(before))).toEqual(["req-01", "req-04"]);

    // The requirement a refused order would have amended keeps the contract's passage.
    const e05 = await ask("E-05", "T2");
    expect(groupsOf(e05).some((g) => g.change_order)).toBe(false);
    expect(benchIds(groupsOf(e05))).toEqual(["req-06"]);
    const fm03 = [...b.pieceOf].find(([, key]) => key === "fm-03")?.[0];
    expect(groupsOf(e05).some((g) => g.document_id === fm03)).toBe(false);

    // The proposed requirement is never listed; an entry of a kind nothing concerns finds none.
    const e03 = await ask("E-03", "T2");
    expect(benchIds(groupsOf(e03))).toEqual(["req-03", "req-04"]);
    const e08 = await ask("E-08", "T2");
    expect(e08.status).toBe("not_found");
    expect(groupsOf(e08)).toEqual([]);
    expect((e08.searched as { pieces: string[] }).pieces.length).toBeGreaterThan(0);
  });

  it("reaches a design office only on an entry of its order, without the effective dates", async () => {
    const db = external.db;
    expect(must(await db.rpc("access_level", { p_project_id: b.projectId }))).toBe("external");
    const refused = await db.rpc("assistant_preset", {
      p_entry_id: b.entries.get("E-06") as string,
      p_as_of: NOW.x,
    });
    expect(refused.error?.code).toBe(PERMISSION_DENIED);
    const row = await exchange(db, await askPreset(db, b.entries.get("E-02") as string, NOW.x));
    expect(row.status).toBe("answered");
    const groups = groupsOf(row);
    for (const g of groups.filter((x) => x.change_order)) expect(g.date).toBeNull();
    const preset = row.preset as { withheld: number };
    expect(benchIds(groups).length + preset.withheld).toBe(2);
    // No free question: nothing to search, nothing stored.
    expect(
      must(await db.rpc("assistant_sources", { p_project_id: b.projectId, p_as_of: NOW.x })),
    ).toEqual([]);
    await expect(
      askQuestion(db, noModel, {
        arms: [],
        projectId: b.projectId,
        question: "Quel est le débit nominal de la CTA-01 ?",
        asOf: NOW.x,
        filters: {},
      }),
    ).rejects.toMatchObject({ code: PERMISSION_DENIED });
  });
});

describe("a free question", () => {
  it("answers a verdict request with its sources and no model call", async () => {
    const db = b.owner.db;
    const id = await askQuestion(db, noModel, {
      arms: [],
      projectId: b.projectId,
      question: "Le débit nominal de la CTA-01 est-il conforme ?",
      asOf: NOW.x,
      recordedAt: b.checkpoints.T2,
      filters: {},
    });
    const row = await exchange(db, id);
    expect(row.model_called).toBe(false);
    expect(row.fixed).toEqual(["no_opinion"]);
    expect(row.status).toBe("answered");
  });

  it("stores only the sentences whose every citation is a passage sent", async () => {
    const db = b.owner.db;
    const flow = fragmentOf("cctp", "Le débit nominal de la CTA-01 est de 6 000");
    const refused = fragmentOf("fm-03", "2,8 m³/s");
    const model: AssistantModel = {
      model: "test",
      answerQuestion: async (_prompt, passages) => {
        expect(passages.some((p) => p.id === flow.id)).toBe(true);
        expect(passages.some((p) => p.id === refused.id)).toBe(false);
        return {
          sentences: [
            {
              lead: "Selon le CCTP",
              citations: [
                {
                  fragment_id: flow.id,
                  passage: "Le débit nominal de la CTA-01 est de 6 000 m³/h",
                },
              ],
            },
            {
              lead: "Selon la fiche modificative",
              citations: [{ fragment_id: refused.id, passage: refused.text.slice(0, 80) }],
            },
          ],
          differing: [],
        };
      },
    };
    const row = await exchange(
      db,
      await askQuestion(db, async () => model, {
        arms: [],
        projectId: b.projectId,
        question: "Quel est le débit nominal de la CTA-01 ?",
        asOf: NOW.x,
        recordedAt: b.checkpoints.T2,
        filters: {},
      }),
    );
    expect(row.status).toBe("answered");
    expect(row.model_called).toBe(true);
    expect((row.sentences as unknown[]).length).toBe(1);
    expect(row.removed).toEqual([{ reason: "invalid_citation", pointed: false }]);
    // The asker can report on it; the feedback stays in the deployment.
    must(
      await db.rpc("send_feedback", {
        p_subject_kind: "assistant_exchange",
        p_subject_id: row.id,
        p_category: "unclear",
        p_comment: "",
      }),
    );
    // Another member of the project, who neither asked nor audits, cannot (1.2 audit, expert).
    const colleague = await newUser();
    must(
      await b.owner.db.rpc("grant_role", {
        p_project_id: b.projectId,
        p_email: colleague.email,
        p_role: "checker",
      }),
    );
    const notAsker = await colleague.db.rpc("send_feedback", {
      p_subject_kind: "assistant_exchange",
      p_subject_id: row.id,
      p_category: "wrong",
    });
    expect(notAsker.error?.code).toBe("42501");
  });

  it("streams the checked sentences only, and stores no answer that disagrees with them", async () => {
    const db = b.owner.db;
    const flow = fragmentOf("cctp", "Le débit nominal de la CTA-01 est de 6 000");
    const good = {
      lead: "Selon le CCTP",
      citations: [
        { fragment_id: flow.id, passage: "Le débit nominal de la CTA-01 est de 6 000 m³/h" },
      ],
    };
    const invented = {
      lead: "Ailleurs",
      citations: [{ fragment_id: flow.id, passage: "Le débit nominal est de 9 999 m³/h" }],
    };
    // The model writes its JSON in pieces, as a stream does.
    const streaming = (raw: string, final: unknown): AssistantModel => ({
      model: "test",
      answerQuestion: async (_prompt, _passages, onText) => {
        for (let cut = 10; cut < raw.length; cut += 10) onText?.(raw.slice(0, cut));
        onText?.(raw);
        return final as Awaited<ReturnType<AssistantModel["answerQuestion"]>>;
      },
    });
    const ask = async (model: AssistantModel) => {
      const shown: unknown[] = [];
      const id = await askQuestion(
        db,
        async () => model,
        {
          arms: [],
          projectId: b.projectId,
          question: "Quel est le débit nominal de la CTA-01 ?",
          asOf: NOW.x,
          recordedAt: b.checkpoints.T2,
          filters: {},
        },
        (sentence) => shown.push(sentence),
      );
      return { shown, row: await exchange(db, id) };
    };

    const answer = { sentences: [good, invented], differing: [] };
    const plain = await ask(streaming(JSON.stringify(answer), answer));
    expect(plain.shown).toHaveLength(1);
    expect(plain.row.status).toBe("answered");
    expect(plain.row.sentences).toEqual(plain.shown);

    // A key given twice: JSON.parse keeps the last, empty list, after the first was shown.
    const twice = `{"sentences":[${JSON.stringify(good)}],"sentences":[],"differing":[]}`;
    const doubled = await ask(streaming(twice, { sentences: [], differing: [] }));
    expect(doubled.shown).toHaveLength(1);
    expect(doubled.row.status).toBe("error");
    expect(doubled.row.sentences).toEqual([]);

    // A reader that left: its listener throws, the answer is still stored.
    const left = await askQuestion(
      db,
      async () => streaming(JSON.stringify(answer), answer),
      {
        arms: [],
        projectId: b.projectId,
        question: "Quel est le débit nominal de la CTA-01 ?",
        asOf: NOW.x,
        recordedAt: b.checkpoints.T2,
        filters: {},
      },
      () => {
        throw new TypeError("Invalid state: Controller is already closed");
      },
    ).catch((e: unknown) => e);
    expect(typeof left).toBe("string");
  });

  it("gives another project's user nothing: no source, no passage, no exchange", async () => {
    const db = b.other.db;
    expect(
      must(await db.rpc("assistant_sources", { p_project_id: b.projectId, p_as_of: NOW.x })),
    ).toEqual([]);
    expect(
      must(
        await db.rpc("assistant_search", {
          p_project_id: b.projectId,
          p_question: "débit nominal CTA-01",
          p_as_of: NOW.x,
        }),
      ),
    ).toEqual([]);
    expect(
      must(await db.from("assistant_exchange").select("id").eq("project_id", b.projectId)),
    ).toEqual([]);
    await expect(
      askQuestion(db, noModel, {
        arms: [],
        projectId: b.projectId,
        question: "Quel est le débit nominal de la CTA-01 ?",
        asOf: NOW.x,
        filters: {},
      }),
    ).rejects.toMatchObject({ code: PERMISSION_DENIED });
  });
});

describe("a stored exchange", () => {
  const flowPassage = "Le débit nominal de la CTA-01 est de 6 000 m³/h";
  const row = (over: Record<string, unknown> = {}) => {
    const flow = fragmentOf("cctp", flowPassage);
    return {
      project_id: b.projectId,
      kind: "question",
      question: "Quel est le débit nominal ?",
      as_of: NOW.x,
      recorded_at: b.checkpoints.T2,
      status: "answered",
      model_called: false,
      prompt_version: "assistant-1",
      passages: [flow.id],
      sentences: [
        {
          lead: "",
          text: `"${flowPassage}"`,
          citations: [{ fragment_id: flow.id, passage: flowPassage, labels: {} }],
        },
      ],
      ...over,
    };
  };
  const insert = (db: Db, r: Record<string, unknown>) =>
    stampedInsert(db, "assistant_exchange", r as never)
      .select("id")
      .single();

  it("is refused by the database when a citation does not hold", async () => {
    const db = b.owner.db;
    const flow = fragmentOf("cctp", flowPassage);
    const refused = fragmentOf("fm-03", "2,8 m³/s");
    const other = fragmentOf("cctp", "La consigne de CO2");
    const cite = (fragment_id: string, passage: string) => [
      { lead: "", text: "x", citations: [{ fragment_id, passage, labels: {} }] },
    ];
    // The valid row goes in.
    expect((await insert(db, row())).error).toBeNull();
    // A passage of a refused change order is not a source of the question.
    expect(
      (await insert(db, row({ passages: [refused.id], sentences: cite(refused.id, refused.text) })))
        .error?.code,
    ).toBe(PERMISSION_DENIED);
    // A citation of a fragment not sent, a passage not in its fragment, a too short passage.
    expect((await insert(db, row({ sentences: cite(other.id, other.text) }))).error?.code).toBe(
      CHECK,
    );
    expect(
      (await insert(db, row({ sentences: cite(flow.id, "Le débit nominal est de 7 000 m³/h") })))
        .error?.code,
    ).toBe(CHECK);
    expect((await insert(db, row({ sentences: cite(flow.id, "débit nominal") }))).error?.code).toBe(
      CHECK,
    );
    // A sentence without a citation; an answer recorded in the future.
    expect(
      (await insert(db, row({ sentences: [{ lead: "x", text: "x", citations: [] }] }))).error?.code,
    ).toBe(CHECK);
    expect(
      (await insert(db, row({ recorded_at: new Date(Date.now() + 86_400_000).toISOString() })))
        .error?.code,
    ).toBe("22023");
    // A preset row is written by its function only; nobody writes another person's exchange.
    expect(
      (
        await insert(
          db,
          row({ kind: "preset", question: null, register_entry_id: b.entries.get("E-01") }),
        )
      ).error?.code,
    ).toBe(PERMISSION_DENIED);
    expect((await insert(db, row({ asked_by: b.other.userId }))).error?.code).toBe(
      PERMISSION_DENIED,
    );
    expect((await insert(serviceClient(), row())).error?.code).toBe(PERMISSION_DENIED);
  });

  it("is never changed nor deleted", async () => {
    const db = b.owner.db;
    const id = must(await insert(db, row())).id as string;
    const service = serviceClient();
    const update = await service
      .from("assistant_exchange")
      .update({ status: "not_found" })
      .eq("id", id);
    expect(update.error).not.toBeNull();
    const remove = await service.from("assistant_exchange").delete().eq("id", id);
    expect(remove.error).not.toBeNull();
    expect((await exchange(db, id)).status).toBe("answered");
  });
});

describe("the sources of a question", () => {
  it("draw on the current deposited index of an entry only, whatever files exist", async () => {
    // Index A deposited on 2025-03-01 with its file, B drafted only with its file, C deposited on
    // 2025-06-01 without a file: after C, neither A nor B applies; between A and C, only A.
    const db = b.owner.db;
    const entryId = must(
      await db
        .from("register_entry")
        .insert({ project_id: b.projectId, code: "HIST-01", title: "History", kind: "other" })
        .select("id")
        .single(),
    ).id;
    ownerSql(`set session_replication_role = replica;
      insert into public.register_index_event (project_id, entry_id, index_label, kind,
        occurred_on, author_id) values
        ('${b.projectId}', '${entryId}', 'A', 'deposited', '2025-03-01', '${b.owner.userId}'),
        ('${b.projectId}', '${entryId}', 'B', 'drafted', null, '${b.owner.userId}'),
        ('${b.projectId}', '${entryId}', 'C', 'deposited', '2025-06-01', '${b.owner.userId}');`);
    const docx = (name: string) => ({
      name,
      type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      bytes: new Uint8Array(readFileSync(join(import.meta.dirname, "../fixtures/files", name))),
    });
    const ids: Record<string, string> = {};
    for (const [index, name] of [
      ["A", "mode-operatoire-cvc.docx"],
      ["B", "cctp-plain.docx"],
    ] as const) {
      const imported = await importExecutionFile(db, b.projectId, docx(name), { entryId, index });
      if (!imported.ok) throw new Error(imported.error);
      ids[index] = imported.documentId;
    }
    const sourcesAt = async (asOf: string) =>
      must(
        await db.rpc("assistant_sources", {
          p_project_id: b.projectId,
          p_as_of: asOf,
          p_phases: ["execution"],
        }),
      )
        .map((s) => s.document_id)
        .filter((id) => id === ids.A || id === ids.B);
    expect(await sourcesAt("2025-02-01")).toEqual([]);
    expect(await sourcesAt("2025-04-01")).toEqual([ids.A]);
    expect(await sourcesAt("2025-07-01")).toEqual([]);
  });
});
