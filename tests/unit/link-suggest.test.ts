// R22a: the suggestion code's rules that the bench does not vary (src/lib/links/suggest.ts).
import { describe, expect, it } from "vitest";
import {
  canonicalNumber,
  MAX_EVIDENCE,
  MAX_LISTINGS,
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
    // Any space groups ("4 500" with a figure space or a tab), never leaving "500" on its own.
    for (const space of ["\u2007", "\t", "\u2009"]) {
      expect(valueWritten(`Débit 4${space}500 m³/h`, "french", "500", "m3/h")).toEqual([]);
      expect(valueWritten(`Débit 4${space}500 m³/h`, "french", "4500", "m3/h")).toHaveLength(1);
    }
    // Any dash is a sign; a bound, in either language, changes what the value states.
    for (const before of [
      "\u2011",
      "\u2012",
      "\u2014",
      "\ufe63",
      "\uff0d",
      "jusqu’à ",
      "jusqu'a ",
      "maximum ",
      "Minimum ",
      "up to ",
      "*",
    ])
      expect(valueWritten(`Débit ${before}4500 m³/h`, "french", "4500", "m3/h"), before).toEqual(
        [],
      );
    // What lies far before a value is not read as bearing on it.
    expect(
      valueWritten(`Débit - ${"x".repeat(30)} 4500 m³/h`, "french", "4500", "m3/h"),
    ).toHaveLength(1);
  });

  it("drops a value written on many datasheets or schedules", () => {
    const input = base();
    input.items[0] = { ...input.items[0], value: "350", unit: "Pa" } as never;
    expect(suggestLinks(input).suggestions).toHaveLength(1);
    for (let i = 0; i < MAX_LISTINGS; i++) {
      input.entries.push({ id: `g${i}`, code: `FT-0${i + 2}`, title: "Fiche", kind: "datasheet" });
      input.documents.push({
        id: `dg${i}`,
        entryId: `g${i}`,
        language: "french",
        fragments: [{ id: `g${i}1`, page: 1, text: "Pression 350 Pa." }],
      });
    }
    expect(suggestLinks(input).suggestions).toEqual([]);
  });

  it("shows at most MAX_EVIDENCE pieces of evidence, the rest coming back once those are rejected", () => {
    const input = base();
    const values = Array.from({ length: MAX_EVIDENCE + 10 }, (_, i) => `${1001 + i}`);
    input.documents[1] = {
      id: "df",
      entryId: "f",
      language: "french",
      fragments: [{ id: "f1", page: 1, text: values.map((v) => `${v} m³/h`).join(" ; ") }],
    };
    input.items = values.map((value) => ({ ...input.items[0], value }) as never);
    const [s] = suggestLinks(input).suggestions;
    expect(s?.evidence).toHaveLength(MAX_EVIDENCE);
    input.rejections = [{ fromId: "n", toId: "f", evidence: s?.evidence.map((e) => e.key) ?? [] }];
    expect(suggestLinks(input).suggestions[0]?.evidence).toHaveLength(10);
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
    for (const text of ["Voir FT-01/B.", "Voir FT-01,5."]) {
      input.documents[0] = {
        ...input.documents[0],
        fragments: [{ id: "n1", page: 1, text }],
      } as never;
      expect(suggestLinks(input).suggestions, text).toEqual([]);
    }
  });

  it("cites a title only where no longer title, nor the document's own, holds it", () => {
    const input = base();
    input.items = [];
    input.entries = [
      {
        id: "n",
        code: "NDC-01",
        title: "Note de calcul du désenfumage du hall",
        kind: "calculation_note",
      },
      { id: "a", code: "PLN-01", title: "Plan du désenfumage du hall", kind: "drawing" },
      {
        id: "b",
        code: "PLN-02",
        title: "Plan du désenfumage du hall et des escaliers",
        kind: "drawing",
      },
      { id: "c", code: "NDC-02", title: "Note de calcul du désenfumage", kind: "calculation_note" },
    ];
    input.documents = [
      {
        id: "dn",
        entryId: "n",
        language: "french",
        fragments: [
          { id: "n1", page: 1, text: "Note de calcul du désenfumage du hall" },
          { id: "n2", page: 1, text: "Voir le plan du désenfumage du hall et des escaliers." },
        ],
      },
    ];
    const pairs = (focus?: string) =>
      suggestLinks({ ...input, focus }).suggestions.map((s) => `${s.fromId}>${s.toId}`);
    expect(pairs()).toEqual(["n>b"]);
    expect(pairs("a")).toEqual([]);
    expect(pairs("c")).toEqual([]);
    expect(pairs("b")).toEqual(["n>b"]);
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
