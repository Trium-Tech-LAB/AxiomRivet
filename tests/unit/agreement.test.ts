import { describe, expect, it } from "vitest";
import { type AxisValues, axisAgreement } from "../../evals/lib/agreement.ts";

const run = (technicalMerit: string, contractStatus: string): AxisValues => ({
  technicalMerit,
  contractStatus,
});
const UND = run("undetermined", "undetermined");

describe("axisAgreement", () => {
  it("counts the comments whose three runs agree, per axis and on both", () => {
    const result = axisAgreement([
      // Same on both axes.
      [run("justified", "in_scope"), run("justified", "in_scope"), run("justified", "in_scope")],
      // Disagrees on the technical merit only.
      [run("justified", "in_scope"), run("unjustified", "in_scope"), run("justified", "in_scope")],
      // Disagrees on both.
      [
        run("justified", "in_scope"),
        run("unjustified", "disputed"),
        run("partially_justified", "in_scope"),
      ],
    ]);
    expect(result.runs).toBe(3);
    expect(result.all).toEqual({
      technicalMerit: { numerator: 1, denominator: 3 },
      contractStatus: { numerator: 2, denominator: 3 },
      both: { numerator: 1, denominator: 3 },
    });
    expect(result.determined).toEqual(result.all);
  });

  it("restricts the second figure to comments that are not undetermined in every run", () => {
    const result = axisAgreement([
      [UND, UND, UND], // stable only because nothing is said
      [UND, UND, UND],
      [run("justified", "in_scope"), run("justified", "in_scope"), run("justified", "in_scope")],
      // Determined on the technical merit in one run only: counted there, and it disagrees.
      [run("undetermined", "in_scope"), run("justified", "in_scope"), UND],
    ]);
    expect(result.all.both).toEqual({ numerator: 3, denominator: 4 });
    expect(result.determined).toEqual({
      technicalMerit: { numerator: 1, denominator: 2 },
      contractStatus: { numerator: 1, denominator: 2 },
      both: { numerator: 1, denominator: 2 },
    });
  });

  it("gives 0/0 when every comment is undetermined in every run", () => {
    const result = axisAgreement([
      [UND, UND],
      [UND, UND],
    ]);
    expect(result.all.both).toEqual({ numerator: 2, denominator: 2 });
    expect(result.determined.both).toEqual({ numerator: 0, denominator: 0 });
    expect(result.determined.technicalMerit).toEqual({ numerator: 0, denominator: 0 });
  });

  it("leaves out a comment that has fewer runs than the others, and handles no comment", () => {
    const result = axisAgreement([
      [run("justified", "in_scope"), run("justified", "in_scope")],
      [run("justified", "in_scope")],
    ]);
    expect(result.runs).toBe(2);
    expect(result.all.both).toEqual({ numerator: 1, denominator: 1 });
    expect(axisAgreement([])).toMatchObject({ runs: 0, all: { both: { denominator: 0 } } });
  });
});
