// R115 (docs/ROADMAP.md, 1.11): the trade glossary applied to the query, no model call. The three
// searches take the arms from the server; with none they run as before 1.11. Fabricated pieces.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { searchCandidates } from "@/lib/assessment/assess.server";
import { gatherQuestion } from "@/lib/assistant/assistant.server";
import { searchProjectWith } from "@/lib/search/screen.server";
import { type Db, newUser, ownerSql, storedAt } from "./helpers";

const E = String.fromCodePoint(0xe9);
const PERMISSION_DENIED = "42501";

type Account = Awaited<ReturnType<typeof newUser>>;
let owner: Account;
let admin: Account;
let projectId: string;
const ids: Record<string, string> = {};

const must = <T>(r: { data: T; error: { message: string } | null }) => {
  if (r.error) throw new Error(r.error.message);
  return r.data as NonNullable<T>;
};

// Each passage says what its question asks in other words than the question's.
const PASSAGES = {
  full: `La centrale de traitement d'air du bloc A assure un soufflage de 4 200 m3/h.`,
  short: `La CTA du bloc B est pos${E}e en toiture terrasse sur plots antivibratiles.`,
  other: `Les menuiseries ext${E}rieures sont en aluminium laqu${E}.`,
  english: "The AHU serving level 2 is fitted with an F7 filter section.",
};

async function addPiece(db: Db, texts: string[], language: "french" | "english") {
  const document = must(
    await db.rpc("import_specification", {
      p_project_id: projectId,
      p_file_name: `cctp-${language}.pdf`,
      ...storedAt(projectId),
      p_fragments: texts.map((text, ordinal) => ({
        ordinal,
        section_path: [`Section ${ordinal + 1}`],
        article: `${ordinal + 1}`,
        page: ordinal + 1,
        text,
      })),
      p_language: language,
    }),
  );
  const rows = must(
    await db.from("fragment").select("id, text").eq("document_id", document).order("ordinal"),
  );
  return rows;
}

beforeAll(async () => {
  owner = await newUser();
  admin = await newUser();
  ownerSql(`insert into public.deployment_admin_grant (user_id, action, display_name,
    granted_by_name) values ('${admin.userId}', 'grant', 'Fabricated Admin', 'Test operator')`);
  projectId = must(
    await owner.db.from("project").insert({ name: "Glossary test" }).select().single(),
  ).id;
  const french = await addPiece(
    owner.db,
    [PASSAGES.full, PASSAGES.short, PASSAGES.other],
    "french",
  );
  const english = await addPiece(owner.db, [PASSAGES.english], "english");
  for (const row of [...french, ...english]) {
    const key = Object.entries(PASSAGES).find(([, text]) => text === row.text)?.[0];
    if (key) ids[key] = row.id;
  }
}, 120_000);

afterAll(() => {
  // The glossary is the deployment's: the pairs a test added are retired, never deleted.
  ownerSql(`insert into public.search_glossary_retirement (term_id, retired_by)
    select g.id, '${admin.userId}' from public.search_glossary_term g
    where g.created_by = '${admin.userId}'
    on conflict (term_id) do nothing`);
});

const remarkIds = async (query: string, arms: ("glossary" | "reverse_questions")[]) =>
  (await searchCandidates(owner.db, projectId, query, null, { arms })).candidates.map((c) => c.id);
const screenIds = async (q: string, arms: "glossary"[] | []) =>
  (await searchProjectWith(owner.db, projectId, { q }, { arms, mode: "full_text" })).hits.map(
    (h) => h.id,
  );
const assistantIds = async (question: string, arms: "glossary"[] | []) => {
  const g = await gatherQuestion(owner.db, {
    projectId,
    question,
    asOf: new Date().toISOString().slice(0, 10),
    filters: {},
    arms,
  });
  return (await g.search(question, 1, false)).map((r) => r.fragment_id);
};

describe("the glossary arm (R115)", () => {
  it("finds the passage written in full from a question with the abbreviation, and the reverse", async () => {
    const short = "Quel débit pour la CTA ?";
    expect(await remarkIds(short, [])).not.toContain(ids.full);
    expect(await remarkIds(short, ["glossary"])).toContain(ids.full);

    const full = "Comment est fixée la centrale de traitement d'air ?";
    expect(await remarkIds(full, [])).not.toContain(ids.short);
    expect(await remarkIds(full, ["glossary"])).toContain(ids.short);

    // The search screen takes every word of its query: the term or its equivalent.
    expect(await screenIds("CTA soufflage", [])).toEqual([]);
    expect(await screenIds("CTA soufflage", ["glossary"])).toEqual([ids.full]);
    expect(await screenIds("centrale de traitement d'air toiture", ["glossary"])).toEqual([
      ids.short,
    ]);

    // The assistant.
    expect(await assistantIds(short, [])).not.toContain(ids.full);
    expect(await assistantIds(short, ["glossary"])).toContain(ids.full);
  });

  it("applies an English pair to an English piece", async () => {
    expect(await screenIds("air handling unit filter", [])).toEqual([]);
    expect(await screenIds("air handling unit filter", ["glossary"])).toEqual([ids.english]);
  });

  it("returns exactly what the search returned before when no arm is passed", async () => {
    for (const query of ["Quel soufflage pour la CTA du bloc A ?", "menuiseries aluminium"]) {
      const before = must(
        await owner.db.rpc("search_fragments", { p_project_id: projectId, p_query: query }),
      );
      const none = must(
        await owner.db.rpc("search_fragments", {
          p_project_id: projectId,
          p_query: query,
          p_arms: [],
        }),
      );
      expect(none).toEqual(before);
      const screenBefore = must(
        await owner.db.rpc("search_project_fragments", {
          p_project_id: projectId,
          p_query: query,
        }),
      );
      const screenNone = must(
        await owner.db.rpc("search_project_fragments", {
          p_project_id: projectId,
          p_query: query,
          p_arms: [],
        }),
      );
      expect(screenNone).toEqual(screenBefore);
    }
    // The text a search reads is the query itself without the arm.
    expect(must(await owner.db.rpc("search_query_text", { p_text: "la CTA", p_arms: [] }))).toBe(
      "la CTA",
    );
    expect(
      must(await owner.db.rpc("search_query_text", { p_text: "la CTA", p_arms: ["glossary"] })),
    ).toBe("la CTA centrale de traitement d'air");
  });

  it("leaves a term inside an equipment tag unexpanded, and keeps a hyphenated word", async () => {
    // R118: "CTA-01" names one unit; expanding it ranked every air handling unit first.
    const read = async (text: string) =>
      must(await owner.db.rpc("search_query_text", { p_text: text, p_arms: ["glossary"] }));
    expect(await read("Quand la CTA-01 fonctionne-t-elle ?")).toBe(
      "Quand la CTA-01 fonctionne-t-elle ?",
    );
    expect(await read("la VMC-R1 et la CTA")).toBe(
      "la VMC-R1 et la CTA centrale de traitement d'air",
    );
    expect(await read("le clapet coupe-feu")).toBe("le clapet coupe-feu CCF");
  });

  it("never reads another project's passage through an equivalent", async () => {
    const stranger = await newUser();
    const theirs = must(
      await stranger.db.from("project").insert({ name: "Elsewhere" }).select().single(),
    ).id;
    const found = must(
      await stranger.db.rpc("search_fragments", {
        p_project_id: projectId,
        p_query: "CTA",
        p_arms: ["glossary"],
      }),
    );
    expect(found).toEqual([]);
    const own = must(
      await stranger.db.rpc("search_project_fragments", {
        p_project_id: theirs,
        p_query: "CTA",
        p_arms: ["glossary"],
      }),
    );
    expect(own).toEqual([]);
  });
});

describe("the glossary and the switches", () => {
  it("are edited by a deployment administrator only, in the audit trail", async () => {
    const term = `zq${Date.now().toString(36)}`;
    const refused = await owner.db.rpc("add_search_glossary_term", {
      p_language: "french",
      p_term: term,
      p_equivalent: `bouche de reprise`,
    });
    expect(refused.error?.code).toBe(PERMISSION_DENIED);
    const switched = await owner.db.rpc("set_search_arm", {
      p_arm: "glossary",
      p_enabled: true,
      p_operator_name: "Someone",
    });
    expect(switched.error?.code).toBe(PERMISSION_DENIED);

    const id = must(
      await admin.db.rpc("add_search_glossary_term", {
        p_language: "french",
        p_term: ` ${term} `,
        p_equivalent: "bouche   de reprise",
      }),
    );
    const row = must(await admin.db.from("search_glossary_term").select("*").eq("id", id).single());
    expect(row).toMatchObject({ term, equivalent: "bouche de reprise", created_by: admin.userId });
    // The same pair, either way round, is refused.
    const again = await admin.db.rpc("add_search_glossary_term", {
      p_language: "french",
      p_term: "Bouche de reprise",
      p_equivalent: term.toUpperCase(),
    });
    expect(again.error?.code).toBe("AR240");
    // A side with no word the search can use (stop words only).
    const empty = await admin.db.rpc("add_search_glossary_term", {
      p_language: "french",
      p_term: "de la",
      p_equivalent: term,
    });
    expect(empty.error?.code).toBe("AR241");

    expect(
      must(await owner.db.rpc("search_query_text", { p_text: term, p_arms: ["glossary"] })),
    ).toBe(`${term} bouche de reprise`);
    must(await admin.db.rpc("retire_search_glossary_term", { p_term_id: id }));
    expect(
      must(await owner.db.rpc("search_query_text", { p_text: term, p_arms: ["glossary"] })),
    ).toBe(term);
    // Retired, never deleted or changed.
    const kept = must(await admin.db.from("search_glossary_term").select("id").eq("id", id));
    expect(kept).toHaveLength(1);
    const audited = ownerSql(
      `select count(*) from public.audit_event a where (a.table_name = 'search_glossary_term'
        and a.row_id = '${id}') or (a.table_name = 'search_glossary_retirement' and a.row_id = (
        select r.id::text from public.search_glossary_retirement r where r.term_id = '${id}'))`,
    );
    expect(Number(audited)).toBe(2);
  });

  it("refuses to change or delete a pair, even for the server's own key", async () => {
    const seeded = ownerSql(
      `select id from public.search_glossary_term where created_by is null limit 1`,
    );
    expect(() =>
      ownerSql(`update public.search_glossary_term set term = 'x' where id = '${seeded}'`),
    ).toThrow();
    expect(() =>
      ownerSql(`delete from public.search_glossary_term where id = '${seeded}'`),
    ).toThrow();
  });

  it("computes the screen's query once per search, not once per passage", () => {
    // An inlined CTE ran the glossary rewrite for each passage: 33 s on 6,700 passages.
    const definition = ownerSql(
      `select pg_get_functiondef('public.search_project_fragments(uuid, text,
        public.fragment_phase, uuid, public.piece_kind, date, integer,
        public.search_arm[])'::regprocedure)`,
    );
    expect(definition.split("with terms as materialized (").length - 1).toBe(2);
    expect(definition).not.toContain("with terms as (");
  });
});
