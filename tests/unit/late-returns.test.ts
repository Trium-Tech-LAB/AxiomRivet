import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { type Locale, translate } from "@/i18n";
import {
  type AwaitedIn,
  awaitedReturns,
  daysBetween,
  lateReturns,
  plusDays,
  reviewSourceOf,
} from "@/lib/late-returns/build";
import { exportLateReturns } from "@/lib/late-returns/export.server";
import type { RegisterRow } from "@/lib/register/rank";

// R95: the late review returns, computed from fabricated register rows. The tool counts days and
// names the duration's source; it never says who is liable for a delay.

const TODAY = "2026-06-15";

const awaited = (over: Partial<AwaitedIn> & { entryId: string }): AwaitedIn => ({
  code: over.entryId.toUpperCase(),
  title: `Plan ${over.entryId}`,
  kind: "drawing",
  workPackageId: "wp-A",
  index: "A",
  depositedOn: "2026-05-20",
  reviewDays: 14,
  reviewLevel: "contract",
  missing: [],
  ...over,
});

describe("R95 late review returns", () => {
  it("counts calendar days from the deposit plus the review duration", () => {
    expect(plusDays("2026-05-20", 14)).toBe("2026-06-03");
    expect(daysBetween("2026-06-03", TODAY)).toBe(12);
    // Across a change of month and a daylight-saving change: still whole days.
    expect(daysBetween("2026-03-20", "2026-04-02")).toBe(13);
  });

  it("lists an index past its duration with its days over, not one within it or due today", () => {
    const { overdue, apart } = lateReturns(
      [
        awaited({ entryId: "late" }),
        awaited({ entryId: "within", depositedOn: "2026-06-10" }),
        awaited({ entryId: "today", depositedOn: "2026-06-01" }), // due 2026-06-15
        awaited({ entryId: "later", depositedOn: "2026-05-01", reviewDays: 7 }),
      ],
      TODAY,
      false,
    );
    expect(overdue.map((r) => [r.entryId, r.dueOn, r.daysOver])).toEqual([
      ["later", "2026-05-08", 38],
      ["late", "2026-06-03", 12],
    ]);
    expect(apart).toEqual([]);
  });

  it("lists apart, never as overdue, an index with no review duration or no deposit day", () => {
    const { overdue, apart } = lateReturns(
      [
        awaited({ entryId: "none", reviewDays: null, reviewLevel: "none" }),
        awaited({ entryId: "nodate", depositedOn: null }),
      ],
      TODAY,
      false,
    );
    expect(overdue).toEqual([]);
    expect(apart.map((a) => [a.entryId, a.reason])).toEqual([
      ["nodate", "no_deposit_date"],
      ["none", "no_review_duration"],
    ]);
  });

  it("names the source of the duration, and a calibrated one as indicative until validated", () => {
    expect(reviewSourceOf("contract")).toBe("contract");
    expect(reviewSourceOf("entered")).toBe("entered");
    expect(reviewSourceOf("override")).toBe("override");
    expect(reviewSourceOf("entry")).toBe("document");
    for (const level of ["scope", "kind", "computed"] as const)
      expect(reviewSourceOf(level)).toBe("calibrated");
    expect(reviewSourceOf("none")).toBeNull();
    const calibrated = [awaited({ entryId: "c", reviewLevel: "kind" })];
    expect(lateReturns(calibrated, TODAY, false).overdue[0]?.indicative).toBe(true);
    expect(lateReturns(calibrated, TODAY, true).overdue[0]?.indicative).toBe(false);
  });

  it("takes every index deposited and awaiting its return, whatever status was recorded before", () => {
    const row = (entryId: string, over: Partial<RegisterRow>) =>
      ({
        entryId,
        code: entryId,
        title: entryId,
        workPackageId: null,
        index: "A",
        depositedOn: "2026-05-01",
        step: "visa",
        derivedStatus: "in_progress",
        recordedStatus: null,
        reviewDays: 14,
        reviewLevel: "entered",
        ...over,
      }) as RegisterRow & { reviewDays: number | null; reviewLevel: "entered" };
    expect(
      awaitedReturns([
        row("visa", {}),
        row("returned", { step: "code" }),
        row("drafting", { step: "drafting" }),
        // A status recorded on the entry for an earlier index does not hide the new one.
        row("recorded", { recordedStatus: "validated" }),
      ]).map((a) => a.entryId),
    ).toEqual(["visa", "recorded"]);
  });
});

describe("R95 export", () => {
  const read = {
    today: TODAY,
    overdue: lateReturns(
      [awaited({ entryId: "n-1" }), awaited({ entryId: "n-2", reviewLevel: "scope" })],
      TODAY,
      false,
    ).overdue,
    apart: [],
    packages: { "wp-A": "07" },
  };

  // Words that would state a liability or what the contract grants, in either locale.
  const LIABILITY =
    /liab|responsib|fault|penalt|compensat|owed|indemn|responsab|faute|pénal|penal|imputab|dommage/i;

  for (const locale of ["en", "fr"] as Locale[])
    it(`holds the duration's source and no sentence on liability (${locale})`, async () => {
      const file = await exportLateReturns(read, locale);
      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.load(file.bytes.buffer as ArrayBuffer);
      const sheet = workbook.worksheets[0];
      const rows: string[][] = [];
      sheet?.eachRow((r) => {
        rows.push((r.values as unknown[]).slice(1).map((v) => String(v ?? "")));
      });
      expect(rows[0]).toEqual(
        (
          [
            "document",
            "workPackage",
            "index",
            "depositedOn",
            "reviewDays",
            "source",
            "dueOn",
            "daysOver",
            "awaiting",
          ] as const
        ).map((c) => translate(locale, `lateReturns.export.columns.${c}`)),
      );
      expect(rows).toHaveLength(3);
      const contract = translate(locale, "lateReturns.sources.contract");
      expect(rows.map((r) => r[5])).toEqual([
        translate(locale, "lateReturns.export.columns.source"),
        contract,
        `${translate(locale, "lateReturns.sources.calibrated")} (${translate(locale, "lateReturns.indicative")})`,
      ]);
      expect(rows[1]?.slice(0, 3)).toEqual(["N-1 Plan n-1", "07", "A"]);
      expect(rows[1]?.[7]).toBe("12");
      expect(rows.flat().join(" ")).not.toMatch(LIABILITY);
    });
});
