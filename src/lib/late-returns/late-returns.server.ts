// R95: the indices awaiting the project manager's return, read with the caller's own session (the
// register's policies decide which entries an account reads: a limited account its packages, an
// external account nothing here), with the review duration each entry resolves (R40).

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../database.types";
import { DurationTable } from "../register/calibration";
import { parisToday, type RegisterRow } from "../register/rank";
import {
  type Calibration,
  entryDurations,
  readCalibration,
  readRegister,
} from "../register/register.server";
import { missingReviewers, type Reviewer } from "../reviewers/reviewers";
import {
  type FileReviewers,
  indexKey,
  readFileReviewers,
  readReviewers,
} from "../reviewers/reviewers.server";
import { type ApartReturn, awaitedReturns, type LateReturn, lateReturns } from "./build";

type Client = SupabaseClient<Database>;

export type LateReturnsRead = {
  today: string;
  overdue: LateReturn[];
  apart: ApartReturn[];
  /** The code of each work package, for the lines and the export. */
  packages: Record<string, string>;
};

/** The two lists of R95 from the register rows already read and the calibration they used. */
export function lateReturnsOf(
  register: RegisterRow[],
  calibration: Calibration,
  today: string,
  /** R99: the project's reviewers and the reviewers that returned each index. */
  reviewers?: { list: Reviewer[]; files: FileReviewers },
) {
  const table = new DurationTable(calibration.rows);
  const rows = register.map((r) => {
    const review = entryDurations(calibration, table, r).client_review;
    return { ...r, reviewDays: review?.value ?? null, reviewLevel: review?.level ?? "none" };
  });
  const missingOf = reviewers ? missingFor(reviewers) : undefined;
  return lateReturns(awaitedReturns(rows, missingOf), today, calibration.validated);
}

/** R99: the expected reviewers still to return a row's current index. */
export const awaitedReviewers =
  (reviewers: { list: Reviewer[]; files: FileReviewers }) => (r: RegisterRow) =>
    r.index
      ? missingReviewers(
          reviewers.list,
          reviewers.files.ofIndex.get(indexKey(r.code, r.index)) ?? new Set(),
          r.depositedOn,
        )
      : [];

/** R99: the expected reviewers (labels) still to return a row's current index. */
export const missingFor = (reviewers: { list: Reviewer[]; files: FileReviewers }) => {
  const awaited = awaitedReviewers(reviewers);
  return (r: RegisterRow) => awaited(r).map((x) => x.label);
};

/** The reviewers and the files they returned, for the lists of R95 (our members only). */
export async function readReviewersOfReturns(supabase: Client, projectId: string) {
  const [list, files] = await Promise.all([
    readReviewers(supabase, projectId),
    readFileReviewers(supabase, projectId),
  ]);
  return { list, files };
}

/** Our accounts only: an external design office reads none of the project manager's delays. */
export async function readLateReturns(
  supabase: Client,
  projectId: string,
  today = parisToday(),
  calibrationRead?: Promise<Calibration>,
): Promise<LateReturnsRead | null> {
  const level = await supabase.rpc("access_level", { p_project_id: projectId });
  if (level.error) throw new Error(level.error.message);
  if (level.data !== "full" && level.data !== "limited") return null;
  const calibration = await (calibrationRead ?? readCalibration(supabase, projectId));
  const [register, packages, reviewers] = await Promise.all([
    readRegister(supabase, projectId, Promise.resolve(calibration)),
    supabase.from("work_package").select("id, code").eq("project_id", projectId),
    readReviewersOfReturns(supabase, projectId),
  ]);
  if (packages.error) throw new Error(packages.error.message);
  return {
    today,
    ...lateReturnsOf(register, calibration, today, reviewers),
    packages: Object.fromEntries((packages.data ?? []).map((w) => [w.id, w.code])),
  };
}
