import type { Database } from "../database.types";

type PieceKindValue = Database["public"]["Enums"]["piece_kind"];

/** Kinds a regulation or a standard is imported as (R17); never part of the contract baseline. */
export const REFERENCE_KINDS = [
  "regulation",
  "mandatory_standard",
  "voluntary_standard",
] as const satisfies readonly PieceKindValue[];
export type ReferenceKind = (typeof REFERENCE_KINDS)[number];

/** Standards: protected by copyright and their publisher's licence. A regulation is not. */
export const STANDARD_KINDS = [
  "mandatory_standard",
  "voluntary_standard",
] as const satisfies readonly ReferenceKind[];

export const isStandardKind = (kind: string | null | undefined): boolean =>
  (STANDARD_KINDS as readonly string[]).includes(kind ?? "");

export type ReferenceMode = Database["public"]["Enums"]["reference_mode"];

/** The deployment's settings in force, as the database narrows them (reference_settings()). */
export type ReferenceSettings = {
  mode: ReferenceMode;
  modelPassages: boolean;
  externalPartyReads: boolean;
};

/** The public default: references only, both switches off. */
export const DEFAULT_REFERENCE_SETTINGS: ReferenceSettings = {
  mode: "reference_only",
  modelPassages: false,
  externalPartyReads: false,
};

/** A clause number as the database keeps it (reference_clause.clause). */
export const CLAUSE_PATTERN = /^[0-9A-Z]{1,4}(\.[0-9A-Z]{1,4}){0,7}$/;
