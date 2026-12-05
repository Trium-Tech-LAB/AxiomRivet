import { beforeAll, describe, expect, it } from "vitest";
import { readSuggestions } from "@/lib/links/suggest.server";
import { type Db, newUser, serviceClient } from "./helpers";
import { must } from "./register-setup";
import { type SuggestionsProject, suggestionsProject } from "./suggestions-setup";

// R22a: suggestions computed from what a person reads, on the bench's fabricated project written
// through the application's paths. No suggestion becomes a link without a person: reading or
// rejecting one writes no link, confirming one is create_entry_link by that person; a rejected
// suggestion stays gone for the same evidence. What each account reads (R11).

let t: SuggestionsProject;
const code = (r: { error: { code?: string } | null }) => r.error?.code;
const count = async (table: "entry_link" | "link_suggestion_rejection") => {
  const { count: n, error } = await serviceClient()
    .from(table)
    .select("id", { count: "exact", head: true })
    .eq("project_id", t.projectId);
  if (error) throw new Error(error.message);
  return n ?? 0;
};
const suggested = async (db: Db, entry: string, tags = true) => {
  const r = await readSuggestions(db, t.projectId, entry, tags);
  return r && { ...r, byCode: new Map(r.suggestions.map((s) => [s.other.code, s])) };
};
const keys = (s: { evidence: { key: string }[] } | undefined) =>
  s?.evidence.map((e) => e.key).sort();

beforeAll(async () => {
  t = await suggestionsProject();
}, 300_000);

describe("suggested links (R22a)", () => {
  it("suggests the planted links of a note with their evidence, and reading writes nothing", async () => {
    const before = [await count("entry_link"), await count("link_suggestion_rejection")];
    const r = await suggested(t.owner.db, t.entries["note-cvc"]);
    expect(r?.tagSource.state).toBe("on");
    expect([...(r?.byCode.keys() ?? [])].sort()).toEqual([
      "FT-CVC-301",
      "LST-CVC-501",
      "PLN-CVC-101",
    ]);
    const drawing = r?.byCode.get("PLN-CVC-101");
    expect(drawing).toMatchObject({ kind: "sizes", outgoing: true });
    expect(keys(drawing)).toEqual(["reference:PLN-CVC-101", "tag:CTA-01", "tag:VEX-02"]);
    expect(keys(r?.byCode.get("FT-CVC-301"))).toEqual([
      "reference:FT-CVC-301",
      "value:350 pa",
      "value:4500 m3/h",
    ]);
    // Every excerpt is the text of the fragment it cites.
    for (const s of r?.suggestions ?? [])
      for (const e of s.evidence.filter((x) => x.found.fragmentId)) {
        const f = await must(
          t.owner.db
            .from("fragment")
            .select("text")
            .eq("id", e.found.fragmentId ?? "")
            .single(),
        );
        expect(f.text).toContain(e.found.excerpt);
      }
    expect([await count("entry_link"), await count("link_suggestion_rejection")]).toEqual(before);
  });

  it("turns the tag source off, and says so, when a person switches it off", async () => {
    const r = await suggested(t.owner.db, t.entries["note-cvc"], false);
    expect(r?.tagSource.state).toBe("switchedOff");
    expect(keys(r?.byCode.get("PLN-CVC-101"))).toEqual(["reference:PLN-CVC-101"]);
    expect(r?.suggestions.flatMap((s) => s.evidence).some((e) => e.source === "tag")).toBe(false);
  });

  it("makes no link without a person: a rejection writes none, a confirmation is the person's link", async () => {
    const links = await count("entry_link");
    const from = t.entries["note-cvc"];
    const to = t.entries["lst-501"];
    // Rejected with its evidence: no link, and it does not come back.
    await must(
      t.owner.db.rpc("reject_link_suggestion", {
        p_from_entry_id: from,
        p_to_entry_id: to,
        p_evidence: ["value:4500 m3/h"],
      }),
    );
    expect(await count("entry_link")).toBe(links);
    expect((await suggested(t.owner.db, from))?.byCode.has("LST-CVC-501")).toBe(false);
    // Confirmed by a person: the link is that person's, from a suggestion, and it is no longer suggested.
    const suggestion = (await suggested(t.owner.db, from))?.byCode.get("FT-CVC-301");
    const id = await must(
      t.owner.db.rpc("create_entry_link", {
        p_from_entry_id: from,
        p_to_entry_id: t.entries["ft-301"],
        p_kind: suggestion?.kind ?? "refers_to",
        p_origin: "suggestion",
      }),
    );
    const link = await must(
      t.owner.db.from("entry_link").select("author_id, origin, kind").eq("id", id).single(),
    );
    expect(link).toEqual({
      author_id: t.owner.userId,
      origin: "suggestion",
      kind: "specifies_equipment_of",
    });
    expect((await suggested(t.owner.db, from))?.byCode.has("FT-CVC-301")).toBe(false);
    expect(await count("entry_link")).toBe(links + 1);
  });

  it("writes nothing for a reader, a design office, an outsider, nor around the functions", async () => {
    const from = t.entries["note-cvc"];
    const to = t.entries["pln-101"];
    const args = { p_from_entry_id: from, p_to_entry_id: to, p_evidence: ["tag:CTA-01"] };
    const outsider = await newUser();
    expect(code(await t.manager.db.rpc("reject_link_suggestion", args))).toBe("42501");
    expect(code(await t.office.db.rpc("reject_link_suggestion", args))).toBe("42501");
    expect(code(await outsider.db.rpc("reject_link_suggestion", args))).toBe("42501");
    for (const db of [t.manager.db, t.office.db])
      expect(
        code(
          await db.rpc("create_entry_link", {
            p_from_entry_id: from,
            p_to_entry_id: to,
            p_kind: "sizes",
            p_origin: "suggestion",
          }),
        ),
      ).toBe("42501");
    // No direct write, not even by the service role.
    const row = {
      project_id: t.projectId,
      from_entry_id: from,
      to_entry_id: to,
      evidence: ["tag:CTA-01"],
      author_id: t.owner.userId,
    };
    expect((await t.owner.db.from("link_suggestion_rejection").insert(row)).error).not.toBeNull();
    expect(
      (await serviceClient().from("link_suggestion_rejection").insert(row)).error,
    ).not.toBeNull();
    expect(
      (
        await serviceClient().from("entry_link").insert({
          project_id: t.projectId,
          from_entry_id: from,
          to_entry_id: to,
          kind: "sizes",
          origin: "suggestion",
          author_id: t.owner.userId,
        })
      ).error,
    ).not.toBeNull();
  });

  it("refuses a self-link, a pair across projects and evidence that is not a key", async () => {
    const other = await must(
      t.owner.db.from("project").insert({ name: "Another" }).select("id").single(),
    );
    const elsewhere = await must(
      t.owner.db
        .from("register_entry")
        .insert({ project_id: other.id, code: "PLN-X-001", title: "Plan X", kind: "drawing" })
        .select("id")
        .single(),
    );
    const reject = (to: string, evidence: string[]) =>
      t.owner.db.rpc("reject_link_suggestion", {
        p_from_entry_id: t.entries["note-cvc"],
        p_to_entry_id: to,
        p_evidence: evidence,
      });
    expect(code(await reject(t.entries["note-cvc"], ["tag:CTA-01"]))).toBe("22023");
    expect(code(await reject(elsewhere.id, ["tag:CTA-01"]))).toBe("22023");
    expect(code(await reject(t.entries["pln-101"], ["anything"]))).toBe("22023");
    expect(code(await reject(t.entries["pln-101"], []))).toBe("22023");
  });

  it("shows an external party nothing and a limited account only its packages", async () => {
    expect(await suggested(t.office.db, t.entries["note-cvc"])).toBeNull();
    const { data } = await t.office.db.from("link_suggestion_rejection").select("id");
    expect(data).toEqual([]);
    // CVC only: the DES note and drawing never appear, as either end or as evidence.
    const limited = await suggested(t.limited.db, t.entries["note-cvc"]);
    expect(limited?.suggestions.length).toBeGreaterThan(0);
    const des = new Set([t.entries["note-des"], t.entries["pln-201"], t.entries["ft-401"]]);
    expect(limited?.suggestions.some((s) => des.has(s.fromId) || des.has(s.toId))).toBe(false);
    const desDocs = new Set([t.docs["note-des"], t.docs["pln-201"], t.docs["ft-401"]]);
    expect(
      limited?.suggestions
        .flatMap((s) => s.evidence)
        .some((e) => desDocs.has(e.found.documentId) || desDocs.has(e.basis?.documentId ?? "")),
    ).toBe(false);
    expect(await suggested(t.limited.db, t.entries["note-des"])).toMatchObject({ suggestions: [] });
    // Its own rejection on a DES pair is refused by the entry's scope.
    expect(
      code(
        await t.limited.db.rpc("reject_link_suggestion", {
          p_from_entry_id: t.entries["note-des"],
          p_to_entry_id: t.entries["pln-201"],
          p_evidence: ["tag:DSF-01"],
        }),
      ),
    ).toBe("42501");
  });
});
