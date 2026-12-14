// The measurement with a person's own questions (evals/QUESTIONS.md), on a fabricated project:
// the sheet is read, each location found, the screen run in both modes and the assistant's
// retrieval, as the owner through a read-only client, with frozen variants. Needs Qdrant; the
// model is replaced by a hashed bag of words (search-helpers.ts). Reads the deployment's search
// switches, so this file runs by itself (vitest.config.ts).
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import ExcelJS from "exceljs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "@/lib/database.types";
import { mintDigestToken, readOnlyFetch } from "@/lib/digest/token.server";
import type { QuestionModel, ReformulationModel } from "@/lib/llm";
import { searchArmsInForce } from "@/lib/search/arms.server";
import { collectionFor, indexDocument } from "@/lib/search/index.server";
import { Qdrant } from "@/lib/search/qdrant.server";
import { supabasePublishableKey, supabaseUrl } from "@/lib/supabase-config";
import {
  machineResolved,
  missingPassages,
  writeMachineSet,
} from "../../evals/lib/questions-machine";
import {
  formatFigures,
  indexStatus,
  MEASURE_READS,
  measureQuestions,
  readQuestionSheet,
  resolveItems,
  writeVariants,
} from "../../evals/lib/questions-measure";
import { type Db, newUser, ownerSql, serviceClient, storedAt } from "./helpers";
import { hashEmbedder } from "./search-helpers";

const embedder = hashEmbedder(64, randomUUID().slice(0, 8));
const qdrant = new Qdrant();
const deps = { qdrant, embedder: async () => embedder };

let owner: Awaited<ReturnType<typeof newUser>>;
let projectId: string;
let reader: Db;
const FILE = "cctp-ventilation.pdf";

const PASSAGES = [
  {
    article: "4.2",
    page: 3,
    text: "Les gaines de soufflage sont en acier galvanisé, classe d'étanchéité B.",
  },
  {
    article: "4.2.1",
    page: 3,
    text: "Les registres coupe-feu sont posés à chaque traversée de paroi.",
  },
  {
    article: "5.1",
    page: 7,
    text: "Le débit d'air neuf des salles de réunion est de 30 m3/h par personne.",
  },
  {
    article: "6.3",
    page: 9,
    text: "La centrale de traitement d'air est arrêtée en période estivale.",
  },
];

/** A sheet as the template lays it out (questions-recherche.xlsx): A to R, the example on row 2. */
async function sheet(rows: (string | number | null)[][]): Promise<Buffer> {
  const book = new ExcelJS.Workbook();
  const ws = book.addWorksheet("Questions");
  ws.addRow(["N°", "Question", "Mots"]);
  ws.addRow(["ex", "Exemple inventé", "exemple", "EXEMPLE.pdf", 12]);
  for (const r of rows) ws.addRow(r);
  return Buffer.from(await book.xlsx.writeBuffer());
}

beforeAll(async () => {
  owner = await newUser();
  const project = await owner.db.from("project").insert({ name: "Questions" }).select().single();
  if (project.error) throw project.error;
  projectId = project.data.id;
  const document = await owner.db.rpc("import_specification", {
    p_project_id: projectId,
    p_file_name: FILE,
    ...storedAt(projectId),
    p_piece_kind: "cctp",
    p_fragments: PASSAGES.map((p, ordinal) => ({
      ordinal,
      section_path: [`Article ${p.article}`],
      article: p.article,
      page: p.page,
      // Long enough to be drawn for the machine set (MIN_CHARS).
      text: `${p.text} Mise en œuvre suivant les prescriptions du fabricant.`,
    })),
  });
  if (document.error) throw document.error;
  await indexDocument(owner.db, document.data, deps);
  const secret = ownerSql("select current_setting('app.settings.jwt_secret')");
  reader = createClient<Database>(supabaseUrl, supabasePublishableKey, {
    accessToken: async () => mintDigestToken(secret, owner.userId),
    global: { fetch: readOnlyFetch(fetch, MEASURE_READS, "measure") },
  });
});

afterAll(async () => {
  const collection = collectionFor(embedder);
  if (await qdrant.exists(collection)) await qdrant.drop(collection);
});

describe("the person's sheet", () => {
  it("reads questions, skips the example and empty rows, lists incomplete rows", async () => {
    const { items, rejects } = await readQuestionSheet(
      await sheet([
        [1, "Quel débit d'air neuf en réunion ?", "air neuf réunion", FILE, 7],
        [2, "", "gaines", FILE, 3],
        [3, "Question sans mots", "", FILE, 3],
        [4, "Question sans endroit", "mots"],
        [5, "Page sans fichier", "mots", "", 3],
        [6, "Feuille sans ligne", "mots", "dpgf.xlsx", null, null, "Lot 1"],
        [7],
        [
          8,
          "Deux endroits",
          "registres",
          FILE,
          null,
          "Art. 4.2",
          null,
          null,
          "cctp-ventilation",
          3,
        ],
      ]),
    );
    expect(items.map((i) => i.row)).toEqual([3, 10]);
    expect(items[1]?.locations).toEqual([
      { file: FILE, page: null, article: "Art. 4.2", sheet: null, row: null },
      { file: "cctp-ventilation", page: 3, article: null, sheet: null, row: null },
    ]);
    expect(rejects).toEqual([
      { row: 4, reason: "no_question" },
      { row: 5, reason: "no_keywords" },
      { row: 6, reason: "no_location" },
      { row: 7, reason: "location_incomplete" },
      { row: 8, reason: "location_incomplete" },
    ]);
  });

  it("finds each location by file, page or article (sub-articles included), and lists the others", async () => {
    const { items } = await readQuestionSheet(
      await sheet([
        [1, "q1", "k1", FILE, 7],
        [2, "q2", "k2", "CCTP-VENTILATION", null, "article 4.2"],
        [3, "q3", "k3", "autre.pdf", 7],
        [4, "q4", "k4", FILE, 99],
      ]),
    );
    const found = await resolveItems(reader, projectId, items);
    expect(found.documents).toBe(1);
    expect(found.resolved.map((r) => [r.item.row, r.expected.size, r.contract])).toEqual([
      [3, 1, true],
      [4, 2, true],
    ]);
    expect(found.unresolved).toEqual([
      { row: 5, location: 1, reason: "file" },
      { row: 6, location: 1, reason: "place" },
    ]);
  });
});

describe("the read-only client", () => {
  it("refuses a write and any function outside its list before it leaves", async () => {
    const insert = await reader.from("project").insert({ name: "no" });
    expect(insert.error?.message).toContain("measure: refused POST /rest/v1/project");
    const rpc = await reader.rpc("set_search_arm", {
      p_arm: "glossary",
      p_enabled: false,
      p_operator_name: "x",
    });
    expect(rpc.error?.message).toContain("measure: refused POST /rest/v1/rpc/set_search_arm");
  });
});

describe("the measurement", () => {
  it("pairs both modes per question, replays frozen variants and prints counts only", async () => {
    const { items } = await readQuestionSheet(
      await sheet([
        // Every word is in a passage: full text finds it.
        [1, "Quel débit d'air neuf pour les salles de réunion ?", "débit air neuf", FILE, 7],
        // "inox" is in no passage: full text finds nothing, the vectors may.
        [2, "Les gaines sont-elles en inox ?", "gaines soufflage inox", FILE, null, "4.2"],
        [3, "Quand la CTA est-elle arrêtée ?", "centrale arrêtée été", FILE, 9],
      ]),
    );
    const found = await resolveItems(reader, projectId, items);
    expect(found.unresolved).toEqual([]);
    expect(await indexStatus(serviceClient(), projectId, deps)).toEqual({
      fragments: PASSAGES.length,
      points: PASSAGES.length,
    });

    const calls: string[] = [];
    const model: ReformulationModel = {
      model: "fabricated-reformulation",
      reformulate: async (_prompt, question) => {
        calls.push(question);
        return { variants: [`${question} variante`] };
      },
    };
    const first = await writeVariants(async () => model, items, null, 6);
    expect(first.planned).toBe(6);
    // Nothing is rewritten: a second pass plans no call.
    const again = await writeVariants(async () => model, items, first.stored, 0);
    expect(again.planned).toBe(0);
    expect(calls).toHaveLength(6);
    await expect(
      writeVariants(
        async () => model,
        [...items, { ...items[0], keywords: "new", row: 99 } as never],
        first.stored,
        0,
      ),
    ).rejects.toThrow("exceed --max-calls 0");

    const figures = await measureQuestions(reader, projectId, found.resolved, first.stored, {
      deps,
    });
    expect(calls).toHaveLength(6);
    expect(figures.arms).toEqual(await searchArmsInForce(reader));
    expect(figures.items).toBe(3);
    expect(figures.repeatIdentical).toEqual({ fullText: 3, hybrid: 3 });
    const c = figures.screen.cells;
    expect(c.both + c.fullTextOnly + c.hybridOnly + c.neither).toBe(3);
    expect(c.both + c.fullTextOnly).toBeGreaterThanOrEqual(1);
    expect(figures.assistant.configs.map((x) => x.name)[0]).toBe("none");
    const report = formatFigures(figures).join("\n");
    for (const forbidden of [
      FILE,
      "inox",
      "gaines",
      "réunion",
      "variante",
      ...PASSAGES.map((p) => p.text),
    ])
      expect(report).not.toContain(forbidden);
    expect(report).toMatch(/decision: (passes|blocked|inconclusive|no_room)/);
  });

  it("never freezes a failed reformulation: written again, and refused until it is", async () => {
    const { items } = await readQuestionSheet(await sheet([[1, "q", "débit", FILE, 7]]));
    const found = await resolveItems(reader, projectId, items);
    const failing: ReformulationModel = {
      model: "fabricated-reformulation",
      reformulate: async () => {
        throw new Error("rate limited");
      },
    };
    const failed = await writeVariants(async () => failing, items, null, 2);
    expect(failed.failed).toBe(2);
    await expect(
      measureQuestions(reader, projectId, found.resolved, failed.stored, { deps }),
    ).rejects.toThrow("2 texts have no variants written");
    const working: ReformulationModel = {
      model: "fabricated-reformulation",
      reformulate: async () => ({ variants: [] }),
    };
    const again = await writeVariants(async () => working, items, failed.stored, 2);
    expect(again.planned).toBe(2);
    const figures = await measureQuestions(reader, projectId, found.resolved, again.stored, {
      deps,
    });
    expect(figures.items).toBe(1);
  });

  it("refuses without variants while the reformulation is on", async () => {
    // On by default since 1.11 (migration of the search switches).
    expect(await searchArmsInForce(reader)).toContain("reformulation");
    const { items } = await readQuestionSheet(await sheet([[1, "q", "débit", FILE, 7]]));
    const found = await resolveItems(reader, projectId, items);
    await expect(
      measureQuestions(reader, projectId, found.resolved, null, { deps }),
    ).rejects.toThrow("run the variants phase first");
  });
});

describe("the machine-written set", () => {
  it("asks the model once per batch of drawn passages, keeps the first question, measures it", async () => {
    const prompts: string[] = [];
    const model: QuestionModel = {
      model: "fabricated-questions",
      writeQuestions: async (prompt, list) => {
        prompts.push(prompt.user);
        return {
          items: list.map((p) => ({
            index: p.index,
            // The second passage gets none: it is counted, never replaced.
            questions: p.index === 2 ? [] : [`Question ${p.index} sur les gaines ?`, "Autre ?"],
          })),
        };
      },
    };
    await expect(writeMachineSet(reader, projectId, model, 0)).rejects.toThrow(
      "exceed --max-calls 0",
    );
    const set = await writeMachineSet(reader, projectId, model, 1);
    expect(prompts).toHaveLength(1);
    expect(set.drawn).toBe(PASSAGES.length);
    expect(set.without_question).toBe(1);
    expect(set.items).toHaveLength(PASSAGES.length - 1);
    expect(set.items[0]?.question).toBe("Question 1 sur les gaines ?");
    expect(set.items[0]?.keywords).toBe("question gaines");

    const resolved = machineResolved(set);
    const variants = await writeVariants(
      async () => ({
        model: "fabricated-reformulation",
        reformulate: async () => ({ variants: [] }),
      }),
      resolved.map((r) => r.item),
      null,
      20,
    );
    const figures = await measureQuestions(reader, projectId, resolved, variants.stored, { deps });
    expect(figures.items).toBe(PASSAGES.length - 1);
    expect(figures.repeatIdentical).toEqual({ fullText: 3, hybrid: 3 });
    expect(await missingPassages(reader, projectId, set)).toBe(0);
    const stale = { ...set, items: [...set.items, { ...set.items[0], fragment: randomUUID() }] };
    expect(await missingPassages(reader, projectId, stale as typeof set)).toBe(1);
  });
});
