// French full-text search that ignores accents, and question words that no longer rank passages
// (migration 20270211103100). Fabricated pieces.
import { beforeAll, describe, expect, it } from "vitest";
import { searchCandidates } from "@/lib/assessment/assess.server";
import { gatherQuestion } from "@/lib/assistant/assistant.server";
import { searchProjectWith } from "@/lib/search/screen.server";
import { type Db, newUser, storedAt } from "./helpers";

type Account = Awaited<ReturnType<typeof newUser>>;
let owner: Account;
let projectId: string;
const ids: Record<string, string> = {};

const must = <T>(r: { data: T; error: { message: string } | null }) => {
  if (r.error) throw new Error(r.error.message);
  return r.data as NonNullable<T>;
};

// The passage that answers holds each key word once; the others are long and full of "les" and
// of "informations", the words a question asked casually holds besides its key words.
const PASSAGES = {
  answer:
    "Les réseaux d'évacuation des condensats sont dimensionnés pour un débit de 0,5 l/min par unité intérieure.",
  noise1:
    "Les informations relatives aux essais, les procès-verbaux, les fiches techniques et les notices sont remises avec les plans et les notes dans les délais fixés.",
  noise2:
    "L'entreprise transmet les informations demandées, les plans, les schémas, les carnets de détails et les échantillons pour les visas.",
  noise3:
    "Les gaines, les grilles, les bouches et les registres sont repérés sur les plans avec les informations de l'équipement.",
  lostAccents: "Le reseau d'evacuation des eaux pluviales est en PVC.",
  suffixes: "La centrale est installée en toiture et équipée de filtres F7 sur la reprise.",
  safety: "Les tuyauteries de sécurité sont calorifugées sur toute leur longueur.",
  english: "The comment on the condensate drain is answered in the method statement.",
};

async function addPiece(db: Db, texts: string[], language: "french" | "english") {
  const document = must(
    await db.rpc("import_specification", {
      p_project_id: projectId,
      p_file_name: `cctp-accents-${language}.pdf`,
      ...storedAt(projectId),
      p_fragments: texts.map((text, ordinal) => ({
        ordinal,
        section_path: [`Section ${ordinal + 1}`],
        article: `${ordinal + 1}`,
        page: ordinal + 1,
        text,
      })),
      p_language: language,
    }),
  );
  return must(
    await db.from("fragment").select("id, text").eq("document_id", document).order("ordinal"),
  );
}

beforeAll(async () => {
  owner = await newUser();
  projectId = must(
    await owner.db.from("project").insert({ name: "Accent test" }).select().single(),
  ).id;
  const french = await addPiece(
    owner.db,
    [
      PASSAGES.answer,
      PASSAGES.noise1,
      PASSAGES.noise2,
      PASSAGES.noise3,
      PASSAGES.lostAccents,
      PASSAGES.suffixes,
      PASSAGES.safety,
    ],
    "french",
  );
  const english = await addPiece(owner.db, [PASSAGES.english], "english");
  for (const row of [...french, ...english]) {
    const key = Object.entries(PASSAGES).find(([, text]) => text === row.text)?.[0];
    if (key) ids[key] = row.id;
  }
}, 120_000);

const assistantIds = async (question: string) => {
  const g = await gatherQuestion(owner.db, {
    projectId,
    question,
    asOf: new Date().toISOString().slice(0, 10),
    filters: {},
    arms: [],
  });
  return (await g.search(question, 1, false)).map((r) => r.fragment_id);
};
const remarkIds = async (query: string) =>
  (await searchCandidates(owner.db, projectId, query, null, { arms: [] })).candidates.map(
    (c) => c.id,
  );
const screenIds = async (q: string) =>
  (await searchProjectWith(owner.db, projectId, { q }, { arms: [], mode: "full_text" })).hits.map(
    (h) => h.id,
  );

describe("accents", () => {
  it("finds an accented passage from a question typed without accents", async () => {
    const question = "quel sont les information de dimensionnement pour les evacuation";
    expect((await assistantIds(question))[0]).toBe(ids.answer);
    // A remark's candidates stem the query's lexemes a second time (`dimension` becomes `dimens`,
    // left as it is, see search_fragments): the passage is found by its other word.
    expect(await remarkIds(question)).toContain(ids.answer);
    expect(await screenIds("dimensionnement evacuation condensats")).toEqual([ids.answer]);
  });

  it("finds a passage whose accents were lost from a question written with them", async () => {
    expect(await screenIds("réseau d'évacuation pluviales")).toEqual([ids.lostAccents]);
    expect(await assistantIds("Quel est le matériau du réseau d'eaux pluviales ?")).toContain(
      ids.lostAccents,
    );
  });

  it("keeps finding a word whose stem drops an accented suffix", async () => {
    // Folding before the stemmer would read "installée" `installe`, apart from "installation".
    expect(await screenIds("installation équipement toiture")).toEqual([ids.suffixes]);
    // Typed without accents, the same words find the passage by their own stems.
    expect(await screenIds("installee equipee")).toEqual([ids.suffixes]);
    expect(await screenIds("securite calorifugees")).toEqual([ids.safety]);
    // A remark's candidates: the lexemes are not stemmed a second time.
    expect(await remarkIds("Calorifugeage des tuyauteries de sécurité ?")).toContain(ids.safety);
    expect(await remarkIds("securite")).toEqual([ids.safety]);
  });

  it("keeps the stop words of French, written with their accents", async () => {
    const words = must(
      await owner.db.rpc("search_words", { p_text: "Été même à où Évacuation cœur" }),
    );
    expect(words).toEqual(["coeur", "evacu"]);
  });
});

describe("question words", () => {
  it("are left out of the words of a French query", async () => {
    const french = must(
      await owner.db.rpc("search_words", {
        p_text: "Quelles sont les informations, pourquoi et quand, combien ?",
      }),
    );
    expect(french).toEqual(["inform"]);
  });

  it("are still read in an English piece by its own configuration", async () => {
    expect(await assistantIds("Which comment on the condensate drain?")).toContain(ids.english);
  });

  it("no longer rank the passages full of them first", async () => {
    // Before the fix, the three long passages came first: each holds "les" many times.
    const found = await assistantIds("Quelles sont les informations sur les évacuations ?");
    expect(found[0]).toBe(ids.answer);
  });

  it("leave a question made of them alone with nothing to find", async () => {
    expect(await assistantIds("Quels sont les ?")).toEqual([]);
  });
});
