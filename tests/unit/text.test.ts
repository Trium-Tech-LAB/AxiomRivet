import { describe, expect, it } from "vitest";
import { cleanText } from "@/lib/text";

describe("cleanText", () => {
  it("removes NUL and other control characters, keeps tab and line breaks, applies NFC", () => {
    const decomposed = "é"; // e + combining acute accent
    expect(cleanText(`a\u0000b\u0007c\u007f\td\r\ne ${decomposed}`)).toBe(
      `abc\td\r\ne ${"é".normalize("NFC")}`,
    );
  });

  it("leaves ordinary text unchanged", () => {
    expect(cleanText("Gaines 0,8 mm - art. 3.2.1")).toBe("Gaines 0,8 mm - art. 3.2.1");
  });
});
