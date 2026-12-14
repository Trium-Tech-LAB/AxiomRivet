import { describe, expect, it } from "vitest";
import { excerpt, foldInPlace } from "@/lib/assistant/excerpt";

// Invented text only.
const filler = (n: number) => "Clause générale sans rapport avec la question posée. ".repeat(n);

describe("foldInPlace", () => {
  it("folds case and accents without changing the length", () => {
    const text = "Évacuation des Fumées, débit élevé 😀 Œuvre";
    const folded = foldInPlace(text);
    expect(folded).toHaveLength(text.length);
    expect(folded.startsWith("evacuation des fumees, debit eleve")).toBe(true);
  });
});

describe("excerpt", () => {
  it("sends a text within the allowance whole", () => {
    expect(excerpt("Texte court.", ["evacu"], 100)).toBe("Texte court.");
  });

  it("sends the window holding the most words of the question, not the beginning", () => {
    const answer = "Le dimensionnement des évacuations retient un diamètre de 100 mm.";
    const text = `${filler(200)}${answer} ${filler(200)}`;
    const shown = excerpt(text, ["dimension", "evacu"], 4000);
    expect(shown.length).toBeLessThanOrEqual(4000);
    expect(shown).toContain(answer);
    expect(text).toContain(shown);
  });

  it("prefers the window with more distinct words over one repeating a single word", () => {
    const repeated = "Évacuation. ".repeat(40);
    const both = "Dimensionnement de l'évacuation : pente de 1 cm par mètre.";
    const text = `${repeated}${filler(150)}${both}${filler(150)}`;
    expect(excerpt(text, ["dimension", "evacu"], 1000)).toContain(both);
  });

  it("sends two words almost a window apart together", () => {
    const text = `${"x ".repeat(500)}alpha ${"y ".repeat(1900)}beta ${"z ".repeat(3000)}`;
    const shown = excerpt(text, ["alpha", "beta"], 4000);
    expect(shown).toContain("alpha");
    expect(shown).toContain("beta");
  });

  it("matches a word at its start only", () => {
    const text = `${filler(100)}réévacuation ${filler(100)}`;
    expect(excerpt(text, ["evacu"], 500)).toBe(text.slice(0, 500));
  });

  it("falls back to the beginning when no word is found", () => {
    const text = filler(200);
    expect(excerpt(text, ["absent"], 300)).toBe(text.slice(0, 300));
  });
});
