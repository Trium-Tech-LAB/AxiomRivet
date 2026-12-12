// R118 (migration 20270211100500_search_ties.sql): a remark's candidates break ties between equal
// ranks by the document imported first, never by a random id, so two builds of the same project
// keep the same passages at the limit.
import { describe, expect, it } from "vitest";
import { newUser, storedAt } from "./helpers";

const TEXT = "Le registre coupe-feu est en acier galvanisé.";

describe("search_fragments ties", () => {
  it("keeps the passage of the earlier imported document, in every build", async () => {
    const { db } = await newUser();
    for (let build = 0; build < 4; build++) {
      const project = await db
        .from("project")
        .insert({ name: `Ties ${build}` })
        .select()
        .single();
      if (project.error) throw project.error;
      const documents: string[] = [];
      for (const name of ["first.pdf", "second.pdf"]) {
        const document = await db.rpc("import_specification", {
          p_project_id: project.data.id,
          p_file_name: name,
          ...storedAt(project.data.id),
          p_piece_kind: "cctp",
          p_fragments: [{ ordinal: 0, section_path: ["1"], article: "1", page: 1, text: TEXT }],
        });
        if (document.error) throw document.error;
        documents.push(document.data);
      }
      const hits = await db.rpc("search_fragments", {
        p_project_id: project.data.id,
        p_query: "registre coupe-feu",
        p_limit: 1,
      });
      if (hits.error) throw hits.error;
      const first = await db
        .from("fragment")
        .select("id")
        .eq("document_id", documents[0] ?? "");
      if (first.error) throw first.error;
      expect(hits.data.map((h) => h.id)).toEqual([first.data[0]?.id]);
    }
  });
});
