import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  buildLearningReport,
  parseLearningReport,
  reduceToVocabulary,
} from "@/lib/intake/learning-report";

// R136: what leaves a server is reduced to a public trade vocabulary, and the project's site
// applies the very same rules (site/src/learning.ts is a copy of the application's module).

describe("the classification report", () => {
  it("is checked by the site with the application's own rules", () => {
    const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
    expect(read("../../site/src/learning.ts")).toBe(
      read("../../src/lib/intake/learning-report.ts"),
    );
  });

  it("keeps words of the vocabulary only, any number as <n>", () => {
    expect(reduceToVocabulary("Rapport Dupontel Ingénierie 2026")).toBe(
      "RAPPORT <word> <word> <n>",
    );
    expect(reduceToVocabulary("Note de calcul acoustique")).toBe("NOTE <word> CALCUL ACOUSTIQUE");
    expect(reduceToVocabulary("Société Dupontel")).toBeNull();
  });

  it("never carries a fabricated client name or a word outside the vocabulary", () => {
    const report = buildLearningReport({
      appVersion: "1.12.0",
      agreement: [
        {
          proposed_kind: null,
          origin: null,
          model: "model of Dupontel",
          prompt_version: "classify-3",
          outcome: "corrected",
          confirmed_kind: "technical_note",
          files: 4,
        },
      ],
      patterns: [
        { position: 0, token: "DUPONTEL", kind: "drawing" },
        { position: 1, token: "CVC", kind: "technical_note" },
      ],
      labels: [
        { label: "Rapport Dupontel 12", pieces: 2 },
        { label: "rapport  ACME 7", pieces: 1 },
        { label: "Dupontel", pieces: 9 },
      ],
    });
    const sent = JSON.stringify(report);
    expect(sent).not.toMatch(/DUPONTEL|ACME|Dupontel/i);
    expect(report.patterns).toEqual([{ position: 1, token: "CVC", kind: "technical_note" }]);
    expect(report.labels).toEqual([{ label: "RAPPORT <word> <n>", pieces: 3 }]);
    expect(report.agreement[0]?.model).toBe("<model>");
    expect(parseLearningReport(JSON.parse(sent))).toEqual(report);
  });
});
