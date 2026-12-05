// R22a: the suggestion code's rules that the bench does not vary (src/lib/links/suggest.ts).
import { describe, expect, it } from "vitest";
import {
  canonicalNumber,
  type SuggestInput,
  suggestLinks,
  valueWritten,
} from "@/lib/links/suggest";

const base = (): SuggestInput => ({
  entries: [
    { id: "n", code: "NDC-01", title: "Note", kind: "calculation_note" },
    { id: "f", code: "FT-01", title: "Fiche", kind: "datasheet" },
  ],
  documents: [
    {
      id: "dn",
      entryId: "n",
      language: "french",
      fragments: [{ id: "n1", page: 1, text: "Débit : 4 500 m³/h." }],
    },
    {
      id: "df",
      entryId: "f",
      language: "french",
      fragments: [{ id: "f1", page: 1, text: "Débit nominal 4 500 m³/h, 350 Pa." }],
    },
  ],
  items: [
    {
      documentId: "dn",
      quantity: "Débit",
      value: "4500",
      unit: "m³/h",
      inputs: [],
      fragmentId: "n1",
      passage: "Débit : 4 500 m³/h.",
    },
  ],
  pattern: null,
  drawings: [],
  tags: true,
  links: [],
  rejections: [],
});

describe("suggested links", () => {
  it("reads a number as R22 does: grouped, decimal comma, language, nothing before it", () => {
    expect(canonicalNumber("4 500,50")).toBe("4500.5");
    expect(valueWritten("Débit 4 500,0 m³/h", "french", "4500", "m3/h")).toHaveLength(1);
    expect(valueWritten("Airflow 2,300 m3/h", "english", "2300", "m3/h")).toEqual([]);
    expect(valueWritten("Débit 2 x 4500 m³/h", "french", "4500", "m3/h")).toEqual([]);
    expect(valueWritten("Débit -4500 m³/h", "french", "4500", "m3/h")).toEqual([]);
    expect(valueWritten("Longueur 4500 mm", "french", "4500", "m")).toEqual([]);
    expect(valueWritten("Débit 4500 m³/hab", "french", "4500", "m3/h")).toEqual([]);
  });

  it("brings a rejected suggestion back only with new evidence", () => {
    const input = base();
    expect(suggestLinks(input).suggestions).toHaveLength(1);
    input.rejections = [{ fromId: "n", toId: "f", evidence: ["value:4500 m3/h"] }];
    expect(suggestLinks(input).suggestions).toEqual([]);
    input.items.push({
      ...input.items[0],
      value: "350",
      unit: "Pa",
      passage: "Débit : 4 500 m³/h.",
    } as never);
    const [back] = suggestLinks(input).suggestions;
    expect(back?.evidence.map((e) => e.key)).toEqual(["value:350 pa"]);
  });

  it("drops a pair linked in either direction and never links an entry to itself", () => {
    const input = base();
    input.links = [{ fromId: "f", toId: "n" }];
    expect(suggestLinks(input).suggestions).toEqual([]);
    const self = base();
    self.documents[0]?.fragments.push({
      id: "n2",
      page: 1,
      text: "La note NDC-01 et la fiche FT-01.",
    });
    const keys = suggestLinks(self).suggestions.flatMap((s) => [s.fromId + s.toId]);
    expect(keys).not.toContain("nn");
  });

  it("cites a title with either apostrophe, and a code only on its own", () => {
    const input = base();
    input.entries[1] = {
      id: "f",
      code: "FT-01",
      title: "Fiche technique de l'unité extérieure",
      kind: "datasheet",
    };
    input.items = [];
    input.documents[0] = {
      id: "dn",
      entryId: "n",
      language: "french",
      fragments: [
        { id: "n1", page: 2, text: "Voir la fiche technique de l’unité extérieure, et FT-012." },
      ],
    };
    const [s] = suggestLinks(input).suggestions;
    expect(s?.evidence.map((e) => e.key)).toEqual([
      "reference:Fiche technique de l'unité extérieure",
    ]);
  });

  it("says the tag source is off without a pattern, a reading or a tag read", () => {
    const pattern = {
      prefixes: ["CTA"],
      separators: ["-"],
      digitsMin: 2,
      digitsMax: 2,
      suffixLetters: 0,
    };
    const drawing = { entryId: "f", documentId: "df", occurrences: null };
    expect(suggestLinks(base()).tagSource.state).toBe("noPattern");
    expect(suggestLinks({ ...base(), pattern, drawings: [drawing] }).tagSource.state).toBe(
      "notRead",
    );
    expect(
      suggestLinks({ ...base(), pattern, drawings: [{ ...drawing, occurrences: [] }] }).tagSource
        .state,
    ).toBe("noTags");
    expect(suggestLinks({ ...base(), tags: false }).tagSource.state).toBe("switchedOff");
  });
});
