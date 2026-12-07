import { describe, expect, it } from "vitest";
import {
  basisOf,
  DurationTable,
  forEntry,
  type Resolved,
  type ResolvedValue,
} from "@/lib/register/calibration";

// R40: what one entry's own values change, and the basis of a scope's value.

const row = (duration: Resolved, value: number | null, extra: Partial<ResolvedValue> = {}) =>
  ({
    duration,
    workPackageId: "wp",
    kind: "drawing",
    value,
    level: "scope",
    n: 6,
    total: 6,
    openCounted: 0,
    excluded: 0,
    kindN: 9,
    kindTotal: 9,
    windowK: 10,
    minimumM: 5,
    calibratedValue: value,
    calibratedLevel: "scope",
    enteredDays: null,
    enteredSource: null,
    enteredPassage: null,
    enteredFragmentId: null,
    overrideReason: null,
    overrideAt: null,
    components: null,
    ...extra,
  }) satisfies ResolvedValue;

const table = (margin: Partial<ResolvedValue> = {}) =>
  new DurationTable([
    row("client_review", 14),
    row("reply_time", 10),
    row("review_cycles", 2),
    row("resubmission_margin", 24, {
      level: "computed",
      components: { cycles: 2, review: 14, reply: 10 },
      ...margin,
    }),
  ]);

describe("one entry's durations", () => {
  it("takes the scope's values when the entry has none of its own", () => {
    expect(forEntry(table(), "wp", "drawing", [])).toEqual({
      client_review: { value: 14, level: "scope" },
      reply_time: { value: 10, level: "scope" },
      review_cycles: { value: 2, level: "scope" },
      resubmission_margin: { value: 24, level: "computed" },
    });
    // Another scope reads nothing: no value, said so.
    expect(forEntry(table(), "other", "drawing", []).client_review).toEqual({
      value: null,
      level: "none",
    });
  });

  it("recomputes the margin from the entry's own review delay, unless a margin is set", () => {
    const own = [{ duration: "client_review" as const, value: 30, reason: "r" }];
    const mine = forEntry(table(), "wp", "drawing", own);
    expect(mine.client_review).toEqual({ value: 30, level: "entry" });
    expect(mine.resubmission_margin).toEqual({ value: 40, level: "computed" });
    // A margin a person set for the scope stays.
    expect(
      forEntry(table({ level: "override", value: 5 }), "wp", "drawing", own).resubmission_margin,
    ).toEqual({ value: 5, level: "override" });
    // The entry's own margin wins over everything; a withdrawn value (null) is no value.
    expect(
      forEntry(table(), "wp", "drawing", [
        ...own,
        { duration: "resubmission_margin", value: 3, reason: "r" },
        { duration: "reply_time", value: null, reason: "withdrawn" },
      ]),
    ).toMatchObject({
      reply_time: { value: 10, level: "scope" },
      resubmission_margin: { value: 3, level: "entry" },
    });
  });

  it("names a value entered with the contract's citation as the contract's", () => {
    const cited = new DurationTable([
      row("client_review", 21, {
        level: "entered",
        enteredSource: "contract",
        enteredDays: 21,
        enteredPassage: "21 jours",
      }),
    ]);
    expect(forEntry(cited, "wp", "drawing", []).client_review).toEqual({
      value: 21,
      level: "contract",
    });
  });
});

describe("the basis of a value", () => {
  it("states the window, the fallback and the override", () => {
    expect(basisOf(row("client_review", 14, { openCounted: 1 }))).toEqual({
      kind: "scope",
      n: 6,
      total: 6,
      open: 1,
      excluded: 0,
    });
    expect(basisOf(row("client_review", 14, { level: "kind", total: 2 }))).toMatchObject({
      kind: "kind",
      n: 9,
      total: 9,
    });
    expect(
      basisOf(
        row("client_review", 28, {
          level: "override",
          overrideReason: "Holidays",
          calibratedValue: 14,
        }),
      ),
    ).toMatchObject({ kind: "override", reason: "Holidays", calibrated: 14 });
    expect(
      basisOf(row("client_review", null, { level: "none", kindTotal: 3, calibratedValue: null })),
    ).toEqual({ kind: "none", kindTotal: 3, m: 5 });
  });
});
