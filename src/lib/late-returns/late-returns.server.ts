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
export function lateReturnsOf(register: RegisterRow[], calibration: Calibration, today: string) {
  const table = new DurationTable(calibration.rows);
  const rows = register.map((r) => {
    const review = entryDurations(calibration, table, r).client_review;
    return { ...r, reviewDays: review?.value ?? null, reviewLevel: review?.level ?? "none" };
  });
  return lateReturns(awaitedReturns(rows), today, calibration.validated);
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
  const [register, packages] = await Promise.all([
    readRegister(supabase, projectId, Promise.resolve(calibration)),
    supabase.from("work_package").select("id, code").eq("project_id", projectId),
  ]);
  if (packages.error) throw new Error(packages.error.message);
  return {
    today,
    ...lateReturnsOf(register, calibration, today),
    packages: Object.fromEntries((packages.data ?? []).map((w) => [w.id, w.code])),
  };
}
