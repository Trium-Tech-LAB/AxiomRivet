import { describe, expect, it } from "vitest";
import { lineBelongsToPassage } from "@/components/review/PdfPage";

const passage = "Les gaines rectangulaires sont en tole d'acier galvanise de 0,8 mm.";

describe("lineBelongsToPassage", () => {
  it("marks a line of the passage, whatever its spacing", () => {
    expect(lineBelongsToPassage("Les gaines  rectangulaires sont", passage)).toBe(true);
    expect(lineBelongsToPassage(passage, passage)).toBe(true);
  });

  it("marks a line that contains the whole passage", () => {
    expect(lineBelongsToPassage(`3.2.1 ${passage} Voir plan`, passage)).toBe(true);
  });

  it("does not mark a line shorter than 12 non-space characters, even inside the passage", () => {
    for (const short of ["Les gaines", "tole d'acier", "0,8 mm."]) {
      expect(passage).toContain(short);
      expect(short.replace(/\s/g, "").length).toBeLessThan(12);
      expect(lineBelongsToPassage(short, passage)).toBe(false);
    }
  });

  it("marks a line of exactly 12 non-space characters", () => {
    expect(lineBelongsToPassage("rectangulair", passage)).toBe(true);
    expect(lineBelongsToPassage("rectangulai", passage)).toBe(false);
  });

  it("does not mark a line that is not in the passage", () => {
    expect(lineBelongsToPassage("Les registres coupe-feu sont reamorces", passage)).toBe(false);
  });
});
