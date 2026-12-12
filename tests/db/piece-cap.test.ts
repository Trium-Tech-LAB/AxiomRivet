// The search option `piece_cap` (migrations 20270211101200 and 20270211101300, evals/RETRIEVAL.md
// section 12): with it, the assistant's search without the questions per passage sends at most
// five of its eight passages from one piece while another piece has a passage to send; without
// it, the search is unchanged. The arms are passed by the test, never read from the deployment's
// switches, so this file runs beside the others. Fabricated pieces.
import { beforeAll, describe, expect, it } from "vitest";
import { gatherQuestion } from "@/lib/assistant/assistant.server";
import type { SearchArm } from "@/lib/search/arms";
import { digest, newUser } from "./helpers";

type Account = Awaited<ReturnType<typeof newUser>>;
let owner: Account;

const must = <T>(r: { data: T; error: { message: string } | null }) => {
  if (r.error) throw new Error(r.error.message);
  return r.data as NonNullable<T>;
};

const QUERY = "Quelle teinte pour les grilles du hall d'accueil ?";

async function project(name: string) {
  return must(await owner.db.from("project").insert({ name }).select().single()).id;
}

/** One piece of the project, one fragment per text, article `i + 1` for the i-th text. */
async function pieceOf(projectId: string, kind: "cctp" | "ccap", texts: string[]) {
  const sha = digest();
  const path = `${projectId}/${sha}`;
  const upload = await owner.db.storage
    .from("documents")
    .upload(path, new Blob([`fabricated ${kind}`]), { contentType: "application/pdf" });
  if (upload.error) throw upload.error;
  return must(
    await owner.db.rpc("import_specification", {
      p_project_id: projectId,
      p_file_name: `${kind}-${sha.slice(0, 6)}.pdf`,
      p_sha256: sha,
      p_storage_path: path,
      p_piece_kind: kind,
      p_work_package_ids: [],
      p_fragments: texts.map((text, i) => ({
        ordinal: i,
        section_path: [`${i + 1} Article ${i + 1}`],
        article: `${i + 1}`,
        page: 1,
        text,
      })),
    }),
  );
}

async function sent(projectId: string, arms: SearchArm[]) {
  const g = await gatherQuestion(owner.db, {
    projectId,
    question: QUERY,
    asOf: new Date().toISOString().slice(0, 10),
    filters: {},
    arms,
  });
  return g.search(QUERY, 1, false);
}

beforeAll(async () => {
  owner = await newUser();
});

describe("the search option piece_cap", () => {
  it("sends the other piece's passage beside a long piece, and changes nothing when off", async () => {
    const p = await project("Piece cap option");
    // A long piece whose nine passages each hold four words of the question; a short piece whose
    // one passage holds one: by text alone the long piece fills the eight places.
    const long = Array.from(
      { length: 9 },
      (_, i) => `La teinte des grilles du hall d'accueil ${i + 1} est fixée au plan.`,
    );
    const minute = "Le maître d'oeuvre retient finalement une teinte grise.";
    const longDoc = await pieceOf(p, "cctp", long);
    const shortDoc = await pieceOf(p, "ccap", [minute]);

    const off = await sent(p, []);
    expect(off).toHaveLength(8);
    expect(off.every((r) => r.document_id === longDoc)).toBe(true);
    // Another option does not move it either.
    expect((await sent(p, ["glossary"])).map((r) => r.fragment_id)).toEqual(
      off.map((r) => r.fragment_id),
    );

    const on = await sent(p, ["piece_cap"]);
    expect(on).toHaveLength(8);
    expect(on.filter((r) => r.document_id === shortDoc).map((r) => r.text)).toEqual([minute]);
    // The long piece fills the places left once every other piece's passage is in.
    expect(on.filter((r) => r.document_id === longDoc)).toHaveLength(7);
  });

  it("keeps the article a sent passage quotes when the cap gives up a place", async () => {
    const p = await project("Piece cap option, quoted");
    // Piece A: seven passages with four words of the question, and an exception that quotes the
    // fifth, added beside it. Piece B: three passages with two words.
    const a = [1, 2, 3, 4, 5, 6, 7].map(
      (i) => `La teinte des grilles du hall d'accueil ${i} est fixée au plan.`,
    );
    const exception = "Par dérogation à l'article 5, le local de stockage reste sans traitement.";
    const b = [1, 2, 3].map((i) => `Le hall d'accueil du bâtiment ${i} est vitré sur rue.`);
    const docA = await pieceOf(p, "cctp", [...a, exception]);
    const docB = await pieceOf(p, "ccap", b);

    const off = await sent(p, []);
    expect(off.filter((r) => r.document_id === docB)).toHaveLength(0);

    const on = await sent(p, ["piece_cap"]);
    const texts = on.map((r) => r.text);
    expect(on).toHaveLength(8);
    expect(texts).toContain(exception);
    expect(texts).toContain(a[4]);
    expect(on.filter((r) => r.document_id === docA)).toHaveLength(5);
    expect(on.filter((r) => r.document_id === docB)).toHaveLength(3);
  });

  it("leaves the search by coverage as it was", async () => {
    const p = await project("Piece cap option, coverage");
    const long = Array.from(
      { length: 9 },
      (_, i) => `La teinte des grilles du hall d'accueil ${i + 1} est fixée au plan.`,
    );
    await pieceOf(p, "cctp", long);
    await pieceOf(p, "ccap", ["Le maître d'oeuvre retient finalement une teinte grise."]);
    const byCoverage = async (arms: SearchArm[]) => {
      const g = await gatherQuestion(owner.db, {
        projectId: p,
        question: QUERY,
        asOf: new Date().toISOString().slice(0, 10),
        filters: {},
        arms,
      });
      return (await g.search(QUERY, 1, true)).map((r) => r.fragment_id);
    };
    expect(await byCoverage(["piece_cap"])).toEqual(await byCoverage([]));
  });
});
