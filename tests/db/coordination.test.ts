import { beforeAll, describe, expect, it } from "vitest";
import { readInterfaces } from "@/lib/interfaces/interfaces.server";
import { cellOf, type Pair } from "@/lib/interfaces/matrix";
import { readRegister } from "@/lib/register/register.server";
import { ALERTS, FIGURES, itemsIn } from "@/lib/steering/build";
import { readSteering } from "@/lib/steering/steering.server";
import { type AccessProject, accessProject } from "./access-setup";
import type { Db } from "./helpers";
import { must, newEntry } from "./register-setup";

// R44 (step 56 of docs/PLAN-v3.md, decision D2): the coordinator of every work package, an
// account reading the whole project, sees every package side by side: each steering figure and
// alert per package, each cell of the full interface matrix and each register line, every count
// the length of the list it opens. An account limited to one package reads nothing that belongs
// only to the others. Three packages, A, B and C, of the access-model fixture.

let p: AccessProject;
/** The version of each interface item, as create_interface_item returns it. */
const items: Record<string, string> = {};
const late: Record<string, string> = {};

const fragmentOf = async (db: Db, documentId: string) =>
  (await must(
    db.from("fragment").select("id, text").eq("document_id", documentId).limit(1).single(),
  )) as { id: string; text: string };

/** Whether a line belongs only to packages other than `own` (a line of no package is common). */
const othersOnly = (packages: (string | null)[], own: string) =>
  packages.length > 0 && packages.every((w) => w !== null && w !== own);

beforeAll(async () => {
  p = await accessProject();
  const { A, B, C } = p.wp;
  const cctp = { [A]: p.docs.cctpA, [B]: p.docs.cctpB, [C]: p.docs.cctpC };
  // One validated interface item between each two packages, citing a passage of each side.
  for (const [a, b] of [
    [A, B],
    [B, C],
    [A, C],
  ] as const) {
    const fa = await fragmentOf(p.owner.db, cctp[a] as string);
    const fb = await fragmentOf(p.owner.db, cctp[b] as string);
    items[`${a}|${b}`] = await must(
      p.owner.db.rpc("create_interface_item", {
        p_project_id: p.projectId,
        p_subject: `Interface ${a.slice(0, 4)} ${b.slice(0, 4)}`,
        p_side_a: a,
        p_side_b: b,
        p_citations: [
          { fragment_id: fa.id, passage: fa.text, assigns: a },
          { fragment_id: fb.id, passage: fb.text, assigns: b },
        ],
      }),
    );
  }
  // A late document in each package.
  for (const [code, wp] of [
    ["CO-LATE-A", A],
    ["CO-LATE-B", B],
    ["CO-LATE-C", C],
  ] as const)
    late[wp] = await newEntry(p.owner.db, p.projectId, code, {
      planned_on: "2026-01-05",
      work_package_id: wp,
    });
}, 180_000);

describe("R44 coordination view", () => {
  it("shows the coordinator every interface cell, each count the length of its list", async () => {
    const { A, B, C } = p.wp;
    const register = await readInterfaces(p.owner.db, p.projectId);
    expect(register.coordinator).toBe(true);
    expect(register.rows.sort()).toEqual([A, B, C].sort());
    const pairs: Pair[] = [
      [A, B],
      [B, C],
      [A, C],
    ];
    for (const pair of pairs) {
      const cell = cellOf(register.items, pair);
      expect(cell.validated + cell.proposed).toBe(cell.listed.length);
      expect(cell.listed.map((i) => i.versionId)).toContain(items[pair.join("|")]);
      // The same cell read from the other side holds the same list.
      expect(cellOf(register.items, [pair[1], pair[0]]).listed).toEqual(cell.listed);
    }
  });

  it("shows the coordinator each figure and alert per package, as its list", async () => {
    const { A, B, C } = p.wp;
    const s = await readSteering(p.owner.db, p.projectId);
    if (!s) throw new Error("no steering");
    expect(s.packages.map((w) => w.code)).toEqual(["A", "B", "C"]);
    for (const wp of [A, B, C]) {
      const alerts = itemsIn(
        s.alerts.filter((a) => a.alert === "late_document"),
        wp,
      );
      expect(alerts.map((a) => a.id)).toContain(late[wp]);
      expect(itemsIn(s.lists.documents_late, wp).map((i) => i.id)).toContain(late[wp]);
    }
    // Every alert is counted under each of its packages, or under none, and the total is the
    // whole list: a column adds nothing and loses nothing.
    for (const kind of ALERTS) {
      const ofKind = s.alerts.filter((a) => a.alert === kind);
      const counted = new Set(
        [A, B, C, null].flatMap((column) => itemsIn(ofKind, column).map((a) => a.id)),
      );
      expect(counted.size).toBe(new Set(ofKind.map((a) => a.id)).size);
    }
    const rows = await readRegister(p.owner.db, p.projectId);
    for (const wp of [A, B, C])
      expect(rows.filter((r) => r.workPackageId === wp).map((r) => r.entryId)).toContain(late[wp]);
  });

  it("gives an account limited to one package nothing that belongs only to the others", async () => {
    const { A, B, C } = p.wp;
    const db = p.limited.db;
    const register = await readInterfaces(db, p.projectId);
    expect(register.coordinator).toBe(false);
    expect(register.rows).toEqual([A]);
    // Its own interfaces, never the one between B and C.
    const ids = register.items.map((i) => i.versionId);
    expect(ids).toEqual(expect.arrayContaining([items[`${A}|${B}`], items[`${A}|${C}`]]));
    expect(ids).not.toContain(items[`${B}|${C}`]);
    for (const i of register.items) expect(othersOnly([i.sideA, i.sideB], A)).toBe(false);

    const s = await readSteering(db, p.projectId);
    if (!s) throw new Error("no steering");
    expect(s.packages.map((w) => w.code)).toEqual(["A"]);
    for (const f of FIGURES)
      for (const i of s.lists[f]) expect(othersOnly(i.workPackageIds, A)).toBe(false);
    for (const a of s.alerts) expect(othersOnly(a.workPackageIds, A)).toBe(false);
    expect(s.alerts.map((a) => a.id)).toContain(late[A]);
    expect(s.alerts.map((a) => a.id)).not.toContain(late[B]);

    const rows = await readRegister(db, p.projectId);
    expect(rows.map((r) => r.entryId)).toContain(late[A]);
    for (const r of rows) expect(othersOnly([r.workPackageId], A)).toBe(false);

    // Neither the pieces of B and C, nor the assistant's sources (R43), nor its search.
    const documents = await must(
      db.from("document").select("id").eq("project_id", p.projectId).range(0, 999),
    );
    const read = documents.map((d) => d.id);
    expect(read).toContain(p.docs.cctpA);
    expect(read).not.toContain(p.docs.cctpB);
    expect(read).not.toContain(p.docs.cctpC);
    const sources = await must(db.rpc("assistant_sources", { p_project_id: p.projectId }));
    expect(sources.map((x) => x.document_id)).not.toEqual(expect.arrayContaining([p.docs.cctpB]));
    expect(sources.map((x) => x.document_id)).not.toEqual(expect.arrayContaining([p.docs.cctpC]));
  });
});
