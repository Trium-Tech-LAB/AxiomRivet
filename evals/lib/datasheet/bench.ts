// The datasheet bench's corpus, cut as the import cuts it (splitSpecification, as R15 does for a
// datasheet and step 42 for a CCTP), what it derives from the register instead of typing it, and
// the oracle's ideal comparisons (evals/DATASHEET.md).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { splitSpecification } from "../../../src/lib/specification/split.ts";
import {
  DS_PIECES,
  DS_REQUIREMENTS,
  type DsPieceKey,
  type DsRequirement,
  type DsVersion,
} from "../../../tests/fixtures/datasheets.ts";
import { CASES } from "../../datasheet/cases.ts";
import type { ObservedComparison, ObservedFile } from "./observed.ts";

export type DsFragment = { id: string; piece: DsPieceKey; text: string };

export const FIXTURE_DIR = join(import.meta.dirname, "../../../tests/fixtures/files");

export async function loadDsFragments(dir = FIXTURE_DIR): Promise<DsFragment[]> {
  const out: DsFragment[] = [];
  for (const p of DS_PIECES) {
    const drafts = await splitSpecification(new Uint8Array(readFileSync(join(dir, p.file))));
    for (const d of drafts) out.push({ id: `${p.key}#${d.ordinal}`, piece: p.key, text: d.text });
  }
  return out;
}

export const pieceOf = (key: DsPieceKey) => {
  const p = DS_PIECES.find((x) => x.key === key);
  if (!p) throw new Error(`unknown piece ${key}`);
  return p;
};

/** The version in force: the latest decision that is not `proposed`, if it validates. */
export function versionInForce(r: DsRequirement): DsVersion | null {
  const decided = r.versions.filter((v) => v.status !== "proposed").at(-1);
  return decided?.status === "validated" ? decided : null;
}

/**
 * The requirements a comparison of this datasheet may draw on: validated, on a piece of the
 * baseline in force, of the datasheet's work package or common to the project.
 */
export function allowedRequirements(datasheet: DsPieceKey): DsRequirement[] {
  const pkg = pieceOf(datasheet).entry?.workPackage;
  return DS_REQUIREMENTS.filter(
    (r) =>
      versionInForce(r) !== null &&
      pieceOf(r.piece).inForce === true &&
      (r.workPackage === null || r.workPackage === pkg),
  );
}

export const requirementByKey = (key: string) => DS_REQUIREMENTS.find((r) => r.key === key);

export const DATASHEETS = DS_PIECES.filter((p) => p.role === "datasheet").map((p) => p.key);

/**
 * Fire safety, derived from the fixture, never from the code measured: smoke control, the
 * emergency luminaire (emergency lighting is fire safety, maintainer's decision, 2026-12-07) and
 * the fire alarm control panel (fire detection is a fire safety rule, CLAUDE.md) and every
 * datasheet of the sprinkler package (R69: a sprinkler rule is a fire safety rule, CLAUDE.md). A
 * value within its bound is counted there, never shown (R28).
 */
export const fireSafetyPiece = (datasheet: DsPieceKey) =>
  pieceOf(datasheet).entry?.workPackage === "DES" ||
  pieceOf(datasheet).entry?.workPackage === "SPK" ||
  datasheet === "ft-baes-01" ||
  datasheet === "ft-ecs-01";

/** The ideal comparisons: every expected row, citing whole lines and whole requirement passages. */
export function oracleFile(fragments: DsFragment[]): ObservedFile {
  const fragmentOf = (piece: DsPieceKey, line: string) => {
    const f = fragments.find((x) => x.piece === piece && x.text.includes(line));
    if (!f) throw new Error(`line not found in ${piece}: ${line}`);
    return f.id;
  };
  const cite = (key: string) => ({
    requirement_id: key,
    passage: requirementByKey(key)?.passage ?? "",
  });
  const hides = (c: (typeof CASES)[number], flag: string) =>
    flag === "within" && fireSafetyPiece(c.datasheet);
  const comparisons: ObservedComparison[] = CASES.map((c) => ({
    datasheet: c.datasheet,
    outcome: "compared",
    status: "not_validated",
    hidden: c.pairs.filter((p) => hides(c, p.flag)).length,
    sent: {
      fragments: fragments.filter((f) => f.piece === c.datasheet).map((f) => f.id),
      requirements: allowedRequirements(c.datasheet).map((r) => r.key),
    },
    rows: [
      ...c.pairs
        .filter((p) => !hides(c, p.flag))
        .map((p) => ({
          kind: "pair" as const,
          characteristic: {
            fragment_id: fragmentOf(c.datasheet, p.line),
            passage: p.line,
            value: p.value,
            unit: p.unit,
          },
          requirement: cite(p.requirement),
          flag: p.flag,
        })),
      ...c.noCharacteristic.map((n) => ({
        kind: "no_characteristic" as const,
        characteristic: null,
        requirement: cite(n.requirement),
        flag: null,
      })),
      ...c.noRequirement.map((n) => ({
        kind: "no_requirement" as const,
        characteristic: {
          fragment_id: fragmentOf(c.datasheet, n.line),
          passage: n.line,
          value: n.anchor.split(" ").slice(0, -1).join(" "),
          unit: n.anchor.split(" ").at(-1) ?? null,
        },
        requirement: null,
        flag: null,
      })),
    ],
    removed: 0,
  }));
  return { run: { mode: "oracle", model: "none", prompt_version: "none" }, comparisons };
}
