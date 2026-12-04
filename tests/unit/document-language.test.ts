import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { detectLanguage } from "@/lib/specification/language";
import { splitSpecification } from "@/lib/specification/split";

const fixture = (name: string) =>
  new Uint8Array(readFileSync(new URL(`../fixtures/files/${name}`, import.meta.url)));

describe("R16: the language of a piece, read from its text", () => {
  it.each([
    ["datasheet-ahu-en.pdf", "english"],
    ["technical-note-smoke-en.docx", "english"],
    ["cctp-numbered.pdf", "french"],
    ["cctp-styles.docx", "french"],
    ["cctp-plain.docx", "french"],
    ["ccap-precedence.docx", "french"],
  ])("detects %s as %s", async (file, language) => {
    const fragments = await splitSpecification(fixture(file));
    expect(detectLanguage(fragments.map((f) => f.text))).toBe(language);
  });

  it("keeps French for a French text quoting English terms", () => {
    expect(
      detectLanguage([
        "Le filtre de la CTA est de classe ePM1 et le fabricant indique « filter for the supply air ».",
      ]),
    ).toBe("french");
  });

  it("defaults to French without words, on a tie, and on figures alone", () => {
    expect(detectLanguage([])).toBe("french");
    expect(detectLanguage(["4000 m3/h — 250 Pa"])).toBe("french");
    expect(detectLanguage(["the le"])).toBe("french");
  });

  it("reads words whatever their case and punctuation", () => {
    expect(detectLanguage(["THE FAN SHALL BE RATED; IT IS FED BY THE PANEL."])).toBe("english");
  });
});
