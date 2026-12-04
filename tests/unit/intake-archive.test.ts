import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { ImportError } from "@/lib/import-error";
import { INTAKE_LIMITS, unpackZip } from "@/lib/intake/archive";
import { declareSizes } from "../fixtures/zip";

// R8 bulk intake: a .zip is unpacked on the server within limits, and nothing in it escapes its
// folder or runs. Every archive here is fabricated in the test.

const code = (run: () => unknown) => {
  try {
    run();
  } catch (error) {
    if (error instanceof ImportError) return error.code;
    throw error;
  }
  return null;
};

/** Rewrites the name of the first central directory entry (same length). */
function renameFirst(zip: Uint8Array, from: string, to: string): Uint8Array {
  const out = zip.slice();
  const text = new TextDecoder("latin1").decode(out);
  for (let at = text.indexOf(from); at >= 0; at = text.indexOf(from, at + 1))
    out.set(new TextEncoder().encode(to), at);
  return out;
}

describe("zip intake", () => {
  it("unpacks files under the archive's name, skips folders and system leftovers", () => {
    const zip = zipSync({
      "Lot04/CCTP.pdf": strToU8("%PDF-1.4 fake"),
      "Lot04/Plans/": new Uint8Array(),
      "__MACOSX/Lot04/._CCTP.pdf": strToU8("x"),
      ".DS_Store": strToU8("x"),
      "DPGF.xlsx": strToU8("x"),
    });
    expect(
      unpackZip("pieces.zip", zip)
        .map((f) => f.path)
        .sort(),
    ).toEqual(["pieces.zip/DPGF.xlsx", "pieces.zip/Lot04/CCTP.pdf"]);
  });

  it("refuses an entry that climbs out of the archive, an absolute path or a drive", () => {
    for (const [from, to] of <[string, string][]>[
      ["xx/escape.pdf", "../escape.pdf"],
      ["xescape.pdf", "/escape.pdf"],
      ["xxescape.pdf", "C:escape.pdf"],
      ["a/xx/b.pdf", "a/../b.pdf"],
    ]) {
      const zip = renameFirst(zipSync({ [from]: strToU8("x") }), from, to);
      expect(
        code(() => unpackZip("p.zip", zip)),
        to,
      ).toBe("unsafeArchive");
    }
  });

  it("refuses a symbolic link", () => {
    const zip = zipSync({
      "link.pdf": [strToU8("/etc/passwd"), { os: 3, attrs: 0o120777 << 16 }],
    });
    expect(code(() => unpackZip("p.zip", zip))).toBe("unsafeArchive");
  });

  it("refuses an archive above the limits of count, size and depth", () => {
    const many = Object.fromEntries(
      Array.from({ length: INTAKE_LIMITS.maxFiles + 1 }, (_, i) => [`f${i}.pdf`, strToU8("x")]),
    );
    expect(code(() => unpackZip("p.zip", zipSync(many)))).toBe("archiveTooLarge");
    const bomb = declareSizes(zipSync({ "a.pdf": strToU8("x") }), INTAKE_LIMITS.maxFileBytes + 1);
    expect(code(() => unpackZip("p.zip", bomb))).toBe("archiveTooLarge");
    const deep = `${"d/".repeat(INTAKE_LIMITS.maxDepth + 1)}a.pdf`;
    expect(code(() => unpackZip("p.zip", zipSync({ [deep]: strToU8("x") })))).toBe(
      "archiveTooDeep",
    );
  });

  it("refuses a stored entry whose content is not its declared size", () => {
    const stored = zipSync({ "a.pdf": [new Uint8Array(1000), { level: 0 }] });
    expect(unpackZip("p.zip", stored).map((f) => f.bytes.length)).toEqual([1000]);
    expect(code(() => unpackZip("p.zip", declareSizes(stored, 10)))).toBe("unsafeArchive");
  });

  it("refuses what is not a zip", () => {
    expect(code(() => unpackZip("p.zip", strToU8("not a zip")))).toBe("unsupportedFormat");
  });
});
