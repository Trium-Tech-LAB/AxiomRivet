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

  it("is fire safety by its terms in another package, unless a person marked it", () => {
    // Expert review of 1.5: a head, a valve set or a fire pump outside a sprinkler package.
    expect(fireSafetyReason({ ...base, workPackageId: "hvac" })).toBe("term");
    expect(fireSafetyReason({ ...base, workPackageId: "hvac", marked: false })).toBeNull();
    expect(fireSafetyReason({ ...base, workPackageId: "hvac", marked: true })).toBe("person");
    for (const text of [
      "Tête de sprinkleur pendante",
      "Poste de contrôle sous eau",
      "Groupe motopompe incendie diesel",
      "Electric fire pump set",
      "Wet pipe alarm valve",
      "Sprinkler head, upright",
    ])
      expect(fireSafetyReason({ ...base, workPackageId: "hvac", text }), text).toBe("term");
    for (const text of ["Pompe de relevage", "Circulateur de chauffage", "Booster pump set"])
      expect(fireSafetyReason({ ...base, workPackageId: "hvac", text }), text).toBeNull();
  });

  it("follows the exception by its package even when a person marked it otherwise", () => {
    // As for a smoke control package: the package decides before any marking.
    expect(fireSafetyReason({ ...base, workPackageId: "spk", marked: false })).toBe("package");
  });

  it("covers a datasheet with no work package in a project that has a sprinkler package", () => {
    expect(fireSafetyReason({ ...base, workPackageId: null })).toBe("package");
    expect(
      fireSafetyReason({
        ...base,
        workPackageId: null,
        sprinklerPackages: new Set<string>(),
        text: "Fiche technique d'un circulateur",
      }),
    ).toBeNull();
    // Without a sprinkler package, a sprinkler head is still fire safety by its terms.
    expect(
      fireSafetyReason({ ...base, workPackageId: null, sprinklerPackages: new Set<string>() }),
    ).toBe("term");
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
