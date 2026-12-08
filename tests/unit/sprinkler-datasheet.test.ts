// A datasheet of a sprinkler work package is fire safety (R69: a sprinkler rule is a fire safety
// rule, CLAUDE.md): it follows the exception of R28 as a smoke control one does.
import { describe, expect, it } from "vitest";
import { fireSafetyReason } from "../../src/lib/datasheet/fire-safety.ts";
import { datasheetUnitKind, sprinklerUnit } from "../../src/lib/requirements/values.ts";

describe("fire safety of a sprinkler datasheet", () => {
  const base = {
    smokePackages: new Set<string>(),
    sprinklerPackages: new Set(["spk"]),
    marked: null,
    text: "Fiche technique du sprinkler à ampoule",
  };
  it("is fire safety by its package, as a smoke control package is", () => {
    expect(fireSafetyReason({ ...base, workPackageId: "spk" })).toBe("package");
    expect(
      fireSafetyReason({
        ...base,
        workPackageId: "smoke",
        smokePackages: new Set(["smoke"]),
        sprinklerPackages: new Set(),
      }),
    ).toBe("package");
  });

  it("is not fire safety by another package, unless a person marked it", () => {
    expect(fireSafetyReason({ ...base, workPackageId: "hvac" })).toBeNull();
    expect(fireSafetyReason({ ...base, workPackageId: "hvac", marked: true })).toBe("person");
  });

  it("follows the exception by its package even when a person marked it otherwise", () => {
    // As for a smoke control package: the package decides before any marking.
    expect(fireSafetyReason({ ...base, workPackageId: "spk", marked: false })).toBe("package");
  });

  it("covers a datasheet with no work package in a project that has a sprinkler package", () => {
    expect(fireSafetyReason({ ...base, workPackageId: null })).toBe("package");
    expect(
      fireSafetyReason({ ...base, workPackageId: null, sprinklerPackages: new Set<string>() }),
    ).toBeNull();
  });
});

describe("sprinkler units of the datasheet comparison", () => {
  it("gives each unit its dimension, the K factor its own, a mega prefix none", () => {
    const kinds: [string, string][] = [
      ["l/min", "volume_flow"],
      ["L/min", "volume_flow"],
      ["mm/min", "flow_per_area"],
      ["l/min/m2", "flow_per_area"],
      ["l/min/m²", "flow_per_area"],
      ["l/min/bar0.5", "k_factor"],
      ["l/min/bar^0.5", "k_factor"],
      ["mbar", "pressure"],
      ["Pa/m", "pressure_per_length"],
      ["kPa/m", "pressure_per_length"],
      ["bar/m", "pressure_per_length"],
      ["mbar/m", "pressure_per_length"],
      ["bar", "pressure"],
    ];
    for (const [unit, kind] of kinds) expect(datasheetUnitKind(unit), unit).toBe(kind);
    for (const unit of ["Mbar", "MBAR", "Mbar/m", "MPa/m", "gpm/psi^0.5", "l/min/bar½", "psi"])
      expect(datasheetUnitKind(unit), unit).toBeNull();
    expect(sprinklerUnit("l / min")).toBe(true);
    expect(sprinklerUnit("bar")).toBe(false);
  });
});
