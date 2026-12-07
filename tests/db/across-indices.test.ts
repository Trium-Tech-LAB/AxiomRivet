import { beforeAll, describe, expect, it } from "vitest";
import { compareReturns, decideNovelty, reRaised } from "@/lib/across/across.server";
import { type AcrossProject, acrossProject } from "./across-setup";
import { type Db, serviceClient } from "./helpers";
import { must } from "./register-setup";

// R37a (docs/ROADMAP.md): remarks across indices. Fabricated indices A and B of an invented
// calculation note, with planted remarks.

const CHECK_VIOLATION = "23514";
const PERMISSION_DENIED = "42501";
const code = (r: { error: { code?: string } | null }) => r.error?.code;

let t: AcrossProject;
let a: AcrossProject["a"];
let b: AcrossProject["b"];
let drawingRemark: string;

const counts = async (db: Db) =>
  (await must(db.rpc("across_index_counts", { p_project_id: t.projectId })))[0];

beforeAll(async () => {
  t = await acrossProject();
  ({ a, b, drawingRemark } = t);
}, 300_000);

describe("new remarks on an unchanged passage (R37a)", () => {
  it("proposes a remark on an unchanged paragraph, never one on a modified paragraph or without a location", async () => {
    const { returns } = await compareReturns(t.owner.db, t.projectId);
    const returnB = returns.find((r) => r.documentCode === "NDC-AX-01" && r.toIndex === "B");
    expect(returnB).toMatchObject({ fromIndex: "A", notCompared: null });
    expect(returnB?.candidates.map((c) => c.commentId)).toEqual([b.b1]);
    expect(returnB?.candidates[0]?.location).toEqual({
      kind: "page",
      page: 1,
      reliability: "partial",
    });
    // b2 modified, b3 without a location, b4 linked to a1 by the chains' proposal, b5 about
    // another document.
    expect(returnB?.counts).toEqual({
      earlierOccurrence: 1,
      otherDocument: 1,
      noLocation: 1,
      modified: 1,
      absent: 0,
      noText: 0,
    });
    // The viewer opens the first paragraph compared, a fragment of the reviewed index.
    expect(returnB?.candidates[0]?.fragmentId).toEqual(expect.any(String));
    expect(returnB?.candidates[0]?.passage).toEqual([
      "1  Objet de la note",
      "La note traite du réseau de soufflage du niveau 2.",
    ]);
    // The first index has nothing to compare with; a drawing is listed as not compared.
    expect(
      returns.find((r) => r.documentCode === "NDC-AX-01" && r.toIndex === "A")?.notCompared,
    ).toBe("firstIndex");
    expect(returns.find((r) => r.documentCode === "PLN-AX-01")?.notCompared).toBe("drawing");
  });

  it("counts nothing before a person confirms, and only what a person confirmed", async () => {
    expect(Number((await counts(t.owner.db))?.new_on_unchanged)).toBe(0);
    // Not by the service role, not by the design office, not by a direct insert.
    const service = serviceClient();
    expect(
      code(
        await service.rpc("decide_remark_novelty", {
          p_comment_id: b.b1,
          p_decision: "confirmed",
          p_evidence: {},
        }),
      ),
    ).toBe(PERMISSION_DENIED);
    expect(
      code(
        await t.office.db.rpc("decide_remark_novelty", {
          p_comment_id: b.b1,
          p_decision: "confirmed",
          p_evidence: {},
        }),
      ),
    ).toBe(PERMISSION_DENIED);
    expect(
      code(
        await t.owner.db.from("remark_novelty").insert({
          project_id: t.projectId,
          comment_id: b.b1,
          decision: "confirmed",
          evidence: {},
          decided_by: t.owner.userId,
        }),
      ),
    ).toBe(PERMISSION_DENIED);
    expect(Number((await counts(t.owner.db))?.new_on_unchanged)).toBe(0);

    // A remark that is not proposed cannot be confirmed through the server; a drawing's never.
    expect(code(await decideNovelty(t.owner.db, t.projectId, b.b2, "confirmed"))).toBe(
      CHECK_VIOLATION,
    );
    expect(
      code(
        await t.owner.db.rpc("decide_remark_novelty", {
          p_comment_id: drawingRemark,
          p_decision: "confirmed",
          p_evidence: {},
        }),
      ),
    ).toBe(CHECK_VIOLATION);

    // Called directly, a confirmation must name a previous return of the same document, both texts
    // of the entry, the remark's own index, and the remark must be about that document.
    const { returns } = await compareReturns(t.owner.db, t.projectId);
    const evidence = returns.find((r) => r.toIndex === "B")?.documentIds;
    const forged = (from: string, to: string, ids = evidence) => ({
      documentCode: "NDC-AX-01",
      fromIndex: from,
      toIndex: to,
      location: { kind: "page", page: 1, reliability: "partial" },
      documentIds: ids ? { previous: ids.previous, reviewed: ids.reviewed } : {},
    });
    const swapped = evidence && { previous: evidence.reviewed, reviewed: evidence.previous };
    for (const [id, ev] of [
      [b.b1, {}],
      [b.b1, forged("A", "A")],
      [b.b1, forged("A", "B", swapped)],
      // A remark of the first index, said to follow index B.
      [a.a1, forged("B", "A", swapped)],
      // About another document.
      [b.b5, forged("A", "B")],
    ] as const)
      expect(
        code(
          await t.owner.db.rpc("decide_remark_novelty", {
            p_comment_id: id,
            p_decision: "confirmed",
            p_evidence: ev,
          }),
        ),
      ).toBe(CHECK_VIOLATION);

    expect(code(await decideNovelty(t.checker.db, t.projectId, b.b1, "rejected"))).toBeUndefined();
    expect(Number((await counts(t.owner.db))?.new_on_unchanged)).toBe(0);
    expect(code(await decideNovelty(t.owner.db, t.projectId, b.b1, "confirmed"))).toBeUndefined();
    // The same decision twice is recorded once.
    expect(code(await decideNovelty(t.owner.db, t.projectId, b.b1, "confirmed"))).toBeUndefined();
    expect(Number((await counts(t.owner.db))?.new_on_unchanged)).toBe(1);

    const rows = await must(
      t.owner.db
        .from("remark_novelty")
        .select("decision, decided_by, evidence")
        .eq("comment_id", b.b1)
        .order("seq"),
    );
    expect(rows.map((r) => r.decision)).toEqual(["rejected", "confirmed"]);
    expect(rows[1]).toMatchObject({
      decided_by: t.owner.userId,
      evidence: { fromIndex: "A", toIndex: "B", location: { kind: "page", page: 1 } },
    });
    const returnB = (await compareReturns(t.owner.db, t.projectId)).returns.find(
      (r) => r.toIndex === "B",
    );
    expect(returnB?.candidates[0]?.decision).toBe("confirmed");
    // Updates and deletes are refused: decisions are inserted rows.
    expect(
      code(await t.owner.db.from("remark_novelty").delete().eq("comment_id", b.b1).select()),
    ).not.toBeUndefined();
  });

  it("shows nothing to an account outside the project", async () => {
    expect(await must(t.outsider.db.from("remark_novelty").select("id"))).toEqual([]);
    expect(
      await must(t.outsider.db.rpc("re_raised_remarks", { p_project_id: t.projectId })),
    ).toEqual([]);
  });
});

describe("remarks raised again after rework (R37a)", () => {
  it("counts a remark sent to the design office and linked to the next index once, per remark and design office", async () => {
    // Proposed by the chains, not yet confirmed: not counted.
    expect(Number((await counts(t.owner.db))?.re_raised)).toBe(0);
    const link = (from: string, to: string, decision: "confirmed" | "rejected") =>
      t.owner.db
        .from("thread_link")
        .insert({ project_id: t.projectId, from_comment_id: from, to_comment_id: to, decision });
    expect(code(await link(a.a1, b.b4, "confirmed"))).toBeUndefined();
    // A rework remark linked by a rejected decision, and a reply-only remark: not counted.
    expect(code(await link(a.a3, b.b3, "rejected"))).toBeUndefined();
    expect(code(await link(a.a2, b.b2, "confirmed"))).toBeUndefined();

    const raised = await reRaised(t.owner.db, t.projectId);
    expect(raised.remarks).toEqual([
      expect.objectContaining({
        commentId: a.a1,
        raisedAsId: b.b4,
        documentCode: "NDC-AX-01",
        partyId: t.X,
        partyName: "BE Exemple",
      }),
    ]);
    expect(raised.perParty).toEqual([{ partyId: t.X, name: "BE Exemple", count: 1 }]);
    expect(raised.counts.reRaised).toBe(1);
    expect(raised.perTheme).toEqual([{ themeId: null, name: null, count: 1 }]);
    // Per theme once a person put the remark in a confirmed theme (R37b).
    const theme = await must(
      t.owner.db.rpc("assign_remark_theme", {
        p_theme_id: null as unknown as string,
        p_name: "Débit d'air neuf",
        p_comment_ids: [a.a1],
      }),
    );
    expect((await reRaised(t.owner.db, t.projectId)).perTheme).toEqual([
      { themeId: theme, name: "Débit d'air neuf", count: 1 },
    ]);
    // A later decision on the same pair does not count it twice; a rejection takes it out.
    expect(code(await link(a.a1, b.b4, "rejected"))).toBeUndefined();
    expect(code(await link(a.a1, b.b4, "confirmed"))).toBeUndefined();
    expect((await reRaised(t.owner.db, t.projectId)).counts.reRaised).toBe(1);
    // A checker reads the same as the owner.
    expect((await reRaised(t.checker.db, t.projectId)).remarks).toEqual(
      (await reRaised(t.owner.db, t.projectId)).remarks,
    );
    // Once linked to its earlier occurrence, b4 cannot be confirmed as new.
    expect(
      code(
        await t.owner.db.rpc("decide_remark_novelty", {
          p_comment_id: b.b4,
          p_decision: "confirmed",
          p_evidence: {
            documentCode: "NDC-AX-01",
            fromIndex: "A",
            toIndex: "B",
            location: { kind: "page", page: 1 },
            documentIds: (await compareReturns(t.owner.db, t.projectId)).returns.find(
              (r) => r.toIndex === "B",
            )?.documentIds,
          },
        }),
      ),
    ).toBe(CHECK_VIOLATION);
    expect(code(await link(a.a1, b.b4, "rejected"))).toBeUndefined();
    expect((await reRaised(t.owner.db, t.projectId)).counts.reRaised).toBe(0);
  });
});

describe("a confirmation the comparison no longer proposes (R37a)", () => {
  it("leaves the count once linked to an earlier occurrence, and is listed for a person to reject", async () => {
    expect(Number((await counts(t.owner.db))?.new_on_unchanged)).toBe(1);
    const linked = await t.owner.db.from("thread_link").insert({
      project_id: t.projectId,
      from_comment_id: a.a2,
      to_comment_id: b.b1,
      decision: "confirmed",
    });
    expect(linked.error).toBeNull();
    expect(Number((await counts(t.owner.db))?.new_on_unchanged)).toBe(0);
    const compared = await compareReturns(t.checker.db, t.projectId);
    expect(compared.returns.find((r) => r.toIndex === "B")?.candidates).toEqual([]);
    expect(compared.noLongerProposed).toEqual([
      expect.objectContaining({ commentId: b.b1, documentCode: "NDC-AX-01", toIndex: "B" }),
    ]);
    expect(code(await decideNovelty(t.checker.db, t.projectId, b.b1, "rejected"))).toBeUndefined();
    expect((await compareReturns(t.owner.db, t.projectId)).noLongerProposed).toEqual([]);
  });
});
