// A datasheet of a piping work package is not fire safety (R78: piping is an ordinary trade, its
// rules `not_validated` but not fire safety, docs/RULES-PIPING.md): the exception of R28 does not
// apply to it, its values within their bound are shown. The piping units of the datasheet
// comparison have their own list.
import { describe, expect, it } from "vitest";
import { fireSafetyReason } from "../../src/lib/datasheet/fire-safety.ts";
import {
  datasheetUnitKind,
  engineUnitKind,
  pipingUnit,
  sprinklerUnit,
} from "../../src/lib/requirements/values.ts";

describe("fire safety of a piping datasheet", () => {
  const base = {
    smokePackages: new Set(["smoke"]),
    sprinklerPackages: new Set(["spk"]),
    lowCurrentPackages: new Set(["cfa"]),
    marked: null,
    text: "Fiche technique du circulateur à rotor noyé, repère du projet CIR-01",
  };
  it("is not fire safety by its package, in a project that has fire safety packages", () => {
    expect(fireSafetyReason({ ...base, workPackageId: "pip" })).toBeNull();
    expect(fireSafetyReason({ ...base, workPackageId: "smoke" })).toBe("package");
    expect(fireSafetyReason({ ...base, workPackageId: "spk" })).toBe("package");
  });

  it("is fire safety only when a person marks it so", () => {
    expect(fireSafetyReason({ ...base, workPackageId: "pip", marked: true })).toBe("person");
    expect(fireSafetyReason({ ...base, workPackageId: "pip", marked: false })).toBeNull();
  });

  it("names no fire safety term in the vocabulary of a pump, a vessel or an insulated pipe", () => {
    for (const text of [
      "Datasheet of the Fictive Vessels FV-300 diaphragm expansion vessel, project tag VAS-01",
      "Vase d'expansion à membrane, soupape de sécurité, calorifuge ISO-01 en coquille",
      "Circulateur double, pompe de recirculation d'eau chaude sanitaire",
    ])
      expect(fireSafetyReason({ ...base, workPackageId: "pip", text }), text).toBeNull();
  });
});

describe("piping units of the datasheet comparison", () => {
  it("gives each unit its dimension, a mega prefix none", () => {
    const kinds: [string, string][] = [
      ["mCE", "pressure"],
      ["m CE", "pressure"],
      ["mce", "pressure"],
      ["l", "volume"],
      ["L", "volume"],
      ["W/m", "power_per_length"],
      ["w/m", "power_per_length"],
      ["kPa", "pressure"],
      ["bar", "pressure"],
      ["mbar", "pressure"],
      ["m³/h", "volume_flow"],
      ["l/s", "volume_flow"],
      ["l/h", "volume_flow"],
      ["kW", "power"],
      ["W", "power"],
    ];
    for (const [unit, kind] of kinds) expect(datasheetUnitKind(unit), unit).toBe(kind);
    for (const unit of ["MCE", "M CE", "MWC", "mWC", "MW/m", "kW/m", "W/m2", "m3", "°C", "PN"])
      expect(datasheetUnitKind(unit), unit).toBeNull();
    expect(pipingUnit("m CE")).toBe(true);
    expect(pipingUnit("l/s")).toBe(false);
    // The engine's list and the sprinkler list are not changed: the proposals and the note reader
    // read their own.
    expect(engineUnitKind("mCE")).toBeNull();
    expect(engineUnitKind("l")).toBeNull();
    expect(sprinklerUnit("mCE")).toBe(false);
  });
});
