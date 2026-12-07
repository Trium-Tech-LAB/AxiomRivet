import { beforeAll, describe, expect, it } from "vitest";
import { importReferenceCsv } from "@/lib/reference/csv.server";
import { importReferenceFile } from "@/lib/reference/import.server";
import { md, STANDARD_MD } from "../fixtures/reference";
import { newUser } from "./helpers";

// R17: the CSV of references, clauses and typed values, in the default mode (reference_only):
// references and clause numbers only, each typed requirement a proposal, every line counted.
// Invented references only.

type User = Awaited<ReturnType<typeof newUser>>;
let owner: User;
let stranger: User;
let projectId: string;

const file = (lines: string[]) => ({
  name: "references.csv",
  bytes: new TextEncoder().encode(lines.join("\n")),
});

const CSV = [
  "kind,reference,title,edition_on,clause,requirement,quantity_kind,comparator,threshold,unit",
  "voluntary_standard,FAB-STD-0301,Fabricated duct standard,2021-03-01,4.1,,,,,",
  "voluntary_standard,FAB-STD-0301,,2021-03-01,4.2,Main duct air velocity,velocity,le,5,m/s",
  "regulation,FAB-REG-0301,Fabricated decree,,12,Smoke extract in every corridor,,,,",
  "regulation,FAB-REG-0301,,,not-a-clause,,,,,",
];

beforeAll(async () => {
  [owner, stranger] = await Promise.all([newUser(), newUser()]);
  const { data, error } = await owner.db
    .from("project")
    .insert({ name: "Reference CSV" })
    .select("id")
    .single();
  if (error) throw error;
  projectId = data.id;
}, 60_000);

describe("CSV of references", () => {
  it("adds the texts, their clauses and proposed requirements, and nothing on a second run", async () => {
    const first = await importReferenceCsv(owner.db, projectId, file(CSV));
    expect(first).toEqual({
      ok: true,
      rows: 4,
      textsCreated: 1,
      textsFound: 0,
      clauses: 2,
      requirementsProposed: 1,
      requirementsAlready: 0,
      refused: [
        { line: 4, error: "regulationFile" },
        { line: 5, error: "clause" },
      ],
    });
    const texts = await owner.db
      .from("document")
      .select("reference_code, storage_path, edition_on, reference_clause(clause), fragment(count)")
      .eq("project_id", projectId)
      .eq("phase", "reference")
      .order("reference_code");
    expect(texts.error).toBeNull();
    expect(
      texts.data?.map((d) => [
        d.reference_code,
        d.storage_path,
        d.edition_on,
        d.reference_clause.map((c) => c.clause).sort(),
        d.fragment[0]?.count,
      ]),
    ).toEqual([["FAB-STD-0301", null, "2021-03-01", ["4.1", "4.2"], 0]]);
    const typed = await owner.db
      .from("requirement_version")
      .select("status, origin, text, quantity_kind, comparator, threshold, unit, passage")
      .eq("project_id", projectId)
      .order("text");
    expect(typed.data).toEqual([
      {
        status: "proposed",
        origin: "human",
        text: "Main duct air velocity",
        quantity_kind: "velocity",
        comparator: "le",
        threshold: "5",
        unit: "m/s",
        passage: null,
      },
    ]);

    const again = await importReferenceCsv(owner.db, projectId, file(CSV));
    expect(again).toMatchObject({
      ok: true,
      textsCreated: 0,
      textsFound: 1,
      clauses: 0,
      requirementsProposed: 0,
      requirementsAlready: 1,
    });
  });

  it("adds requirements to a text imported from its file, refusing clauses it does not have", async () => {
    const imported = await importReferenceFile(
      owner.db,
      projectId,
      { name: "fab-std.md", type: "text/markdown", bytes: md(STANDARD_MD) },
      {
        kind: "voluntary_standard",
        reference: "FAB-STD-0399",
      },
    );
    if (!imported.ok) throw new Error(imported.error);
    const clauses = await owner.db
      .from("reference_clause")
      .select("clause")
      .eq("document_id", imported.documentId)
      .order("ordinal");
    const known = clauses.data?.[0]?.clause;
    if (!known) throw new Error("the fixture has no clause");
    const result = await importReferenceCsv(
      owner.db,
      projectId,
      file([
        "kind;reference;clause;requirement",
        `voluntary_standard;FAB-STD-0399;${known};Typed from the licensed copy`,
        "voluntary_standard;FAB-STD-0399;99.9;Not a clause of the imported text",
      ]),
    );
    expect(result).toMatchObject({
      ok: true,
      textsCreated: 0,
      textsFound: 1,
      requirementsProposed: 1,
      refused: [{ line: 3, error: "clauseUnknown" }],
    });
  });

  it("is refused to an account without a role in the project", async () => {
    expect(await importReferenceCsv(stranger.db, projectId, file(CSV))).toEqual({
      ok: false,
      error: "forbidden",
    });
  });
});
