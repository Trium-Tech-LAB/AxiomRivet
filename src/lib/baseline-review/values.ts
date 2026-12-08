// R81: values that differ between pieces, found by the server, never by the model. Pure.
//
// Two requirements (proposed or validated) are paired only when they name the same object: the
// same equipment tag, or, when neither names equipment, the same article number on a CCTP and a
// DPGF row of one work package, when neither names a room, a zone or a level: an article is the
// identity of what it covers only while no narrower place is named.
// A general value and a value for one room or one piece of equipment are different objects and
// are never paired. Values are compared exactly, in the base unit of their dimension, with the
// same quantity kind and the same comparator; a unit the server cannot convert is never compared.

import { tagsIn } from "../calc-note/numbers";
import { rational } from "../datasheet/compare";
import { leadingArticle, normalArticle } from "./articles";

export type StatedRequirement = {
  versionId: string;
  requirementId: string;
  fragmentId: string;
  documentId: string;
  pieceKind: string;
  workPackageId: string | null;
  /** The article of the fragment (CCTP heading), or the number a DPGF row starts with. */
  article: string | null;
  passage: string;
  status: "proposed" | "validated";
  quantityKind: string;
  comparator: string;
  threshold: string;
  unit: string;
};

export type DifferingValues = {
  object: string;
  quantityKind: string;
  comparator: string;
  workPackageId: string | null;
  sides: StatedRequirement[];
};

/** The objects a requirement names: its tags, and its article when it is a CCTP or a DPGF row. */
export function objectsOf(r: StatedRequirement): string[] {
  const objects = tagsIn(r.passage).map((t) => `tag:${t}`);
  const article =
    r.pieceKind === "dpgf"
      ? r.article
        ? normalArticle(r.article)
        : leadingArticle(r.passage)
      : r.pieceKind === "cctp" && r.article
        ? normalArticle(r.article)
        : null;
  // An article covering several pieces of equipment is no single object: a requirement that names
  // its equipment is paired by that tag only, never by its article.
  if (article && objects.length === 0 && !namesPlace(r.passage))
    objects.push(`art:${r.workPackageId ?? "common"}:${article}`);
  return objects;
}

/**
 * A room, a zone or a level named in the passage (French or English words, whole words only):
 * such a value is for that place, not for the whole article.
 */
const PLACE = new RegExp(
  `(?<![\\p{L}\\d])(${[
    "bureaux?",
    "salles?",
    "loca(?:l|ux)",
    "chambres?",
    "logements?",
    "pi[eè]ces?",
    "zones?",
    "niveaux?",
    "[eé]tages?",
    "couloirs?",
    "circulations?",
    "halls?",
    "cuisines?",
    "sanitaires?",
    "wc",
    "vestiaires?",
    "ateliers?",
    "appartements?",
    "rooms?",
    "offices?",
    "floors?",
    "levels?",
    "storeys?",
    "corridors?",
    "kitchens?",
    "toilets?",
    "lobby",
    "apartments?",
    "flats?",
  ].join("|")})(?![\\p{L}\\d])`,
  "iu",
);

export const namesPlace = (passage: string) => PLACE.test(passage);

const same = (a: [bigint, bigint], b: [bigint, bigint]) => a[0] * b[1] === b[0] * a[1];

/**
 * At most 50 sides, the limit of a finding's sources: one side of every distinct value first, so
 * that the values that differ are always shown and in the finding's digest, then the others in
 * order.
 */
function keptSides(sides: StatedRequirement[], values: [bigint, bigint][]) {
  const first: number[] = [];
  values.forEach((v, i) => {
    if (!first.some((j) => same(values[j] as [bigint, bigint], v))) first.push(i);
  });
  const rest = sides.map((_, i) => i).filter((i) => !first.includes(i));
  return [...first, ...rest]
    .slice(0, 50)
    .sort((a, b) => a - b)
    .map((i) => sides[i] as StatedRequirement);
}

/** One finding per object, quantity kind and comparator whose sides state more than one value. */
export function findDifferingValues(requirements: StatedRequirement[]): DifferingValues[] {
  const groups = new Map<string, { object: string; sides: StatedRequirement[] }>();
  for (const r of requirements) {
    if (!rational(r.threshold, r.unit)) continue;
    for (const object of objectsOf(r)) {
      const key = `${object}|${r.quantityKind}|${r.comparator}`;
      const group = groups.get(key) ?? { object, sides: [] };
      if (!group.sides.some((s) => s.versionId === r.versionId)) group.sides.push(r);
      groups.set(key, group);
    }
  }
  const out: DifferingValues[] = [];
  for (const [key, { object, sides }] of groups) {
    // A pair needs two pieces, or two articles of one piece (never one fragment against itself).
    const places = new Set(sides.map((s) => `${s.documentId}|${s.article ?? s.fragmentId}`));
    if (places.size < 2) continue;
    const values = sides.map((s) => rational(s.threshold, s.unit) as [bigint, bigint]);
    const first = values[0];
    if (!first || values.every((v) => same(v, first))) continue;
    // An article pair lives in one work package by construction; a tag may cross packages.
    const packages = new Set(sides.map((s) => s.workPackageId));
    const [, quantityKind = "", comparator = ""] = key.split("|").slice(-3);
    out.push({
      object,
      quantityKind,
      comparator,
      workPackageId: packages.size === 1 ? (sides[0]?.workPackageId ?? null) : null,
      sides: keptSides(sides, values),
    });
  }
  return out;
}
