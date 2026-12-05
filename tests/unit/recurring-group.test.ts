import { describe, expect, it } from "vitest";
import { contentWords } from "@/lib/chains/threads";
import {
  dice,
  proposeAdditions,
  proposeGroups,
  threadUnits,
  type Unit,
  wordSimilar,
} from "@/lib/recurring/group";

// R37b: remarks proposed as recurring groups. Invented remarks.

const remark = (id: string, projectId: string, deliverable: string, text: string, at = id) => ({
  id,
  projectId,
  deliverable: `${projectId}|${deliverable}`,
  text,
  at,
});

describe("recurring groups", () => {
  it("proposes planted similar remarks of two projects as one group, not a dissimilar one", () => {
    const units = threadUnits(
      [
        remark(
          "a",
          "p1",
          "NDC-1",
          "Indiquer le calorifuge des gaines de soufflage en faux plafond.",
        ),
        remark(
          "b",
          "p2",
          "NDC-9",
          "Préciser le calorifuge des gaines de soufflage en faux plafond.",
        ),
        remark("c", "p1", "NDC-2", "Le débit du hall est à reprendre."),
      ],
      [],
    );
    const groups = proposeGroups(units, wordSimilar(units));
    expect(groups.map((g) => g.units.map((u) => u.id).sort())).toEqual([["a", "b"]]);
    expect(groups[0]).toMatchObject({ deliverables: 2, projects: 2 });
  });

  it("does not take the indices of one deliverable for a recurring remark", () => {
    const units = threadUnits(
      [
        remark("a", "p1", "NDC-1", "Indiquer le calorifuge des gaines.", "1"),
        remark("b", "p1", "NDC-1", "Indiquer le calorifuge des gaines, toujours pas fait.", "2"),
      ],
      [],
    );
    expect(proposeGroups(units, wordSimilar(units))).toEqual([]);
  });

  it("joins a thread confirmed by a person into one unit with its latest text", () => {
    const units = threadUnits(
      [
        remark("a", "p1", "NDC-1", "Indiquer le calorifuge.", "1"),
        remark("b", "p1", "NDC-1", "Indiquer le calorifuge, rappel.", "2"),
        remark("c", "p2", "NDC-5", "Autre chose."),
      ],
      [{ fromId: "a", toId: "b" }],
    );
    expect(units.find((u) => u.id === "b")?.commentIds).toEqual(["a", "b"]);
    expect(units).toHaveLength(2);
  });

  it("does not chain unrelated remarks through a common neighbour", () => {
    // b shares half its words with a and with c, a and c share none: seeded on a, c stays out.
    const units: Unit[] = [
      {
        id: "a",
        commentIds: ["a"],
        projectId: "p1",
        deliverable: "1",
        text: "calorifuge gaines soufflage plafond",
      },
      {
        id: "b",
        commentIds: ["b"],
        projectId: "p2",
        deliverable: "2",
        text: "calorifuge gaines registre clapet",
      },
      {
        id: "c",
        commentIds: ["c"],
        projectId: "p3",
        deliverable: "3",
        text: "registre clapet coupe feu",
      },
    ];
    const groups = proposeGroups(units, wordSimilar(units));
    expect(groups.map((g) => g.units.map((u) => u.id))).toEqual([["a", "b"]]);
  });

  it("proposes a remark resembling a confirmed theme's remark for that theme", () => {
    const themed: Unit = {
      id: "t1",
      commentIds: ["t1"],
      projectId: "p1",
      deliverable: "1",
      text: "Indiquer le calorifuge des gaines de soufflage.",
    };
    const free: Unit[] = [
      {
        id: "n",
        commentIds: ["n"],
        projectId: "p3",
        deliverable: "7",
        text: "Calorifuge des gaines de soufflage absent.",
      },
      {
        id: "x",
        commentIds: ["x"],
        projectId: "p3",
        deliverable: "7",
        text: "Coter les réservations.",
      },
    ];
    const all = [themed, ...free];
    expect(
      proposeAdditions(free, [{ themeId: "T", unit: themed }], wordSimilar(all)).map((a) => [
        a.themeId,
        a.unit.id,
      ]),
    ).toEqual([["T", "n"]]);
  });

  it("measures word similarity as a Dice coefficient", () => {
    expect(dice(contentWords("gaines soufflage"), contentWords("gaines reprise"))).toBe(0.5);
    expect(dice(new Set(), new Set())).toBe(0);
  });
});
