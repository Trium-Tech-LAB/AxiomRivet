// R98: long-lead supplies on the equipment list. Pure: from the supply a person recorded on a piece
// of equipment (the day needed on site, the lead time in weeks, the order day once placed) and the
// review durations its datasheet resolves (R39, R40), the two derived days and the two lists of
// the equipment screen and the steering view. Three dates and a number of weeks: no price, no
// supplier, no order number.

import { reviewSourceOf } from "../late-returns/build";
import type { Level } from "../register/calibration";
import { type Durations, type LatestSubmission, latestSubmission } from "../register/rank";

/** The two lists, in the order the screens show them. */
export const SUPPLY_LISTS = ["order_late", "to_order_soon"] as const;
export type SupplyList = (typeof SUPPLY_LISTS)[number];

/** The datasheet of the equipment line, as the register states it to the reader. */
export type SupplyDatasheet = {
  entryId: string;
  code: string;
  title: string;
  /** The register's status of the entry is `validated`. */
  approved: boolean;
};

export type SupplyIn = {
  equipmentId: string;
  tag: string;
  designation: string;
  workPackageId: string;
  neededOn: string;
  leadWeeks: number;
  orderedOn: string | null;
  /** Null: the line names no datasheet, or the reader does not read it (`datasheetHidden`). */
  datasheet: SupplyDatasheet | null;
  /** The line names a datasheet the reader does not read: counted as not approved. */
  datasheetHidden: boolean;
  /** The review duration and resubmission margin the datasheet (or the package) resolves. */
  durations: Durations;
};

export type Supply = SupplyIn & {
  /** The day needed on site minus the lead time. */
  latestOrderOn: string;
  /**
   * The latest day to order minus the review duration and the margin (R39), with sources. Its
   * `neededOn` is the latest day to order (the day the datasheet must be approved by), not the
   * day needed on site.
   */
  latestSend: LatestSubmission;
};

const DAY = 86_400_000;
const time = (day: string) => Date.parse(`${day}T00:00:00Z`);
const plusDays = (day: string, days: number) =>
  new Date(time(day) + days * DAY).toISOString().slice(0, 10);

/** The latest day to order: the day needed on site minus the lead time, in whole weeks. */
export const latestOrderOn = (neededOn: string, leadWeeks: number) =>
  plusDays(neededOn, -7 * leadWeeks);

/** The two derived days of one supply. */
export function supplyOf(input: SupplyIn, calibrationValidated: boolean): Supply {
  const latestOrder = latestOrderOn(input.neededOn, input.leadWeeks);
  // latestSubmission returns a value whenever it is given a day.
  const latestSend = latestSubmission(
    latestOrder,
    input.durations,
    calibrationValidated,
  ) as LatestSubmission;
  return { ...input, latestOrderOn: latestOrder, latestSend };
}

/**
 * The lines to order within the project's "due soon" days whose datasheet is not approved, and the
 * lines whose latest day to order has passed with no order day. A line with an order day is in
 * neither.
 */
export function supplyLists(
  supplies: Supply[],
  today: string,
  dueSoonDays: number,
): Record<SupplyList, Supply[]> {
  const soon = plusDays(today, dueSoonDays);
  const open = supplies.filter((s) => s.orderedOn === null);
  return {
    order_late: open.filter((s) => s.latestOrderOn < today),
    to_order_soon: open.filter(
      (s) => s.latestOrderOn >= today && s.latestOrderOn <= soon && !s.datasheet?.approved,
    ),
  };
}

/** Where a duration of the latest day to send comes from, or null when none is set. */
export const durationSource = (level: Level) => reviewSourceOf(level);
