import { describe, expect, it } from "vitest";
import type { Candidate } from "@/lib/datasheet/compare";
import type { DatasheetInput } from "@/lib/datasheet/values";
import type { DatasheetModel, DatasheetProposal, Prompt } from "@/lib/llm";
import { AMOUNT_MASK, holdsAmount, maskForReading } from "@/lib/tender/amounts";
import { TenderTextWithheld } from "@/lib/tender/kinds";
import {
  compareQuote,
  pricedReferenceState,
  proposeQuoteDetail,
  quoteFireSafety,
  shownQuotePassage,
  textNamesTag,
} from "@/lib/tender/quotes";
import { buildQuotePrompt } from "@/lib/tender/quotes-prompt";
import { DS_PIECES } from "../fixtures/datasheets";

// R91, the pure side: what the rules propose for a quote, the quote as it is handed to a model
// (without its amounts) and what of the answer is kept. Fabricated text only.

const textOf = (key: string) =>
  (DS_PIECES.find((p) => p.key === key)?.sections ?? []).flatMap((s) => s.body).join("\n");

describe("a tag of the equipment list in a quote's text", () => {
  it("is found with any separator, and not inside a longer code", () => {
    const text = "Centrale CTA 01 et ventilateur VEX-02, hors XCTA-01 et CTA-012.";
    expect(textNamesTag(text, "CTA-01")).toBe(true);
    expect(textNamesTag(text, "VEX02")).toBe(true);
    expect(textNamesTag("Référence XCTA-01 et CTA-012 seulement.", "CTA-01")).toBe(false);
    expect(textNamesTag("Voir CTA‑01.", "CTA-01")).toBe(true);
    expect(textNamesTag(text, "not a tag")).toBe(false);
  });
});

describe("what the rules propose for a quote", () => {
  it("reads the reference, the date and a validity written as a duration (French)", () => {
    expect(proposeQuoteDetail(textOf("dv-cta-01"), "french")).toEqual({
      supplierReference: "FAB-DV-2041",
      quotedOn: "2026-03-12",
      validUntil: "2026-06-10",
    });
  });

  it("reads a validity written as a day (English)", () => {
    expect(proposeQuoteDetail(textOf("dv-ved-01"), "english")).toEqual({
      supplierReference: "FAB-Q-0778",
      quotedOn: "2026-04-03",
      validUntil: "2026-06-30",
    });
  });

  it("proposes nothing it would have to guess", () => {
    expect(proposeQuoteDetail("Devis de ventilation pour le lot CVC.", "french")).toEqual({
      supplierReference: null,
      quotedOn: null,
      validUntil: null,
    });
    // A numeric date an English piece could mean two ways, a day the calendar does not have,
    // and a duration with no date to count from.
    expect(proposeQuoteDetail("Quote Q-123 dated 03/04/2026.", "english").quotedOn).toBeNull();
    expect(proposeQuoteDetail("Quote Q-123 dated 13/04/2026.", "english").quotedOn).toBe(
      "2026-04-13",
    );
    expect(proposeQuoteDetail("Devis D-77 du 31/02/2026.", "french").quotedOn).toBeNull();
    expect(proposeQuoteDetail("Offre valable 3 mois.", "french").validUntil).toBeNull();
    expect(
      proposeQuoteDetail("Devis D-77 du 30/11/2026, offre valable 3 mois.", "french").validUntil,
    ).toBe("2027-02-28");
    // A validity before the quote's own day is a misreading.
    expect(
      proposeQuoteDetail("Devis D-77 du 12/03/2026, valable jusqu'au 01/01/2026.", "french")
        .validUntil,
    ).toBeNull();
  });

  it("never proposes an amount as a reference", () => {
    for (const text of ["Devis 12 500 € HT du 12/03/2026.", "Offre : 4500EUR, date 12/03/2026"]) {
      const { supplierReference } = proposeQuoteDetail(text, "french");
      expect(supplierReference === null || !holdsAmount(supplierReference)).toBe(true);
    }
  });
});

describe("the reference of the model priced", () => {
  it("is looked for in what was submitted, whatever its separators", () => {
    expect(pricedReferenceState("AF-3000", ["Fiche technique AF 3000, centrale double flux"])).toBe(
      "written",
    );
    expect(pricedReferenceState("AF-3000", ["Centrale double flux BX-250"])).toBe("not_written");
    expect(pricedReferenceState("A1", ["Centrale A1"])).toBe("unread");
    expect(pricedReferenceState("AF-3000", [])).toBe("unread");
  });
});

describe("a quote handed to be read", () => {
  it("holds no amount the rule recognises, and gives each range back in its own words", () => {
    const line =
      "Centrale double flux, quantité 1, prix unitaire 18 450,00 € HT, débit 2 900 m³/h.";
    const read = maskForReading(line);
    expect(read.text).toBe(
      `Centrale double flux, quantité 1, prix unitaire ${AMOUNT_MASK} HT, débit 2 900 m³/h.`,
    );
    expect(holdsAmount(read.text)).toBe(false);
    const back = (masked: string) => {
      const at = read.text.indexOf(masked);
      return line.slice(...read.span(at, at + masked.length));
    };
    expect(back(read.text)).toBe(line);
    expect(back("débit 2 900 m³/h.")).toBe("débit 2 900 m³/h.");
    // A range cut inside the mask takes the whole amount: never part of one.
    expect(back(`prix unitaire ${AMOUNT_MASK.slice(0, 1)}`)).toBe("prix unitaire 18 450,00 €");
    expect(back(`${AMOUNT_MASK.slice(1)} HT, débit`)).toBe("18 450,00 € HT, débit");
    expect(back("prix unitaire ")).toBe("prix unitaire ");
    // A text with no amount is handed as it is.
    expect(maskForReading("Débit 2 900 m³/h.").text).toBe("Débit 2 900 m³/h.");
  });

  it("masks amounts written in full-width, superscript or another script's digits", () => {
    const fullWidth = "prix \uff11\uff12 \uff15\uff10\uff10 € HT";
    const superscript = "Prix \u00b9\u00b2\u2075\u2070 €";
    const arabicIndic = "prix \u0661\u0662\u0665\u0660 €";
    const mathBold = "prix \u{1d7cf}\u{1d7d0} €";
    for (const text of [fullWidth, superscript, arabicIndic, mathBold]) {
      const read = maskForReading(text);
      expect(read.text).not.toMatch(/\p{Nd}/u);
      expect(read.text).toContain(AMOUNT_MASK);
      expect(text.slice(...read.span(0, read.text.length))).toBe(text);
    }
  });

  it("masks an amount split between two fragments on both sides", () => {
    const first = maskForReading("Centrale double flux, prix unitaire 18 450", {
      after: "\n€ HT, débit 2 900 m³/h.",
    });
    const second = maskForReading("€ HT, débit 2 900 m³/h.", {
      before: "Centrale double flux, prix unitaire 18 450\n",
    });
    expect(first.text).toBe(`Centrale double flux, prix unitaire ${AMOUNT_MASK}`);
    expect(second.text).toBe(`${AMOUNT_MASK} HT, débit 2 900 m³/h.`);
  });
});

const requirement = (over: Partial<Candidate> = {}): Candidate => ({
  requirementId: "req-1",
  versionId: "ver-1",
  text: "Le débit d'air neuf de la centrale est d'au moins 3 200 m³/h.",
  passage: "Le débit d'air neuf de la centrale est d'au moins 3 200 m³/h.",
  quantity: {
    kind: "volume_flow",
    comparator: "ge",
    threshold: "3 200",
    unit: "m³/h",
    tolerance: null,
  },
  ...over,
});
const FRAGMENT =
  "2 Centrale CTA-01\nCentrale double flux, prix unitaire 18 450,00 € HT, débit d'air neuf soufflé : 2 900 m³/h.\nPression disponible de la centrale chiffrée : 320 Pa.";
const prompt = (input: DatasheetInput) => buildQuotePrompt(input, { tenderModel: true });

function reader(rows: (input: DatasheetInput) => DatasheetProposal["rows"]) {
  const seen: { prompt: Prompt; input: DatasheetInput }[] = [];
  const model: DatasheetModel = {
    model: "scripted",
    async compareDatasheet(p, input) {
      seen.push({ prompt: p, input });
      return { rows: rows(input) };
    },
  };
  return { model, seen };
}

describe("the comparison of a quote", () => {
  it("sends no amount, and keeps a passage in the fragment's own words", async () => {
    const { model, seen } = reader((input) => [
      {
        characteristic: {
          fragment_id: "f1",
          passage: input.fragments[0]?.text.split("\n")[1] ?? "",
          value: "2 900",
          unit: "m³/h",
        },
        requirement: { requirement_id: "r1", passage: requirement().passage },
      },
    ]);
    const result = await compareQuote(
      model,
      {
        language: "french",
        fragments: [{ id: "frag", text: FRAGMENT }],
        requirements: [requirement()],
        fireSafety: false,
      },
      prompt,
    );
    expect(seen).toHaveLength(1);
    expect(seen[0]?.prompt.user).not.toContain("18 450");
    expect(seen[0]?.prompt.user).toContain(AMOUNT_MASK);
    expect(holdsAmount(seen[0]?.prompt.user ?? "")).toBe(false);
    expect(holdsAmount(JSON.stringify(seen[0]?.input))).toBe(false);
    expect(result.outcome).toBe("compared");
    expect(result.rows).toHaveLength(1);
    const row = result.rows[0];
    // The stored passage is the fragment's own text, amount included: exact (invariant 2).
    expect(row?.characteristic?.passage).toBe(FRAGMENT.split("\n")[1]);
    expect(FRAGMENT).toContain(row?.characteristic?.passage ?? "?");
    expect(row?.flag).toBe("gap");
    // And what a screen shows of it holds no amount.
    const shown = shownQuotePassage(FRAGMENT, row?.characteristic?.passage ?? "");
    expect(shown).toContain(AMOUNT_MASK);
    expect(holdsAmount(shown)).toBe(false);
  });

  it("never keeps an amount as a value, whatever unit a model gives it", async () => {
    const { model } = reader(() =>
      ["€", "EUR", "HT", "W", "Pa", "m³/h", "h"].map((unit) => ({
        characteristic: {
          fragment_id: "f1",
          passage: FRAGMENT.split("\n")[1] ?? "",
          value: "18 450,00",
          unit,
        },
        requirement: null,
      })),
    );
    const result = await compareQuote(
      model,
      {
        language: "french",
        fragments: [{ id: "frag", text: FRAGMENT }],
        requirements: [requirement()],
        fireSafety: false,
      },
      prompt,
    );
    // The passage is written with its amount, which the model was not handed: no citation holds.
    expect(result.rows).toEqual([]);
    expect(result.outcome).toBe("nothing_found");
    expect(result.removed).toBe(7);
  });

  it("keeps no value within its bound on a fire safety quote: possible gaps only", async () => {
    const within = requirement({
      quantity: {
        kind: "volume_flow",
        comparator: "ge",
        threshold: "2 000",
        unit: "m³/h",
        tolerance: null,
      },
    });
    const rows = (input: DatasheetInput): DatasheetProposal["rows"] => [
      {
        characteristic: {
          fragment_id: "f1",
          passage: input.fragments[0]?.text.split("\n")[1] ?? "",
          value: "2 900",
          unit: "m³/h",
        },
        requirement: { requirement_id: "r1", passage: within.passage },
      },
    ];
    const input = {
      language: "french" as const,
      fragments: [{ id: "frag", text: FRAGMENT }],
      requirements: [within],
    };
    const ordinary = await compareQuote(
      reader(rows).model,
      { ...input, fireSafety: false },
      prompt,
    );
    expect(ordinary.rows.map((r) => r.flag)).toEqual(["within"]);
    expect(ordinary.notShown).toBe(0);
    const fire = await compareQuote(reader(rows).model, { ...input, fireSafety: true }, prompt);
    expect(fire.rows).toEqual([]);
    expect(fire.notShown).toBe(1);
    // Nothing kept is said as nothing kept, never as "compared".
    expect(fire.outcome).toBe("nothing_found");
  });

  it("is fire safety by its lines' work packages or by what it names", () => {
    const base = {
      smokePackages: new Set(["DES"]),
      sprinklerPackages: new Set(["SPK"]),
      lowCurrentPackages: new Set<string>(),
    };
    expect(
      quoteFireSafety({ ...base, workPackageIds: ["CVC"], text: "Centrale CTA-01" }),
    ).toBeNull();
    expect(quoteFireSafety({ ...base, workPackageIds: ["CVC", "DES"], text: "x" })).toBe("package");
    expect(quoteFireSafety({ ...base, workPackageIds: ["SPK"], text: "x" })).toBe("package");
    expect(
      quoteFireSafety({ ...base, workPackageIds: ["CVC"], text: "Clapet coupe-feu DN 200" }),
    ).toBe("term");
  });

  it("builds no prompt unless the deployment's setting was read as on", () => {
    const input = { language: "french" as const, fragments: [], requirements: [] };
    expect(() => buildQuotePrompt(input, { tenderModel: false })).toThrow(TenderTextWithheld);
    expect(() => buildQuotePrompt(input, { tenderModel: "true" as unknown as boolean })).toThrow(
      TenderTextWithheld,
    );
    expect(buildQuotePrompt(input, { tenderModel: true }).system).toContain(AMOUNT_MASK);
  });
});
