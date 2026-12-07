// Fire alarm equipment as fire safety (R62; fire detection is a fire safety rule): which
// datasheets follow the exception by their wording, and which do not.
import { describe, expect, it } from "vitest";
import {
  fireSafetyReason,
  namesDamper,
  namesEmergencyLighting,
  namesFireAlarm,
} from "../../src/lib/datasheet/fire-safety.ts";

describe("fire alarm equipment terms", () => {
  it("names a fire alarm or fire detection datasheet in French and English", () => {
    for (const text of [
      "Équipement de contrôle et de signalisation, centrale d'alarme incendie",
      "EQUIPEMENT DE CONTROLE ET DE SIGNALISATION",
      "Centrale de détection incendie adressable",
      "Détecteurs de fumée optiques",
      "Détecteur incendie multicapteur",
      "Alarme incendie de type 1",
      "Système de sécurité incendie (SSI), catégorie A",
      "Tableau SSI",
      "CMSI à deux zones de mise en sécurité",
      "Centralisateur de mise en sécurité incendie",
      "Fire alarm control panel",
      "Fire detection and alarm system",
      "Addressable fire alarm panel, 4 loops",
      "Smoke detector, optical",
      "Fire-alarm control and indicating equipment",
      // Adversarial review of R62: wordings the first list missed.
      "Détecteur optique de fumée",
      "Détection automatique d'incendie",
      "Déclencheur manuel, réarmable",
      "Diffuseur sonore 100 dB",
      "Centrale incendie 2 boucles",
      "AES 24 V selon EN 54-4",
      "Heat detector, rate of rise",
      "Manual call point, resettable",
    ])
      expect(namesFireAlarm(text), text).toBe(true);
  });

  it("reads the bare ECS only on a datasheet of a low-current package", () => {
    const text = "ECS adressable 4 boucles, batteries 2 x 12 V 17 Ah";
    expect(namesFireAlarm(text)).toBe(false);
    expect(namesFireAlarm(text, true)).toBe(true);
    const base = { smokePackages: new Set<string>(), marked: null, text };
    const lowCurrentPackages = new Set(["lc"]);
    expect(fireSafetyReason({ ...base, workPackageId: "lc", lowCurrentPackages })).toBe("term");
    expect(fireSafetyReason({ ...base, workPackageId: "cvc", lowCurrentPackages })).toBeNull();
  });

  it("does not name other equipment, notably domestic hot water (ECS) or a PoE switch", () => {
    for (const text of [
      "Ballon ECS 300 l, production d'eau chaude sanitaire",
      "ECS-01",
      "Commutateur PoE 24 ports, SSID réseau",
      "Datasheet of the Fictive Network SN-24P PoE switch, project tag SW-POE-01.",
      "Clapet coupe-feu",
      "Alimentation secourue 24 V",
      "Smoke control damper",
      "Fire resistance of the cabinet",
      "Alarme technique de température",
    ])
      expect(namesFireAlarm(text), text).toBe(false);
  });

  it("is a reason of its own, never the damper's or the luminaire's", () => {
    expect(namesDamper("Centrale d'alarme incendie")).toBe(false);
    expect(namesEmergencyLighting("Centrale d'alarme incendie")).toBe(false);
  });

  it("makes such a datasheet fire safety, unless a person decided otherwise", () => {
    const base = { workPackageId: "p", smokePackages: new Set<string>(), marked: null };
    const panel = "Équipement de contrôle et de signalisation, repère ECS-01";
    expect(fireSafetyReason({ ...base, text: panel })).toBe("term");
    expect(fireSafetyReason({ ...base, text: panel, marked: false })).toBeNull();
    expect(fireSafetyReason({ ...base, text: "Fiche du commutateur PoE", marked: true })).toBe(
      "person",
    );
    expect(fireSafetyReason({ ...base, text: "Fiche du commutateur PoE" })).toBeNull();
    expect(fireSafetyReason({ ...base, text: "Ballon ECS 300 l" })).toBeNull();
  });
});
