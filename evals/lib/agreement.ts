// Run-to-run stability: how often N assessments of the same comment give the same axes.
import type { Rate } from "./score.ts";

export interface AxisValues {
  technicalMerit: string;
  contractStatus: string;
}

export interface AxisAgreement {
  technicalMerit: Rate;
  contractStatus: Rate;
  both: Rate;
}

export interface AgreementResult {
  /** N: the largest number of runs of one comment. Comments with fewer runs are left out. */
  runs: number;
  /** Comments whose N runs all give the same value, over all comments with N runs. */
  all: AxisAgreement;
  /**
   * The same over the comments that are not undetermined in every run: per axis, the axis; for
   * both, at least one of the two axes.
   */
  determined: AxisAgreement;
}

const UNDETERMINED = "undetermined";

export function axisAgreement(runsPerComment: AxisValues[][]): AgreementResult {
  const runs = Math.max(0, ...runsPerComment.map((r) => r.length));
  const complete = runs === 0 ? [] : runsPerComment.filter((r) => r.length === runs);
  const empty = (): AxisAgreement => ({
    technicalMerit: { numerator: 0, denominator: 0 },
    contractStatus: { numerator: 0, denominator: 0 },
    both: { numerator: 0, denominator: 0 },
  });
  const result = { runs, all: empty(), determined: empty() };
  const count = (rate: Rate, counted: boolean, agrees: boolean) => {
    if (!counted) return;
    rate.denominator++;
    if (agrees) rate.numerator++;
  };
  for (const comment of complete) {
    const same = (axis: keyof AxisValues) => comment.every((r) => r[axis] === comment[0]?.[axis]);
    const open = (axis: keyof AxisValues) => comment.some((r) => r[axis] !== UNDETERMINED);
    const technical = same("technicalMerit");
    const contract = same("contractStatus");
    for (const [target, counted] of [
      [result.all, { technicalMerit: true, contractStatus: true, both: true }],
      [
        result.determined,
        {
          technicalMerit: open("technicalMerit"),
          contractStatus: open("contractStatus"),
          both: open("technicalMerit") || open("contractStatus"),
        },
      ],
    ] as const) {
      count(target.technicalMerit, counted.technicalMerit, technical);
      count(target.contractStatus, counted.contractStatus, contract);
      count(target.both, counted.both, technical && contract);
    }
  }
  return result;
}
