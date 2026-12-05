import { describe, expect, it } from "vitest";
import { en } from "@/i18n/en";
import { fr } from "@/i18n/fr";
import { hoursOffered, type Order } from "@/lib/orders/orders.server";

// R13 and R12's declared hours: the hours field follows the entry's latest order, and no text of
// the orders, the office's view or the register's exchange with it speaks of money or a rate (D3).

const order = (id: string, entries: string[], clause: Order["clause"], hoursClause = true) =>
  ({
    id,
    hoursClause,
    clause,
    entries: entries.map((entryId) => ({ entryId })),
  }) as Order;

describe("the declared-hours field", () => {
  it("is offered only under the accepted clause of the entry's latest order", () => {
    const offered = hoursOffered([
      order("1", ["a", "b", "c"], "accepted"),
      // A later order of b refuses the clause; one of c carries none.
      order("2", ["b"], "refused"),
      order("3", ["c"], null, false),
      order("4", ["d"], null),
    ]);
    expect([...offered]).toEqual(["a"]);
  });
});

const strings = (node: unknown): string[] =>
  typeof node === "string"
    ? [node]
    : Object.values(node as Record<string, unknown>).flatMap((v) => strings(v));

describe("orders carry no amount", () => {
  it("no catalog text of the orders, the office's view or our exchange names money or a rate", () => {
    for (const c of [en, fr]) {
      const texts = [c.orders, c.office, c.register.office].flatMap(strings);
      expect(texts.length).toBeGreaterThan(40);
      expect(
        texts.filter((s) =>
          /[€$£]|\brates?\b|hourly|price|cost|\beur\b|\btaux\b|horaire|\bprix\b|tarif|co[uû]t/i.test(
            s,
          ),
        ),
      ).toEqual([]);
    }
  });
});
