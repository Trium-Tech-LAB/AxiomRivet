import { describe, expect, expectTypeOf, it } from "vitest";
import { catalogs } from "@/i18n";
import { bannedVerdictWords, findBannedWords } from "@/i18n/banned-words";
import { buildPrompt, SYSTEM_PROMPT } from "@/lib/assessment/prompt";
import type { Database } from "@/lib/database.types";
import { OPENAI_SCHEMA_INSTRUCTION, requirementProposalSchema, schemaInstruction } from "@/lib/llm";
import { buildRequirementPrompt } from "@/lib/requirements/prompt";

/** Every string of a catalog, with its dotted key. */
function leaves(node: unknown, prefix = ""): [string, string][] {
  return Object.entries(node as Record<string, unknown>).flatMap(([k, v]) =>
    typeof v === "string"
      ? [[`${prefix}${k}`, v] as [string, string]]
      : leaves(v, `${prefix}${k}.`),
  );
}

describe("invariant 1: no banned verdict word in what the tool writes", () => {
  it.each(Object.entries(catalogs))(
    "has none in any screen or export label of %s",
    (_locale, catalog) => {
      const found = leaves(catalog).filter(([, text]) => findBannedWords(text).length > 0);
      expect(found).toEqual([]);
    },
  );

  it("has none in the prompts and schema instructions sent to the model", () => {
    const texts = [
      SYSTEM_PROMPT,
      buildPrompt("Commentaire", []).system,
      buildRequirementPrompt({
        text: "Fragment",
        article: "2.1",
        sectionPath: [],
        pieceKind: "cctp",
      }).system,
      buildRequirementPrompt({
        text: "Fragment",
        article: "2.1",
        sectionPath: [],
        pieceKind: "cctp",
      }).user,
      OPENAI_SCHEMA_INSTRUCTION,
      schemaInstruction(requirementProposalSchema),
    ];
    for (const text of texts) expect(findBannedWords(text)).toEqual([]);
  });

  it("states satisfied or violated only as the result of one check (the v2 exception)", () => {
    for (const catalog of Object.values(catalogs)) {
      const states = leaves(catalog).filter(([key]) => /(^|\.)(satisfied|violated)$/.test(key));
      expect(states.map(([key]) => key).sort()).toEqual([
        "checks.states.satisfied",
        "checks.states.violated",
      ]);
    }
  });

  // R16: a piece or a comment may be English or French whatever the interface locale, so every
  // text the tool produces is checked against the words of both languages.
  it.each([
    ["The air handling unit complies with article 3.2 of the CCTP.", "complies"],
    ["The fans conform to the datasheet.", "conform"],
    ["The supply duct is compliant.", "compliant"],
    ["The installation is conforme to the CCTP.", "conforme"],
    ["Le registre est compliant avec la note.", "compliant"],
  ])("flags %j whatever the language of the text", (text, word) => {
    expect(findBannedWords(text)).toContain(word);
  });

  it("keeps the banned lists in force for every locale", () => {
    for (const locale of Object.keys(catalogs))
      expect(bannedVerdictWords[locale as "en"].length).toBeGreaterThan(0);
  });
});

describe("no result aggregated into a statement on a document, a revision or a project", () => {
  type Tables = Database["public"]["Tables"];
  type Functions = Database["public"]["Functions"];
  type ResultWords = "state" | "result" | "verdict" | "assurance" | "status";

  it("gives no project, document, deliverable or revision row a result, a state or an assurance", () => {
    // Checked by the compiler (pnpm check): each Extract must be empty.
    expectTypeOf<Extract<keyof Tables["project"]["Row"], ResultWords>>().toEqualTypeOf<never>();
    expectTypeOf<Extract<keyof Tables["document"]["Row"], ResultWords>>().toEqualTypeOf<never>();
    expectTypeOf<Extract<keyof Tables["deliverable"]["Row"], ResultWords>>().toEqualTypeOf<never>();
    expectTypeOf<Extract<keyof Tables["revision"]["Row"], ResultWords>>().toEqualTypeOf<never>();
    expectTypeOf<
      Extract<keyof Tables["revision_transition"]["Row"], ResultWords>
    >().toEqualTypeOf<never>();
    // A check result always names its check.
    expectTypeOf<Tables["check_result"]["Row"]["check_id"]>().toEqualTypeOf<string>();
  });

  it("returns states from the database only keyed by one check", () => {
    type AsOfRow = Functions["checks_as_of"]["Returns"][number];
    expectTypeOf<AsOfRow["check_id"]>().not.toBeNever();
    type Item = Functions["dashboard_items"]["Returns"][number];
    expectTypeOf<Item["item_id"]>().not.toBeNever();
    // No function of the schema computes a state per project, document, deliverable or revision.
    expectTypeOf<
      Extract<
        keyof Functions,
        `${"project" | "document" | "deliverable" | "revision"}_${ResultWords}`
      >
    >().toEqualTypeOf<never>();
  });

  it("counts dashboard rows; it never turns them into a share or a score", () => {
    type Count = Functions["dashboard_counts"]["Returns"][number];
    expectTypeOf<keyof Count>().toEqualTypeOf<"metric" | "key" | "count">();
  });
});
