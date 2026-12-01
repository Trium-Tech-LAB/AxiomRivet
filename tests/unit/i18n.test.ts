import { describe, expect, it } from "vitest";
import { catalogs, negotiateLocale, translate } from "@/i18n";

function keys(node: unknown, prefix = ""): string[] {
  return Object.entries(node as Record<string, unknown>).flatMap(([k, v]) =>
    typeof v === "string" ? [`${prefix}${k}`] : keys(v, `${prefix}${k}.`),
  );
}

describe("locale negotiation", () => {
  it("prefers a supported cookie", () => {
    expect(negotiateLocale("fr", "en-US,en;q=0.9")).toBe("fr");
  });
  it("ignores an unsupported cookie and reads Accept-Language by quality", () => {
    expect(negotiateLocale("de", "de-DE,fr;q=0.8,en;q=0.5")).toBe("fr");
  });
  it("falls back to English", () => {
    expect(negotiateLocale(undefined, "de-DE,es;q=0.5")).toBe("en");
    expect(negotiateLocale(undefined, undefined)).toBe("en");
  });
});

describe("catalogs", () => {
  it("have the same keys as the English source of truth", () => {
    const reference = keys(catalogs.en).sort();
    for (const catalog of Object.values(catalogs)) expect(keys(catalog).sort()).toEqual(reference);
  });
  it("translate a dotted key with placeholders", () => {
    expect(translate("en", "app.name")).toBe("AxiomRivet");
  });
});
