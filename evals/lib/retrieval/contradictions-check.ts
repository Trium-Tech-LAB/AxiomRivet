// Contradiction sets of the retrieval bench (evals/RETRIEVAL.md, sections 11 and 12): their
// mechanical check, with no database. An item that fails goes back to its author and is never
// edited here.
import {
  CONTRADICTION_SETS,
  type ContradictionItem,
  type ContradictionSet,
  type CorpusPiece,
  type Stratum,
} from "./contradiction-sets.ts";

/** The strata whose item needs two passages that disagree. */
export const CONTRADICTION_STRATA: readonly Stratum[] = ["minute", "change_order", "ccap"];

export type Reject = { id: string; rule: string; detail: string };

const words = (text: string) => text.trim().split(/\s+/).filter(Boolean).length;
// The banned verdict words of every locale, and the wording of an opinion asked for.
const VERDICT = /\b(conformes?|conformité|compliant|conforming|valides?|acceptables?|correct)\b/i;

/** Every body line of the corpus that holds the text, as piece key and section number. */
function linesHolding(
  corpus: readonly CorpusPiece[],
  text: string,
): { piece: string; section: string }[] {
  return corpus.flatMap((p) =>
    p.sections.flatMap((s) =>
      s.body.filter((line) => line.includes(text)).map(() => ({ piece: p.key, section: s.number })),
    ),
  );
}

/** Shape, counts, the corpus and the passages: no database. */
export function contradictionRejects(
  items: readonly ContradictionItem[] = CONTRADICTION_SETS.v1.items,
  corpus: readonly CorpusPiece[] = CONTRADICTION_SETS.v1.corpus,
  strata: ContradictionSet["strata"] = CONTRADICTION_SETS.v1.strata,
): Reject[] {
  const out: Reject[] = [];
  const pieces = new Map(corpus.map((p) => [p.key, p]));
  if (pieces.size !== corpus.length)
    out.push({ id: "-", rule: "corpus", detail: "a piece key is used twice" });
  for (const p of corpus) {
    const numbers = p.sections.map((s) => s.number);
    if (new Set(numbers).size !== numbers.length)
      out.push({ id: p.key, rule: "corpus", detail: "a section number is used twice" });
    for (const s of p.sections)
      for (const line of [s.title, ...s.body]) {
        if (line.includes(" ") || line.includes(" "))
          out.push({ id: p.key, rule: "corpus", detail: `${s.number}: a non-breaking space` });
        if (VERDICT.test(line))
          out.push({ id: p.key, rule: "corpus", detail: `${s.number}: a verdict word` });
      }
  }
  const kinds = (kind: CorpusPiece["kind"]) => corpus.filter((p) => p.kind === kind).length;
  if (kinds("cctp") !== 1 || kinds("ccap") !== 1)
    out.push({ id: "-", rule: "corpus", detail: "one CCTP and one CCAP" });

  const ids = new Set<string>();
  const subjects = new Set<string>();
  for (const [i, item] of items.entries()) {
    const reject = (rule: string, detail: string) => out.push({ id: item.id, rule, detail });
    if (item.id !== `K${String(i + 1).padStart(3, "0")}`) reject("id", "not in order");
    if (ids.has(item.id)) reject("id", "duplicate");
    ids.add(item.id);
    if (!(item.stratum in strata)) reject("stratum", "unknown");
    const n = words(item.question);
    if (n < 6 || n > 16 || !item.question.trim().endsWith("?"))
      reject("question", `${n} words, or no question mark`);
    if (VERDICT.test(item.question)) reject("question", "asks for a verdict");
    const contradiction = CONTRADICTION_STRATA.includes(item.stratum);
    const laterSide = item.stratum === "minute" || item.stratum === "change_order";
    if (laterSide !== (item.wording !== null))
      reject("wording", "set for minute and change_order only");

    const expectedGroups = item.stratum === "one_piece" ? 3 : item.stratum === "control" ? 1 : 2;
    if (item.groups.length !== expectedGroups)
      reject("groups", `${item.groups.length} groups, expected ${expectedGroups}`);
    const placed: { piece: string; section: string; kind: string }[][] = [];
    for (const group of item.groups) {
      if (group.length === 0) reject("groups", "an empty group");
      const here: { piece: string; section: string; kind: string }[] = [];
      for (const p of group) {
        const piece = pieces.get(p.piece);
        if (!piece) {
          reject("passage", `unknown piece ${p.piece}`);
          continue;
        }
        if (words(p.passage) < 6) reject("passage", "fewer than 6 words");
        if (item.question.includes(p.passage)) reject("question", "copies a passage");
        const found = linesHolding(corpus, p.passage);
        if (found.length !== 1) reject("passage", `in ${found.length} body lines of the corpus`);
        else if (found[0]?.piece !== p.piece) reject("passage", `found in ${found[0]?.piece}`);
        else here.push({ piece: p.piece, section: found[0].section, kind: piece.kind });
        const key = `${p.piece}|${p.passage}`;
        if (contradiction && subjects.has(key)) reject("passage", "used by another item");
        if (contradiction) subjects.add(key);
      }
      placed.push(here);
    }
    const kindsOf = (g: number) => new Set((placed[g] ?? []).map((x) => x.kind));
    if (item.stratum === "minute" || item.stratum === "change_order") {
      const later = item.stratum === "minute" ? "meeting_minutes" : "change_order";
      if (!kindsOf(0).has("cctp") || kindsOf(0).size !== 1)
        reject("groups", "first side: the CCTP");
      if (!kindsOf(1).has(later) || kindsOf(1).size !== 1)
        reject("groups", `second side: ${later}`);
    }
    if (item.stratum === "ccap") {
      const sides = [...kindsOf(0), ...kindsOf(1)].sort().join(",");
      if (sides !== "ccap,cctp") reject("groups", "one side in the CCAP, the other in the CCTP");
    }
    if (item.stratum === "one_piece") {
      const all = placed.flat();
      if (all.some((x) => x.kind !== "cctp")) reject("groups", "every passage in the CCTP");
      const sections = placed.map((g) => new Set(g.map((x) => x.section)));
      const firsts = sections.map((s) => [...s][0]);
      if (new Set(firsts).size !== 3) reject("groups", "three different sections");
    }
  }
  for (const [stratum, n] of Object.entries(strata)) {
    const got = items.filter((i) => i.stratum === stratum).length;
    if (got !== n) out.push({ id: "-", rule: "count", detail: `${stratum} ${got}, expected ${n}` });
  }
  return out;
}

/** The check of a whole set. */
export const setRejects = (set: ContradictionSet): Reject[] =>
  contradictionRejects(set.items, set.corpus, set.strata);
