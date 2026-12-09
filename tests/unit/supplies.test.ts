import { describe, expect, it } from "vitest";
import { en } from "@/i18n/en";
import { fr } from "@/i18n/fr";
import {
  durationSource,
  latestOrderOn,
  type SupplyIn,
  supplyLists,
  supplyOf,
} from "@/lib/supplies/build";

// R98: the two derived days of a long-lead supply equal a hand computation, with the source of
// each duration shown; the two lists hold exactly the lines the step names. Fabricated inputs.

const base: SupplyIn = {
  equipmentId: "e1",
  tag: "CTA-01",
  designation: "Air handling unit",
  workPackageId: "A",
  neededOn: "2027-03-01",
  leadWeeks: 10,
  orderedOn: null,
  datasheet: null,
  durations: {
    client_review: { value: 21, level: "contract" },
    resubmission_margin: { value: 14, level: "entered" },
  },
};

describe("R98 derived days", () => {
  it("equal a hand computation across a year end and February", () => {
    // 2027-03-01 minus 70 days: 1 (to 28 Feb) + 28 + 31 + 10 = 70 -> 2026-12-21.
    expect(latestOrderOn("2027-03-01", 10)).toBe("2026-12-21");
    const s = supplyOf(base, false);
    expect(s.latestOrderOn).toBe("2026-12-21");
    // Minus 21 days of review and 14 of margin: 2026-11-16.
    expect(s.latestSend).toMatchObject({
      on: "2026-11-16",
      neededOn: "2026-12-21",
      reviewDays: 21,
      marginDays: 14,
      reviewLevel: "contract",
      marginLevel: "entered",
      missing: [],
      indicative: false,
    });
    expect(durationSource(s.latestSend.reviewLevel)).toBe("contract");
    expect(durationSource(s.latestSend.marginLevel)).toBe("entered");
  });

  it("says when a duration is calibrated (indicative) or missing", () => {
    const calibrated = supplyOf(
      { ...base, durations: { client_review: { value: 10, level: "computed" } } },
      false,
    );
    expect(calibrated.latestSend).toMatchObject({
      on: "2026-12-11",
      marginDays: 0,
      missing: ["resubmission_margin"],
      indicative: true,
    });
    expect(durationSource(calibrated.latestSend.reviewLevel)).toBe("calibrated");
    expect(durationSource(calibrated.latestSend.marginLevel)).toBeNull();
    // A validated calibration is no longer indicative.
    expect(
      supplyOf({ ...base, durations: { client_review: { value: 10, level: "computed" } } }, true)
        .latestSend.indicative,
    ).toBe(false);
  });
});

describe("R98 lists", () => {
  const today = "2026-12-15";
  const at = (id: string, over: Partial<SupplyIn>) =>
    supplyOf({ ...base, equipmentId: id, ...over }, false);
  const supplies = [
    // Latest day to order 2026-12-14: passed.
    at("late", { neededOn: "2027-02-22" }),
    // Latest day to order today, then at the window's last day (7 days).
    at("today", { neededOn: "2027-02-23" }),
    at("edge", { neededOn: "2027-03-02" }),
    // One day past the window.
    at("after", { neededOn: "2027-03-03" }),
    // In the window, its datasheet approved.
    at("approved", {
      neededOn: "2027-02-24",
      datasheet: { entryId: "x", code: "FT-1", title: "Sheet", approved: true },
    }),
    // In the window, its datasheet not approved.
    at("notApproved", {
      neededOn: "2027-02-24",
      datasheet: { entryId: "y", code: "FT-2", title: "Sheet", approved: false },
    }),
    // Late and soon, both with an order date: in neither list.
    at("orderedLate", { neededOn: "2027-02-22", orderedOn: "2026-12-01" }),
    at("orderedSoon", { neededOn: "2027-02-23", orderedOn: "2026-12-15" }),
  ];

  it("hold the lines the step names, and an order date leaves both", () => {
    const lists = supplyLists(supplies, today, 7);
    expect(lists.order_late.map((s) => s.equipmentId)).toEqual(["late"]);
    expect(lists.to_order_soon.map((s) => s.equipmentId)).toEqual(["today", "edge", "notApproved"]);
  });

  it("follow the project's window", () => {
    expect(supplyLists(supplies, today, 0).to_order_soon.map((s) => s.equipmentId)).toEqual([
      "today",
    ]);
  });
});

describe("R98 catalog", () => {
  it("names no amount, price or supplier in either language", () => {
    for (const catalog of [en.supplies, fr.supplies]) {
      const text = JSON.stringify(catalog).toLowerCase();
      for (const word of ["€", "eur ", "amount", "montant", "supplier name", "nom du fournisseur"])
        expect(text).not.toContain(word);
    }
  });
});
