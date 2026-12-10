// R98: the supplies of a project's equipment, read with the caller's own session. The equipment's
// policies decide what an account reads: our full accounts everything, a limited one its work
// packages, a design office nothing (R11).

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../database.types";
import { DurationTable } from "../register/calibration";
import { type RegisterRow, statusOf } from "../register/rank";
import {
  type Calibration,
  entryDurations,
  readCalibration,
  readRegister,
} from "../register/register.server";
import { all } from "../tags/tags.server";
import { type Supply, type SupplyIn, supplyOf } from "./build";

type Client = SupabaseClient<Database>;

/** The supplies in force (the latest row of each piece of equipment), with their derived days. */
export async function readSupplies(
  supabase: Client,
  projectId: string,
  read?: { register: RegisterRow[]; calibration: Calibration },
): Promise<Supply[]> {
  const [equipment, lines, supplies] = await Promise.all([
    all((from, to) =>
      supabase
        .from("equipment")
        .select("id, work_package_id, tag")
        .eq("project_id", projectId)
        .order("id")
        .range(from, to),
    ),
    all((from, to) =>
      supabase
        .from("equipment_line")
        .select("equipment_id, designation, datasheet_entry_id, seq")
        .eq("project_id", projectId)
        .order("seq")
        .range(from, to),
    ),
    all((from, to) =>
      supabase
        .from("equipment_supply")
        .select("equipment_id, needed_on, lead_weeks, ordered_on, seq")
        .eq("project_id", projectId)
        .order("seq")
        .range(from, to),
    ),
  ]);
  if (supplies.length === 0) return [];
  const calibration = read?.calibration ?? (await readCalibration(supabase, projectId));
  const register =
    read?.register ?? (await readRegister(supabase, projectId, Promise.resolve(calibration)));
  const table = new DurationTable(calibration.rows);
  // Ordered by seq: the last one written wins.
  const lineOf = new Map(lines.map((l) => [l.equipment_id, l]));
  const supplyOfEquipment = new Map(supplies.map((s) => [s.equipment_id, s]));
  const entryOf = new Map(register.map((r) => [r.entryId, r]));
  const out: Supply[] = [];
  for (const q of equipment) {
    const s = supplyOfEquipment.get(q.id);
    if (!s) continue;
    const line = lineOf.get(q.id);
    const entry = line?.datasheet_entry_id ? entryOf.get(line.datasheet_entry_id) : undefined;
    const input: SupplyIn = {
      equipmentId: q.id,
      tag: q.tag,
      designation: line?.designation ?? "",
      workPackageId: q.work_package_id,
      neededOn: s.needed_on,
      leadWeeks: s.lead_weeks,
      orderedOn: s.ordered_on,
      datasheetHidden: Boolean(line?.datasheet_entry_id) && !entry,
      datasheet: entry
        ? {
            entryId: entry.entryId,
            code: entry.code,
            title: entry.title,
            approved: statusOf(entry) === "validated",
          }
        : null,
      // The datasheet's own durations; without one, those of a datasheet of the package.
      durations: entryDurations(
        calibration,
        table,
        entry ?? { entryId: "", workPackageId: q.work_package_id, kind: "datasheet" },
      ),
    };
    out.push(supplyOf(input, calibration.validated));
  }
  return out.sort(
    (a, b) => a.latestOrderOn.localeCompare(b.latestOrderOn) || a.tag.localeCompare(b.tag),
  );
}
