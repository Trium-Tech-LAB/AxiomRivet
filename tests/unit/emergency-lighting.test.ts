// Emergency lighting as fire safety (maintainer's decision, 2026-12-07): which datasheets and which
// requirement versions follow the exception, and which datasheet rows are then hidden.
import { describe, expect, it } from "vitest";
import { displayedRows } from "../../src/lib/datasheet/compare.ts";
import {
  emergencyLightingVersion,
  fireSafetyReason,
  namesEmergencyLighting,
} from "../../src/lib/datasheet/fire-safety.ts";

describe("emergency lighting terms", () => {
  it("names an emergency luminaire datasheet in French and English", () => {
    for (const text of [
      "Fiche technique BAES 45 lm",
      "Bloc autonome d'éclairage de sécurité",
      "Éclairage d'évacuation, luminaire LED",
      "Eclairage anti-panique",
      "Emergency luminaire, maintained",
      "Exit sign, 3 h",
      "Escape route lighting unit",
    ])
      expect(namesEmergencyLighting(text), text).toBe(true);
    for (const text of ["Luminaire LED 4000 K", "Tableau général basse tension", "Bases"])
      expect(namesEmergencyLighting(text), text).toBe(false);
  });

  it("makes such a datasheet fire safety, unless a person decided otherwise", () => {
    const base = { workPackageId: "p", smokePackages: new Set<string>(), marked: null };
    expect(fireSafetyReason({ ...base, text: "BAES 45 lm" })).toBe("term");
    expect(fireSafetyReason({ ...base, text: "BAES 45 lm", marked: false })).toBeNull();
    expect(fireSafetyReason({ ...base, text: "Luminaire LED" })).toBeNull();
  });

  it("reads a requirement version as the database does: an illuminance by kind or unit", () => {
    const v = {
      text: "Éclairage de sécurité",
      passage: null,
      quantity_kind: "illuminance",
      unit: "lx",
    };
    expect(emergencyLightingVersion(v)).toBe(true);
    expect(emergencyLightingVersion({ ...v, quantity_kind: "ratio" })).toBe(true);
    expect(emergencyLightingVersion({ ...v, quantity_kind: "ratio", unit: "%" })).toBe(false);
    expect(emergencyLightingVersion({ ...v, quantity_kind: "ratio", unit: " L x" })).toBe(true);
    expect(emergencyLightingVersion({ ...v, text: "Bureau", passage: "500 lx" })).toBe(false);
    expect(emergencyLightingVersion({ ...v, text: "Bureau", passage: "BAES au-dessus" })).toBe(
      true,
    );
    expect(emergencyLightingVersion({ ...v, text: "Existing office" })).toBe(false);
  });
});

describe("datasheet rows paired with an emergency lighting requirement", () => {
  const rows = [
    { flag: "within" as const, emergency: true },
    { flag: "gap" as const, emergency: true },
    { flag: "within" as const, emergency: false },
  ];
  const fireSafetyRow = (r: { emergency: boolean }) => r.emergency;

  it("hides a row found within while the fire safety feature is not validated", () => {
    expect(displayedRows(rows, { indicative: false, fireSafety: false, fireSafetyRow })).toEqual({
      shown: rows.slice(1),
      hidden: 1,
    });
  });

  it("shows it once the fire safety feature is validated", () => {
    expect(
      displayedRows(rows, {
        indicative: false,
        fireSafety: false,
        fireSafetyRow,
        fireSafetyIndicative: false,
      }),
    ).toEqual({ shown: rows, hidden: 0 });
  });
});
