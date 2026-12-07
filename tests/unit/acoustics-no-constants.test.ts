import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// R26 "Done when": no attenuation or weighting correction value is written in the code. Every
// correction (A, B or C weighting of a band) and every attenuation comes from the note or the
// imported text through a person. This test reads the files that compute levels and fails if one
// of the octave-band A-weighting corrections, written as a decimal, appears in them.
const FILES = [
  "engine/src/levels.rs",
  "engine/src/kinds.rs",
  "lean/Check/Rules.lean",
  "src/lib/checks/lean.server.ts",
  "src/lib/checks/rules.ts",
];

// The distinctive octave-band A corrections (63 Hz to 500 Hz), as any acoustic handbook writes
// them; the smaller ones (1.2, 1.0, -1.1) are too common as other numbers to be searched.
const CORRECTIONS = ["26.2", "16.1", "8.6", "3.2"];

describe("acoustics: no correction or attenuation value in the code", () => {
  for (const file of FILES) {
    it(file, () => {
      const text = readFileSync(file, "utf8");
      for (const value of CORRECTIONS) {
        const pattern = new RegExp(`(?<![\\d.])-?${value.replace(".", "\\.")}(?![\\d])`);
        expect(pattern.test(text), `${value} in ${file}`).toBe(false);
      }
    });
  }
});
