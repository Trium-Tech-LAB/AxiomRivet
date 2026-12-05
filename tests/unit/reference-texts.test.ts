import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { buildPrompt } from "@/lib/assessment/prompt";
import type { CandidateFragment } from "@/lib/llm";
import { clausesOf } from "@/lib/reference/import.server";
import { mayReachModel, PassageWithheld } from "@/lib/reference/passages";
import { buildRequirementPrompt } from "@/lib/requirements/prompt";
import { ImportError, readPdfLines, splitMarkdown, splitPdfLines } from "@/lib/specification/split";
import { MARBLE_PASSAGE, md, REGULATION_MD, STANDARD_MD, standardPdf } from "../fixtures/reference";

// R17: reference texts split by clause, and the one rule on what reaches the model provider.

describe("splitting a reference text", () => {
  it("splits a Markdown text by its headings, each clause number as the article", () => {
    const fragments = splitMarkdown(md(STANDARD_MD));
    expect(clausesOf(fragments)).toEqual(["1", "2", "2.1", "2.2", "A"]);
    const pressure = fragments.find((f) => f.article === "2.1");
    expect(pressure?.text).toContain(MARBLE_PASSAGE);
    expect(clausesOf(splitMarkdown(md(REGULATION_MD)))).toEqual(["1", "2"]);
  });

  it("splits a PDF with native text by its clause numbers", async () => {
    const fragments = splitPdfLines((await readPdfLines(await standardPdf())).lines);
    expect(clausesOf(fragments)).toEqual(["1", "2", "2.1", "2.2"]);
  });

  it("refuses a scanned PDF and bytes that are not UTF-8 text", async () => {
    const scan = readFileSync(
      fileURLToPath(new URL("../fixtures/files/scan.pdf", import.meta.url)),
    );
    await expect(readPdfLines(new Uint8Array(scan))).rejects.toThrow(ImportError);
    expect(() => splitMarkdown(new Uint8Array([0xff, 0xfe, 0x00, 0x41]))).toThrow(ImportError);
  });
});

describe("what reaches the model provider", () => {
  const candidate = (id: string, pieceKind: string, text: string): CandidateFragment => ({
    id,
    sectionPath: [],
    article: "2.1",
    page: null,
    text,
    pieceKind,
  });
  const candidates = [
    candidate("11111111-1111-4111-8111-111111111111", "cctp", "CONTRACT-PASSAGE"),
    candidate("22222222-2222-4222-8222-222222222222", "mandatory_standard", "MANDATORY-PASSAGE"),
    candidate("33333333-3333-4333-8333-333333333333", "voluntary_standard", "VOLUNTARY-PASSAGE"),
    candidate("44444444-4444-4444-8444-444444444444", "regulation", "REGULATION-PASSAGE"),
  ];

  it("withholds a standard unless the switch is on; a regulation is not a standard", () => {
    expect(mayReachModel("mandatory_standard")).toBe(false);
    expect(mayReachModel("voluntary_standard", { modelPassages: false })).toBe(false);
    expect(mayReachModel("voluntary_standard", { modelPassages: true })).toBe(true);
    expect(mayReachModel("regulation")).toBe(true);
    expect(mayReachModel("cctp")).toBe(true);
    expect(mayReachModel(null)).toBe(true);
  });

  it("drops every passage of a standard from the assessment prompt while the switch is off", () => {
    for (const settings of [undefined, { modelPassages: false }]) {
      const { user } = buildPrompt("comment", candidates, {}, settings);
      expect(user).toContain("CONTRACT-PASSAGE");
      expect(user).toContain("REGULATION-PASSAGE");
      expect(user).not.toContain("MANDATORY-PASSAGE");
      expect(user).not.toContain("VOLUNTARY-PASSAGE");
      expect(user).toContain("Candidate contract fragments (2)");
    }
    const on = buildPrompt("comment", candidates, {}, { modelPassages: true }).user;
    expect(on).toContain("MANDATORY-PASSAGE");
  });

  it("refuses to build a requirement prompt from a standard while the switch is off", () => {
    const fragment = { text: MARBLE_PASSAGE, article: "2.1", sectionPath: [] };
    for (const pieceKind of ["mandatory_standard", "voluntary_standard"]) {
      expect(() => buildRequirementPrompt({ ...fragment, pieceKind })).toThrow(PassageWithheld);
      expect(() =>
        buildRequirementPrompt({ ...fragment, pieceKind }, { modelPassages: false }),
      ).toThrow(PassageWithheld);
      expect(
        buildRequirementPrompt({ ...fragment, pieceKind }, { modelPassages: true }).user,
      ).toContain(MARBLE_PASSAGE);
    }
    expect(buildRequirementPrompt({ ...fragment, pieceKind: "regulation" }).user).toContain(
      MARBLE_PASSAGE,
    );
  });
});
