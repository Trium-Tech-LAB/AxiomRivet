// Long fragments stored before the fragment cap, cut into parts beside them (migration
// 20270211103500, scripts/resplit-fragments.ts). Fabricated pieces.
import { beforeAll, describe, expect, it } from "vitest";
import { gatherQuestion } from "@/lib/assistant/assistant.server";
import { searchProjectWith } from "@/lib/search/screen.server";
import { FRAGMENT_CAP, partsOf } from "@/lib/specification/split";
import { type Db, newUser, ownerSql, serviceClient, storedAt } from "./helpers";

type Account = Awaited<ReturnType<typeof newUser>>;
let owner: Account;
let stranger: Account;
let projectId: string;
let documentId: string;
let longId: string;
let longText: string;
const service = serviceClient();

const must = <T>(r: { data: T; error: { message: string } | null }) => {
  if (r.error) throw new Error(r.error.message);
  return r.data as NonNullable<T>;
};

// A section as an import up to 1.13.1 stored it: forty lines of invented text in one fragment,
// one of them, far from its beginning, the only place a word is written.
const line = (i: number) =>
  `Ligne ${i} du chapitre inventé sur les gaines de ventilation et leurs accessoires courants.`;
const LONG = [
  ...Array.from({ length: 30 }, (_, i) => line(i)),
  "Les clapets coupe-feu à réarmement motorisé sont repérés sur les plans de réservation.",
  ...Array.from({ length: 10 }, (_, i) => line(30 + i)),
].join("\n");

beforeAll(async () => {
  owner = await newUser();
  stranger = await newUser();
  projectId = must(
    await owner.db.from("project").insert({ name: "Resplit test" }).select().single(),
  ).id;
  documentId = must(
    await owner.db.rpc("import_specification", {
      p_project_id: projectId,
      p_file_name: "cctp-resplit.pdf",
      ...storedAt(projectId),
      p_fragments: ["Article court avant.", LONG, "Article court après."].map((text, ordinal) => ({
        ordinal,
        section_path: [`Section ${ordinal + 1}`],
        article: `${ordinal + 1}`,
        page: ordinal + 1,
        text,
      })),
      p_language: "french",
    }),
  );
  const long = must(
    await owner.db
      .from("fragment")
      .select("id, text")
      .eq("document_id", documentId)
      .eq("ordinal", 1)
      .single(),
  );
  longId = long.id;
  longText = long.text;
  expect(longText.length).toBeGreaterThan(FRAGMENT_CAP);
}, 120_000);

const resplit = (db: Db, id: string, texts: string[]) =>
  db.rpc("resplit_fragment", { p_fragment_id: id, p_texts: texts });

describe("cutting a long fragment into parts", () => {
  it("refuses an account, a plain insert, parts that lose a character, and one part", async () => {
    const parts = partsOf(longText);
    expect((await resplit(owner.db, longId, parts)).error?.message).toMatch(/permission denied/);
    const inserted = await owner.db.from("fragment").insert({
      project_id: projectId,
      document_id: documentId,
      ordinal: 1,
      part: 1,
      split_from: longId,
      text: parts[0] as string,
    });
    // No account inserts a fragment by hand, the project's owner included.
    expect(inserted.error?.code).toBe("42501");
    const altered = [...parts];
    altered[1] = (altered[1] as string).replace("coupe-feu", "coupe-fe");
    expect((await resplit(service, longId, altered)).error?.message).toMatch(
      /do not hold the text/,
    );
    // Spaces taken out glue words together; parts out of order hold the characters elsewhere.
    const glued = parts.map((t) => t.replace(/\s+/g, ""));
    expect((await resplit(service, longId, glued)).error?.message).toMatch(/do not hold the text/);
    const swapped = [parts[1], parts[0], ...parts.slice(2)] as string[];
    expect((await resplit(service, longId, swapped)).error?.message).toMatch(
      /do not hold the text/,
    );
    const short = [...parts.slice(0, -1), (parts.at(-1) as string).slice(0, -5)];
    expect((await resplit(service, longId, short)).error?.message).toMatch(/do not hold the text/);
    expect((await resplit(service, longId, [longText])).error?.message).toMatch(/two/);
    const shortId = must(
      await owner.db
        .from("fragment")
        .select("id")
        .eq("document_id", documentId)
        .eq("ordinal", 0)
        .single(),
    ).id;
    // A short fragment is not a candidate; cut anyway, its parts must hold its text.
    expect((await resplit(service, shortId, ["Article", "court"])).error?.message).toMatch(
      /do not hold the text/,
    );
  });

  it("lists the long fragment as the one candidate of the piece, a page at a time", async () => {
    const candidates = must(
      await service.rpc("resplit_candidates", { p_cap: FRAGMENT_CAP, p_limit: 1000 }),
    );
    const mine = candidates.filter((c) => c.document_id === documentId);
    expect(mine.map((c) => c.fragment_id)).toEqual([longId]);
    // Pages of one, after each id: the same candidates, in the order of their ids.
    const paged: string[] = [];
    let after: string | undefined;
    for (;;) {
      const page = must(
        await service.rpc("resplit_candidates", {
          p_cap: FRAGMENT_CAP,
          p_after: after,
          p_limit: 1,
        }),
      );
      if (page.length === 0) break;
      expect(page.length).toBe(1);
      after = page[0]?.fragment_id;
      paged.push(after as string);
    }
    expect(paged).toEqual(candidates.map((c) => c.fragment_id));
    expect([...paged].sort()).toEqual(paged);
  });

  it("writes the parts once, keeps the fragment as it was, and refuses to cut a part", async () => {
    const parts = partsOf(longText);
    expect(parts.length).toBeGreaterThan(1);
    for (const part of parts) expect(part.length).toBeLessThanOrEqual(FRAGMENT_CAP);
    expect(must(await resplit(service, longId, parts))).toBe(parts.length);
    expect(must(await resplit(service, longId, parts))).toBe(0);

    const kept = must(await owner.db.from("fragment").select("text").eq("id", longId).single());
    expect(kept.text).toBe(longText);
    const rows = must(
      await owner.db
        .from("fragment")
        .select("id, ordinal, part, split_from, text, section_path, article, page")
        .eq("split_from", longId)
        .order("part"),
    );
    expect(rows.map((r) => r.part)).toEqual(parts.map((_, i) => i + 1));
    expect(rows.map((r) => r.text)).toEqual(parts);
    for (const r of rows)
      expect(r).toMatchObject({ ordinal: 1, section_path: ["Section 2"], article: "2", page: 2 });
    expect((await resplit(service, rows[0]?.id as string, ["a", "b"])).error?.message).toMatch(
      /not cut again/,
    );
    const candidates = must(
      await service.rpc("resplit_candidates", { p_cap: FRAGMENT_CAP, p_limit: 1000 }),
    );
    expect(candidates.some((c) => c.document_id === documentId)).toBe(false);
    // No update of a fragment, even by the service.
    expect(() =>
      ownerSql(`update public.fragment set part = 0 where id = '${rows[0]?.id}'`),
    ).toThrow();
  });

  it("lists the parts in place of the fragment, for the owner only", async () => {
    const live = must(
      await owner.db
        .from("live_fragment")
        .select("id, ordinal, part")
        .eq("document_id", documentId)
        .order("ordinal")
        .order("part"),
    );
    expect(live.map((f) => f.id)).not.toContain(longId);
    expect(live[0]?.ordinal).toBe(0);
    expect(live.at(-1)?.ordinal).toBe(2);
    expect(live.filter((f) => f.ordinal === 1).length).toBeGreaterThan(1);
    const seen = must(
      await stranger.db.from("live_fragment").select("id").eq("document_id", documentId),
    );
    expect(seen).toEqual([]);
  });

  it("finds the part that holds the word, never the fragment it cuts", async () => {
    const screen = await searchProjectWith(
      owner.db,
      projectId,
      { q: "clapets réarmement" },
      { arms: [], mode: "full_text" },
    );
    const ids = screen.hits.map((h) => h.id);
    expect(ids).not.toContain(longId);
    const part = must(
      await owner.db
        .from("fragment")
        .select("id, text")
        .eq("split_from", longId)
        .like("text", "%réarmement%")
        .single(),
    );
    expect(ids).toContain(part.id);

    const g = await gatherQuestion(owner.db, {
      projectId,
      question: "Où sont repérés les clapets à réarmement ?",
      asOf: new Date().toISOString().slice(0, 10),
      filters: {},
      arms: [],
    });
    const rows = await g.search("clapets réarmement", 1, false);
    expect(rows.map((r) => r.fragment_id)).toContain(part.id);
    expect(rows.map((r) => r.fragment_id)).not.toContain(longId);
  });
});
