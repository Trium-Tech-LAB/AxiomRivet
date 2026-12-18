import { describe, expect, it } from "vitest";
import { storedContentType } from "@/lib/imports/importer.server";
import { sessionCookieOptions } from "@/lib/supabase.server";

const bytes = (...values: number[]) => new Uint8Array(values);
const text = (value: string) => new TextEncoder().encode(value);
const DIGEST = "a".repeat(64);

describe("the type an imported object is stored with", () => {
  it("is a PDF only for bytes that start as one", () => {
    expect(storedContentType(DIGEST, text("%PDF-1.7\n"))).toBe("application/pdf");
    expect(storedContentType(DIGEST, text(" %PDF-1.7"))).toBe("application/octet-stream");
  });

  it("is opaque for anything a browser could render", () => {
    const svg = text('<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>');
    expect(storedContentType(DIGEST, svg)).toBe("application/octet-stream");
    expect(storedContentType(DIGEST, text("<!doctype html><script>1</script>"))).toBe(
      "application/octet-stream",
    );
    // An Office file is a zip: downloaded, never rendered.
    expect(storedContentType(DIGEST, bytes(0x50, 0x4b, 0x03, 0x04))).toBe(
      "application/octet-stream",
    );
    expect(storedContentType(DIGEST, bytes())).toBe("application/octet-stream");
  });

  it("is an image only for a snapshot whose bytes are that image", () => {
    const png = bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0);
    const jpeg = bytes(0xff, 0xd8, 0xff, 0xe0);
    expect(storedContentType(`${DIGEST}-snapshot-1.png`, png)).toBe("image/png");
    expect(storedContentType(`${DIGEST}-snapshot-2.jpg`, jpeg)).toBe("image/jpeg");
    expect(storedContentType(`${DIGEST}-snapshot-3.png`, jpeg)).toBe("application/octet-stream");
    expect(storedContentType(`${DIGEST}-snapshot-4.jpg`, text("<svg/>"))).toBe(
      "application/octet-stream",
    );
    // A snapshot is never served as a PDF, and a document never as an image.
    expect(storedContentType(`${DIGEST}-snapshot-5.png`, text("%PDF-1.7"))).toBe(
      "application/octet-stream",
    );
    expect(storedContentType(DIGEST, png)).toBe("application/octet-stream");
  });
});

describe("the session cookies", () => {
  it("are never readable by a script, and travel over HTTPS only where the site is served so", () => {
    expect(sessionCookieOptions("https://localhost:8443")).toEqual({
      httpOnly: true,
      secure: true,
    });
    expect(sessionCookieOptions("https://axiomrivet.example.test")).toEqual({
      httpOnly: true,
      secure: true,
    });
    // Local development over plain HTTP.
    expect(sessionCookieOptions(undefined)).toEqual({ httpOnly: true, secure: false });
    expect(sessionCookieOptions("http://localhost:3000")).toEqual({
      httpOnly: true,
      secure: false,
    });
  });
});
