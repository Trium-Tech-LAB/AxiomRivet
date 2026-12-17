import { beforeAll, describe, expect, it } from "vitest";
import { readRecurring } from "@/lib/recurring/recurring.server";
import { type Db, serviceClient } from "./helpers";
import { recurringProjects } from "./recurring-setup";
import { deposit, event, importReturn, must, newEntry } from "./register-setup";

// R37b (docs/ROADMAP.md): recurring remarks and the checklist before sending. Fabricated remarks
// of two projects.

const PERMISSION_DENIED = "42501";
const code = (r: { error: { code?: string } | null }) => r.error?.code;

let p: Awaited<ReturnType<typeof recurringProjects>>;
let theme: string;

const env = { SEARCH_MODE: "full_text" } as NodeJS.ProcessEnv;
const counts = async (db: Db) => must(db.rpc("remark_theme_counts"));

beforeAll(async () => {
  p = await recurringProjects();
}, 300_000);

describe("recurring remarks (R37b)", () => {
  it("proposes the planted similar remarks of two projects as one group, not a dissimilar one", async () => {
    const view = await readRecurring(p.owner.db, env);
    const mine = view.proposals.filter((g) =>
      g.units.some((u) => u.commentIds.includes(p.remarks.first)),
    );
    expect(mine).toHaveLength(1);
    expect(mine[0]?.units.flatMap((u) => u.commentIds).sort()).toEqual(
      [p.remarks.first, p.remarks.second].sort(),
    );
    expect(mine[0]).toMatchObject({ deliverables: 2, projects: 2 });
    expect(
      view.proposals.some((g) => g.units.some((u) => u.commentIds.includes(p.remarks.other))),
    ).toBe(false);
  });

  it("counts no group before a person confirms it, then counts deliverables and projects", async () => {
    expect(await counts(p.owner.db)).toEqual([]);
    expect((await readRecurring(p.owner.db, env)).themes).toEqual([]);
    // Not by the service role, not by a direct insert, not by an account that does not read both.
    const ids = [p.remarks.first, p.remarks.second];
    const assign = (db: Db) =>
      db.rpc("assign_remark_theme", {
        p_theme_id: null as unknown as string,
        p_name: "Calorifuge en faux plafond",
        p_comment_ids: ids,
      });
    expect(code(await assign(serviceClient()))).toBe(PERMISSION_DENIED);
    expect(code(await assign(p.solo.db))).toBe(PERMISSION_DENIED);
    expect(
      code(
        await p.owner.db.from("remark_theme_assignment").insert({
          project_id: p.p1,
          comment_id: p.remarks.first,
          theme_id: null,
          decided_by: p.owner.userId,
        }),
      ),
    ).toBe(PERMISSION_DENIED);
    expect(await counts(p.owner.db)).toEqual([]);

    theme = await must(assign(p.owner.db));
    expect(await counts(p.owner.db)).toEqual([
      { theme_id: theme, occurrences: 2, deliverables: 2, projects: 2 },
    ]);
    const rows = await must(
      p.owner.db.from("remark_theme_assignment").select("decided_by, theme_id"),
    );
    expect(rows).toHaveLength(2);
    expect(rows.every((r) => r.decided_by === p.owner.userId && r.theme_id === theme)).toBe(true);
    // Confirmed remarks leave the proposals.
    const view = await readRecurring(p.owner.db, env);
    expect(view.proposals.flatMap((g) => g.units.flatMap((u) => u.commentIds))).not.toContain(
      p.remarks.first,
    );
    expect(view.themes[0]).toMatchObject({ name: "Calorifuge en faux plafond", occurrences: 2 });
  });

  it("shows no remark of a project the user may not read", async () => {
    // The account of the first project only: its remark, never the second project's.
    expect(await must(p.solo.db.from("comment").select("id").eq("project_id", p.p2))).toEqual([]);
    const view = await readRecurring(p.solo.db, env);
    expect(view.proposals).toEqual([]);
    expect(view.themes).toEqual([
      expect.objectContaining({ id: theme, occurrences: 1, deliverables: 1, projects: 1 }),
    ]);
    expect(JSON.stringify(view)).not.toContain(p.remarks.second);
    expect(view.projectManagers.map((m) => m.projectId)).toEqual([p.p1]);
    expect(await must(p.solo.db.from("remark_theme_assignment").select("comment_id"))).toEqual([
      { comment_id: p.remarks.first },
    ]);
    // An account outside both projects sees no theme at all.
    expect(await must(p.outsider.db.from("remark_theme").select("id"))).toEqual([]);
    expect(await must(p.outsider.db.from("remark_theme_name").select("name"))).toEqual([]);
    // Splitting is moving: the solo account takes its remark into a theme of its own.
    const own = await must(
      p.solo.db.rpc("assign_remark_theme", {
        p_theme_id: null as unknown as string,
        p_name: "Calorifuge, projet A",
        p_comment_ids: [p.remarks.first],
      }),
    );
    expect((await counts(p.owner.db)).map((c) => [c.theme_id, c.occurrences]).sort()).toEqual(
      [
        [own, 1],
        [theme, 1],
      ].sort(),
    );
    // And back.
    await must(
      p.owner.db.rpc("assign_remark_theme", {
        p_theme_id: theme,
        p_name: null as unknown as string,
        p_comment_ids: [p.remarks.first],
      }),
    );
    // A theme follows its remarks: emptied, it is read by its creator only, and a split leaves
    // the other accounts nothing of it.
    expect(await must(p.owner.db.from("remark_theme").select("id").eq("id", own))).toEqual([]);
    expect(
      await must(p.owner.db.from("remark_theme_name").select("name").eq("theme_id", own)),
    ).toEqual([]);
    expect(await must(p.solo.db.from("remark_theme").select("id").eq("id", own))).toEqual([
      { id: own },
    ]);

    // A remark a person takes out of a theme is not proposed for it again. The screen lists the
    // theme's remarks to take one out (audit of 1.2: the action had no screen).
    const before = await readRecurring(p.owner.db, env);
    expect(before.themes.find((x) => x.id === theme)?.members.map((m) => m.commentId)).toContain(
      p.remarks.first,
    );
    expect(
      code(await p.owner.db.rpc("unassign_remark_theme", { p_comment_ids: [p.remarks.first] })),
    ).toBeUndefined();
    const after = await readRecurring(p.owner.db, env);
    expect(after.additions.flatMap((x) => x.unit.commentIds)).not.toContain(p.remarks.first);
    expect(
      (after.themes.find((x) => x.id === theme)?.members ?? []).map((m) => m.commentId),
    ).not.toContain(p.remarks.first);
    await must(
      p.owner.db.rpc("assign_remark_theme", {
        p_theme_id: theme,
        p_name: null as unknown as string,
        p_comment_ids: [p.remarks.first],
      }),
    );
  });

  it("counts per project manager as the project's owner names it", async () => {
    expect(
      code(await p.solo.db.rpc("set_project_manager", { p_project_id: p.p1, p_label: "MOE X" })),
    ).toBe(PERMISSION_DENIED);
    expect(
      code(
        await p.owner.db.rpc("set_project_manager", { p_project_id: p.p1, p_label: "MOE Alpha" }),
      ),
    ).toBeUndefined();
    const view = await readRecurring(p.owner.db, env);
    // Deliverables per project manager; the second project names none.
    expect(
      view.themes[0]?.perManager.sort((a, b) => (a.key ?? "").localeCompare(b.key ?? "")),
    ).toEqual([
      { key: null, deliverables: 1 },
      { key: "MOE Alpha", deliverables: 1 },
    ]);
  });
});

describe("past the API's 1,000 rows (R37b)", () => {
  it("reads a theme whose remarks are older than the latest 1,000", async () => {
    const entry = await newEntry(p.owner.db, p.p1, "NDC-RC-09", { kind: "drawing" });
    await deposit(p, entry, "A");
    await importReturn(
      p.owner.db,
      p.p1,
      "NDC-RC-09",
      "A",
      null,
      Array.from(
        { length: 1001 },
        (_, i) => `Remarque fabriquée numéro ${i + 1} sur le repère ${i * 7}.`,
      ),
    );
    const view = await readRecurring(p.owner.db, env);
    expect(view.truncated).toBe(false);
    const found = view.themes.find((x) => x.id === theme);
    expect(found).toMatchObject({ occurrences: 2, deliverables: 2, projects: 2 });
    expect(found?.sample).toHaveLength(2);
    expect(found?.perManager.reduce((n, m) => n + m.deliverables, 0)).toBe(2);
    // Its remarks, in a theme, are not proposed again.
    expect(view.proposals.flatMap((g) => g.units.flatMap((u) => u.commentIds))).not.toContain(
      p.remarks.first,
    );
  }, 120_000);
});

describe("the checklist before sending (R37b)", () => {
  it("shows a theme's item at verification, records its marking with its author, per drafting round", async () => {
    const item = await must(
      p.owner.db.rpc("create_checklist_item", {
        p_theme_id: theme,
        p_text: "Calorifuge des gaines en faux plafond indiqué",
      }),
    );
    // Published to the organisation's internal accounts, never to a design office.
    expect(await must(p.office.db.from("checklist_item").select("id"))).toEqual([]);
    expect((await must(p.solo.db.from("checklist_item").select("id"))).map((r) => r.id)).toContain(
      item,
    );
    await must(event(p.owner.db, p.atVerification, "drafted", { index: "A" }));
    // Items are the deployment's: other tests' items may apply too, so this one is looked up.
    const list = async () =>
      (await must(p.checker.db.rpc("entry_checklist", { p_entry_id: p.atVerification }))).filter(
        (i) => i.item_id === item,
      );
    expect(await list()).toEqual([expect.objectContaining({ item_id: item, mark: null })]);

    const mark = (db: Db, m: "handled" | "not_applicable" | "cleared") =>
      db.rpc("mark_checklist_item", { p_entry_id: p.atVerification, p_item_id: item, p_mark: m });
    // The checker marks. The drafter of the index does not (it holds the checker role too, and
    // drafted this round), nor does an approver, who is no checker, nor the service role.
    expect(code(await mark(p.owner.db, "handled"))).toBe("AR002");
    expect(code(await mark(p.approver.db, "handled"))).toBe(PERMISSION_DENIED);
    expect(code(await mark(serviceClient(), "handled"))).toBe(PERMISSION_DENIED);
    await must(mark(p.checker.db, "handled"));
    expect(await list()).toEqual([
      expect.objectContaining({ item_id: item, mark: "handled", marked_by: p.checker.userId }),
    ]);
    // Updates and deletes are refused: marks are inserted rows.
    expect(
      code(await p.checker.db.from("checklist_tick").delete().eq("item_id", item).select()),
    ).toBe(PERMISSION_DENIED);

    // Returned at verification and drafted again: a new round, no mark carried over.
    await must(
      event(p.checker.db, p.atVerification, "verification_returned", { reason: "Reprendre." }),
    );
    expect(code(await mark(p.checker.db, "handled"))).toBe("AR005");
    await must(event(p.owner.db, p.atVerification, "drafted", { index: "A" }));
    expect(await list()).toEqual([expect.objectContaining({ item_id: item, mark: null })]);

    // A retired item no longer applies.
    expect(
      code(await p.owner.db.rpc("set_checklist_item_active", { p_item_id: item, p_active: false })),
    ).toBeUndefined();
    expect(await list()).toEqual([]);
    expect(
      code(await p.owner.db.rpc("set_checklist_item_active", { p_item_id: item, p_active: true })),
    ).toBeUndefined();
  });
});
