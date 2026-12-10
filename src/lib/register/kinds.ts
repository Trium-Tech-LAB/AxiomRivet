// The kinds of document of the register (public.register_kind), in the order the screens list
// them: the one list every screen, schema and export reads, checked complete against the enum.

import type { Database } from "../database.types";

type Enum = Database["public"]["Enums"]["register_kind"];

export const REGISTER_KINDS = [
  "drawing",
  "calculation_note",
  "datasheet",
  "method_statement",
  // R100, part 2: a list of control points (building management system).
  "points_list",
  "other",
] as const satisfies readonly Enum[];
export type RegisterKind = (typeof REGISTER_KINDS)[number];

// A kind added to the enum and not listed here fails the type check.
type Missing = Exclude<Enum, RegisterKind>;
export const REGISTER_KINDS_COMPLETE: [Missing] extends [never] ? true : never = true;
