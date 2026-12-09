import { beforeAll, describe, expect, it } from "vitest";
import { type EarlierItem, type LaterItem, matchCarry } from "@/lib/calc-note/carry";
import { type NoteReading, readCalculationNote } from "@/lib/calc-note/read";
import { CARRY_A, CARRY_B, carryNote } from "../fixtures/carry-notes";

// R96: the server finds each decided item of a note's previous index in its new index, without a
// model; the lists hold exactly the planted items.

let a: NoteReading;
let b: NoteReading;

beforeAll(async () => {
  a = await readCalculationNote(await carryNote("A", CARRY_A));
  b = await readCalculationNote(await carryNote("B", CARRY_B));
});

/** A decided item of A, cited from its row as R19 would cite it. */
function earlier(ordinal: number, quantity = `item ${ordinal}`): EarlierItem {
  const value = a.values.find((v) => v.fragment === ordinal);
  if (!value) throw new Error(`no value on row ${ordinal}`);
  const text = a.fragments.find((f) => f.ordinal === ordinal)?.text ?? "";
  return {
    itemId: `a${ordinal}`,
    rowId: `ra${ordinal}`,
    quantity,
    value: value.value,
    unit: value.unit,
    passage: text.slice(0, text.indexOf(value.passage) + value.passage.length),
    fragmentOrdinal: ordinal,
    carriedItemId: null,
    word: null,
  };
}

const fragmentsB = () =>
  b.fragments.map((f) => ({ id: `fb${f.ordinal}`, ordinal: f.ordinal, text: f.text }));

function later(ordinal: number, status: LaterItem["status"] = "proposed"): LaterItem {
  const value = b.values.find((v) => v.fragment === ordinal);
  if (!value) throw new Error(`no value on row ${ordinal}`);
  const text = b.fragments.find((f) => f.ordinal === ordinal)?.text ?? "";
  return {
    itemId: `b${ordinal}`,
    rowId: `rb${ordinal}`,
    status,
    origin: "llm",
    quantity: `line ${ordinal}`,
    value: value.value,
    unit: value.unit,
    passage: text.slice(0, text.indexOf(value.passage) + value.passage.length),
    fragmentId: `fb${ordinal}`,
    carried: false,
  };
}

const ids = (items: { itemId: string }[]) => items.map((i) => i.itemId).sort();

describe("note carry-over matching (R96)", () => {
  it("puts each planted item in its list: six unchanged, two changed, one gone, one new", () => {
    const items = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((o) => earlier(o));
    const lists = matchCarry(items, a.values, b.values, fragmentsB(), [later(5)]);
    expect(ids(lists.unchanged.map((u) => u.earlier))).toEqual([
      "a1",
      "a3",
      "a4",
      "a6",
      "a8",
      "a9",
    ]);
    expect(ids(lists.changed.map((c) => c.earlier))).toEqual(["a2", "a7"]);
    expect(lists.changed.map((c) => [c.earlier.value, c.value])).toEqual([
      ["4", "5"],
      ["1500", "1800"],
    ]);
    expect(ids(lists.gone)).toEqual(["a5"]);
    expect(ids(lists.added)).toEqual(["b5"]);
    expect([...lists.repeated, ...lists.byHand, ...lists.disposed]).toEqual([]);
    // Each unchanged line is cited from B's own fragment, which holds A's passage exactly.
    for (const u of lists.unchanged) {
      const fragment = fragmentsB().find((f) => f.id === u.fragmentId);
      expect(fragment?.text.includes(u.earlier.passage)).toBe(true);
    }
  });

  it("carries onto B's proposal on the same passage, and leaves a decided one to a person", () => {
    const items = [earlier(1), earlier(3)];
    const proposed = matchCarry(items, a.values, b.values, fragmentsB(), [later(1)]);
    expect(proposed.unchanged.find((u) => u.earlier.itemId === "a1")?.proposal?.itemId).toBe("b1");
    expect(proposed.added).toEqual([]);
    const decided = matchCarry(items, a.values, b.values, fragmentsB(), [later(1, "validated")]);
    expect(ids(decided.unchanged.map((u) => u.earlier))).toEqual(["a3"]);
    expect(decided.changed.map((c) => [c.earlier.itemId, c.later?.itemId])).toEqual([["a1", "b1"]]);
  });

  it("leaves to a person what is found twice, or was not read in A, or is already disposed of", () => {
    const twice = {
      ...b.values.find((v) => v.fragment === 1),
      fragment: 5,
    } as (typeof b.values)[0];
    const lists = matchCarry(
      [
        earlier(1),
        { ...earlier(2), value: "4.5" },
        { ...earlier(3), carriedItemId: "b3" },
        { ...earlier(4), word: "withdrawn" },
      ],
      a.values,
      [...b.values, twice],
      fragmentsB(),
      [],
    );
    expect(ids(lists.repeated)).toEqual(["a1"]);
    expect(ids(lists.byHand)).toEqual(["a2"]);
    expect(ids(lists.disposed)).toEqual(["a3", "a4"]);
    expect(lists.unchanged).toEqual([]);
  });

  it("never finds unchanged a value of B that reads two ways", () => {
    const values = b.values.map((v) => (v.fragment === 1 ? { ...v, ambiguous: true } : v));
    const lists = matchCarry([earlier(1)], a.values, values, fragmentsB(), []);
    expect(lists.unchanged).toEqual([]);
    expect(lists.changed.map((c) => [c.earlier.itemId, c.ambiguous])).toEqual([["a1", true]]);
  });
});
