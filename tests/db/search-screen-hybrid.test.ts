// The search screen in hybrid mode (maintainer, 2026-12-06): the vector index proposes
// fragments, read back by id through the same filters and rights as full text. Needs Qdrant
// (`pnpm search:qdrant`); the model is replaced by a hashed bag of words (search-helpers.ts).
import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { collectionFor, indexDocument } from "@/lib/search/index.server";
import { Qdrant } from "@/lib/search/qdrant.server";
import { searchProjectWith } from "@/lib/search/screen.server";
import { type Db, newUser, storedAt } from "./helpers";

import { hashEmbedder } from "./search-helpers";

const day = (offset: number) =>
  new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

const embedder = hashEmbedder(64, randomUUID().slice(0, 8));
const qdrant = new Qdrant();
const deps = { qdrant, embedder: async () => embedder };
// No search arm: this file measures the hybrid mode alone (the arms are in search-arms.test.ts).
const hybrid = { mode: "hybrid" as const, deps, arms: [] };

afterAll(async () => {
  const collection = collectionFor(embedder);
  if (await qdrant.exists(collection)) await qdrant.drop(collection);
});

async function projectWith(db: Db, pieces: { kind: "cctp" | "dpgf"; texts: string[] }[]) {
  const project = await db.from("project").insert({ name: "Hybrid search" }).select().single();
  if (project.error) throw project.error;
  const ids: Record<string, string[]> = {};
  for (const { kind, texts } of pieces) {
    const document = await db.rpc("import_specification", {
      p_project_id: project.data.id,
      p_file_name: `${kind}.pdf`,
      ...storedAt(project.data.id),
      p_piece_kind: kind,
      p_fragments: texts.map((text, ordinal) => ({
        ordinal,
        section_path: [`Section ${ordinal + 1}`],
        article: `${ordinal + 1}`,
        page: 1,
        text,
      })),
    });
    if (document.error) throw document.error;
    await indexDocument(db, document.data, deps);
    const rows = await db
      .from("fragment")
      .select("id")
      .eq("document_id", document.data)
      .order("ordinal");
    if (rows.error) throw rows.error;
    ids[kind] = rows.data.map((r) => r.id);
  }
  return { projectId: project.data.id, ids };
}

describe("search screen, hybrid mode", () => {
  it("adds the nearest fragments full text misses, as full rows, under the filters", async () => {
    const { db } = await newUser();
    const { projectId, ids } = await projectWith(db, [
      {
        kind: "cctp",
        texts: ["Les gaines de soufflage sont en acier galvanisé.", "Le local est chauffé."],
      },
      { kind: "dpgf", texts: ["Gaine de soufflage galvanisée 400x300"] },
    ]);
    // Every word must match in full text: "inox" is in no fragment, so it finds nothing.
    const q = "gaines soufflage galvanisé inox";
    const full = await searchProjectWith(db, projectId, { q }, { arms: [], mode: "full_text" });
    expect(full.hits).toEqual([]);
    const found = await searchProjectWith(db, projectId, { q }, hybrid);
    expect(found.search).toEqual({ mode: "hybrid", fallback: null, variants: null });
    expect(found.hits[0]?.id).toBe(ids.cctp?.[0]);
    expect(found.hits[0]).toMatchObject({
      file_name: "cctp.pdf",
      piece_kind: "cctp",
      in_force: true,
    });
    // The piece kind filter applies to what the vectors bring as to full text.
    const dpgf = await searchProjectWith(db, projectId, { q, kind: "dpgf" }, hybrid);
    expect(dpgf.hits.map((h) => h.id)).toEqual(ids.dpgf);
    // A phase the index does not hold: full text alone.
    const minutes = await searchProjectWith(db, projectId, { q, phase: "site_meeting" }, hybrid);
    expect(minutes.hits).toEqual([]);
  });

  it("never returns another account's fragment, and falls back to full text when Qdrant fails", async () => {
    const alice = await newUser();
    const bob = await newUser();
    const mine = await projectWith(alice.db, [
      { kind: "cctp", texts: ["Gaines en acier galvanisé."] },
    ]);
    const theirs = await projectWith(bob.db, [
      { kind: "cctp", texts: ["Gaines en acier galvanisé."] },
    ]);
    // Alice asks about Bob's project: nothing, whatever the index holds.
    const crossed = await searchProjectWith(alice.db, theirs.projectId, { q: "gaines" }, hybrid);
    expect(crossed.hits).toEqual([]);
    const down = await searchProjectWith(
      alice.db,
      mine.projectId,
      { q: "gaines" },
      {
        arms: [],
        mode: "hybrid",
        deps: { qdrant: new Qdrant("http://127.0.0.1:9"), embedder: deps.embedder },
      },
    );
    expect(down.search.fallback).toBe("qdrant_unavailable");
    expect(down.hits.map((h) => h.id)).toEqual(mine.ids.cctp);
  });

  it("brings a change order accepted for a future date when the date filter reaches it", async () => {
    const { db } = await newUser();
    const { projectId } = await projectWith(db, [
      { kind: "cctp", texts: ["Le local est chauffé."] },
    ]);
    const order = await db.rpc("import_change_order", {
      p_project_id: projectId,
      p_file_name: "fm-01.pdf",
      ...storedAt(projectId),
      p_fragments: [
        { ordinal: 0, article: "1", page: 1, text: "Les gaines de soufflage sont en inox." },
      ],
      p_number: "FM-01",
    });
    if (order.error) throw order.error;
    await indexDocument(db, order.data, deps);
    for (const status of ["submitted", "accepted"] as const) {
      const recorded = await db.rpc("record_change_order_status", {
        p_document_id: order.data,
        p_status: status,
        p_reason: `Recorded ${status}`,
        ...(status === "accepted" ? { p_effective_on: day(30) } : {}),
      });
      if (recorded.error) throw recorded.error;
    }
    const fragment = await db.from("fragment").select("id").eq("document_id", order.data).single();
    if (fragment.error) throw fragment.error;
    // "titane" is in no fragment: full text finds nothing, only the vectors bring the order.
    const q = "gaines soufflage inox titane";
    const at = async (on?: string) =>
      (await searchProjectWith(db, projectId, { q, ...(on ? { on } : {}) }, hybrid)).hits.map(
        (h) => h.id,
      );
    expect(await at(day(0))).not.toContain(fragment.data.id);
    expect(await at(day(31))).toContain(fragment.data.id);
    expect(await at()).toContain(fragment.data.id);
  });
});
