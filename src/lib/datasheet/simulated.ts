// The simulated provider's datasheet reader (LLM_PROVIDER=simulated): deterministic rules, no
// model, no knowledge of the bench. It measures the pipeline with a dumb reader, never a model.
import type { DatasheetProposal } from "../llm";
import { datasheetUnitKind } from "../requirements/values";
import type { DatasheetInput } from "./values";

type Row = DatasheetProposal["rows"][number];
type Characteristic = NonNullable<Row["characteristic"]>;

const TAG = /\b[A-Z]{2,5}-\d{2,3}\b/g;
// A value as written then a unit of the engine's list, on number and word boundaries.
const QUANTITY =
  /(?<![\d.,]|\d[   ])(\d{1,3}(?:[   ]\d{3})+(?:[.,]\d+)?|\d+(?:[.,]\d+)?)[   ]?(m[³3]\/h|m[³3]\/s|l\/s|l\/h|m\/s|[cm]?m[²2]|kpa|pa|bar|kw|w|db\(a\)|mm|cm|m)(?![\p{L}\p{N}/])/giu;
// R55: an electrical unit only as written, in its case ("a" is a French word, "MA" a mega prefix).
const ELECTRICAL =
  /(?<![\d.,]|\d[   ])(\d{1,3}(?:[   ]\d{3})+(?:[.,]\d+)?|\d+(?:[.,]\d+)?)[   ]?(kVA|VA|kV|V|kA|mA|A|lux|lx)(?![\p{L}\p{N}/])/gu;
// R62: the low-current units only as written ("h" and "min" are also letters of words).
const LOW_CURRENT =
  /(?<![\d.,]|\d[   ])(\d{1,3}(?:[   ]\d{3})+(?:[.,]\d+)?|\d+(?:[.,]\d+)?)[   ]?(mAh|Ah|min|h)(?![\p{L}\p{N}/])/gu;
// R69: the sprinkler units, folded (a capital L is the litre; a mega prefix is refused afterwards by
// datasheetUnitKind), longest first so that "l/min/bar0.5" is not read as "l/min".
const SPRINKLER =
  /(?<![\d.,]|\d[   ])(\d{1,3}(?:[   ]\d{3})+(?:[.,]\d+)?|\d+(?:[.,]\d+)?)[   ]?(l\/min\/bar\^?0\.5|l\/min\/m[²2]|l\/min|mm\/min|mbar\/m|kpa\/m|bar\/m|pa\/m|mbar)(?![\p{L}\p{N}/])/giu;

// R78: the piping units, folded: a metre of water column (a space inside is allowed), a litre and a
// loss per metre of pipe. "l/s" and "W/m.K" are left to the lists above (a slash or a letter after
// the unit is never matched here; a joining mark is, and the server refuses the unit that goes on).
const PIPING =
  /(?<![\d.,]|\d[   ])(\d{1,3}(?:[   ]\d{3})+(?:[.,]\d+)?|\d+(?:[.,]\d+)?)[   ]?(m ?ce|w\/m|l)(?![\p{L}\p{N}/])/giu;

const words = (text: string) =>
  new Set(
    (
      text
        .normalize("NFD")
        .replace(/\p{M}/gu, "")
        .toLowerCase()
        .match(/[\p{L}\p{N}]+/gu) ?? []
    ).filter((w) => w.length >= 4 && /\p{L}/u.test(w)),
  );
const overlap = (a: Set<string>, b: Set<string>) => [...a].filter((w) => b.has(w)).length;

function quantities(line: string) {
  return (
    [
      ...line.matchAll(QUANTITY),
      ...line.matchAll(ELECTRICAL),
      ...line.matchAll(LOW_CURRENT),
      ...line.matchAll(SPRINKLER),
      ...line.matchAll(PIPING),
    ]
      .sort((a, b) => a.index - b.index)
      // "12 m CE" is a head, never 12 metres: the length reading of the same number is dropped.
      .filter(
        (m) =>
          !(
            /^m$/i.test(m[2] ?? "") &&
            /^\s*ce(?![\p{L}\p{N}])/iu.test(line.slice(m.index + m[0].length))
          ),
      )
      .flatMap((m) => {
        // datasheetUnitKind refuses a mega prefix ("5 Mm" is not 5 mm).
        const dimension = datasheetUnitKind(m[2] ?? "");
        return dimension ? [{ value: m[1] ?? "", unit: m[2] ?? "", dimension }] : [];
      })
  );
}

/**
 * A requirement concerns the datasheet when both name the same equipment tag; it is paired with
 * the characteristic of its dimension whose sentence shares at least two words with it, or with
 * the only one of that dimension left; otherwise it is listed as without characteristic.
 */
export function simulatedComparison(input: DatasheetInput): DatasheetProposal {
  const tags = new Set(input.fragments.flatMap((f) => f.text.match(TAG) ?? []));
  const lines = input.fragments.flatMap((f) =>
    f.text.split("\n").map((line) => ({ fragment: f.id, line, words: words(line) })),
  );
  const found = lines.flatMap((l) => quantities(l.line).map((q) => ({ ...l, ...q, used: false })));
  const rows: Row[] = [];
  for (const r of input.requirements) {
    if (!(r.passage.match(TAG) ?? []).some((t) => tags.has(t))) continue;
    const requirement = { requirement_id: r.id, passage: r.passage };
    const own = words(r.passage);
    const dimension = quantities(r.passage)[0]?.dimension;
    let characteristic: Characteristic | null = null;
    if (dimension) {
      const candidates = found.filter((c) => !c.used && c.dimension === dimension);
      const best = candidates
        .map((c) => ({ c, score: overlap(own, c.words) }))
        .sort((a, b) => b.score - a.score)[0];
      const chosen = best && best.score >= 2 ? best.c : candidates.length === 1 ? best?.c : null;
      if (chosen) {
        chosen.used = true;
        characteristic = {
          fragment_id: chosen.fragment,
          passage: chosen.line,
          value: chosen.value,
          unit: chosen.unit,
        };
      }
    } else {
      const best = lines
        .map((l) => ({ l, score: overlap(own, l.words) }))
        .sort((a, b) => b.score - a.score)[0];
      if (best && best.score >= 2)
        characteristic = {
          fragment_id: best.l.fragment,
          passage: best.l.line,
          value: "",
          unit: "",
        };
    }
    rows.push({ characteristic, requirement });
  }
  for (const c of found.filter((x) => !x.used))
    rows.push({
      characteristic: { fragment_id: c.fragment, passage: c.line, value: c.value, unit: c.unit },
      requirement: null,
    });
  return { rows };
}
