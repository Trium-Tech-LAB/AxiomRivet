import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { catalogs, type Locale, translate } from "@/i18n";
import { findBannedWords } from "@/i18n/banned-words";
import { assessProject } from "@/lib/assessment/assess.server";
import { importCommentFile } from "@/lib/comments/import.server";
import type { Anchor } from "@/lib/comments/types";
import { buildResponseExport, buildResponseSheet } from "@/lib/export.server";
import { SimulatedModel } from "@/lib/llm";
import { importSpecificationFile } from "@/lib/specification/import.server";
import { type Db, newUser, serviceClient, storedAt } from "./helpers";

const load = (name: string): Uint8Array =>
  new Uint8Array(
    readFileSync(fileURLToPath(new URL(`../fixtures/files/${name}`, import.meta.url))),
  );

const HEADERS = [
  "comment",
  "location",
  "article",
  "page",
  "passage",
  "technicalMerit",
  "contractStatus",
  "reply",
  "status",
  "model",
] as const;

async function must<T>(
  query: PromiseLike<{ data: T; error: { message: string } | null }>,
): Promise<NonNullable<T>> {
  const { data, error } = await query;
  if (error || data === null || data === undefined) throw new Error(error?.message ?? "no data");
  return data as NonNullable<T>;
}

/** Expected rows, computed from the raw tables (not from the view the export reads). */
async function expectedRows(db: Db, projectId: string, locale: Locale) {
  const t = (key: Parameters<typeof translate>[1], vars?: Record<string, string | number>) =>
    translate(locale, key, vars);
  const comments = await must(
    db
      .from("comment")
      .select("id, ordinal, anchor, original_text")
      .eq("project_id", projectId)
      .order("document_id")
      .order("ordinal"),
  );
  const assessments = await must(
    db.from("assessment").select("*").eq("project_id", projectId).order("seq"),
  );
  const citations = await must(db.from("citation").select("*").eq("project_id", projectId));
  const fragments = await must(db.from("fragment").select("*").eq("project_id", projectId));

  return comments.map((comment) => {
    const latest = assessments.filter((a) => a.comment_id === comment.id).at(-1);
    const cited = citations
      .filter((c) => c.assessment_id === latest?.id)
      .sort((a, b) => a.ordinal - b.ordinal)
      .map((c) => ({ c, fragment: fragments.find((f) => f.id === c.fragment_id) }));
    const anchor = comment.anchor as Anchor;
    return [
      comment.original_text,
      anchor.kind === "cell"
        ? t("anchor.cell", { sheet: anchor.sheet, cell: anchor.cell })
        : anchor.kind === "pdf"
          ? t("anchor.pdf", { page: anchor.page })
          : t("anchor.bcf", { topic: anchor.topic }),
      cited.map(({ fragment }, i) => `[${i + 1}] ${fragment?.article ?? ""}`).join("\n"),
      cited.map(({ fragment }, i) => `[${i + 1}] ${fragment?.page ?? ""}`).join("\n"),
      cited.map(({ c }, i) => `[${i + 1}] ${c.passage}`).join("\n"),
      latest ? t(`assessment.technicalMerit.${latest.technical_merit}`) : "",
      latest ? t(`assessment.contractStatus.${latest.contract_status}`) : "",
      latest?.proposed_reply ?? "",
      latest?.status === "validated"
        ? t("export.status.validated")
        : latest?.status === "rejected"
          ? t("export.status.rejected")
          : t("export.status.notValidated"),
      // A model proposal carries the label of its feature, not validated in this database.
      latest?.origin === "llm" ? t("validation.featureIndicative") : "",
    ];
  });
}

/** Reads the first worksheet back as rows of strings (empty cells as ""). */
async function readSheet(bytes: Uint8Array) {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(bytes as unknown as ArrayBuffer);
  const sheet = workbook.worksheets[0];
  if (!sheet) throw new Error("no worksheet");
  const rows = sheet.getSheetValues().slice(1) as unknown[][];
  return {
    sheet,
    rows: rows.map((row) => HEADERS.map((_, i) => String(row[i + 1] ?? ""))),
  };
}

describe("response sheet export", () => {
  it("lists every comment with its latest assessment, in the catalog locale", async () => {
    const { db } = await newUser();
    const project = await must(
      db.from("project").insert({ name: "Export test" }).select("id").single(),
    );
    const projectId = project.id;

    const spec = await importSpecificationFile(db, projectId, {
      name: "cctp-numbered.pdf",
      type: "application/pdf",
      bytes: load("cctp-numbered.pdf"),
    });
    expect(spec.ok).toBe(true);
    const imported = await importCommentFile(
      db,
      projectId,
      {
        name: "visa.xlsx",
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        bytes: load("visa.xlsx"),
      },
      { type: "review_sheet", sheet: "Visa", mapping: { comment: "C" } },
    );
    expect(imported.ok).toBe(true);
    await assessProject(db, new SimulatedModel(), projectId);

    // One human validation and one rejection, each a new row revising the current one.
    const current = await must(
      db
        .from("current_assessment")
        .select("id, comment_id, technical_merit, contract_status, proposed_reply")
        .eq("project_id", projectId),
    );
    const ordered = await must(
      db
        .from("comment")
        .select("id")
        .eq("project_id", projectId)
        .order("document_id")
        .order("ordinal"),
    );
    const [validatedId, rejectedId] = ordered.map((c) => c.id);
    const decide = async (commentId: string | undefined, status: "validated" | "rejected") => {
      const revised = current.find((a) => a.comment_id === commentId);
      if (!commentId || !revised) throw new Error("comment without assessment");
      const cited = await must(
        db.from("citation").select("ordinal, fragment_id, passage").eq("assessment_id", revised.id),
      );
      const recorded = await db.rpc("record_assessment", {
        p_comment_id: commentId,
        p_technical_merit: revised.technical_merit,
        p_contract_status: revised.contract_status,
        p_proposed_reply: revised.proposed_reply,
        p_origin: "human",
        p_status: status,
        p_citations: cited
          .sort((a, b) => a.ordinal - b.ordinal)
          .map(({ fragment_id, passage }) => ({ fragment_id, passage })),
        p_revises_id: revised.id,
      });
      expect(recorded.error).toBeNull();
    };
    await decide(validatedId, "validated");
    await decide(rejectedId, "rejected");

    // A second source imported after the assessment: its comments have no assessment at all.
    const unassessed = await importCommentFile(
      db,
      projectId,
      { name: "annotated.pdf", type: "application/pdf", bytes: load("annotated.pdf") },
      { type: "annotated_pdf" },
    );
    expect(unassessed.ok).toBe(true);

    const english = await readSheet(await buildResponseSheet(db, projectId, "en"));
    const expected = await expectedRows(db, projectId, "en");
    expect(expected.length).toBeGreaterThan(2);
    expect(english.rows).toEqual([
      HEADERS.map((key) => translate("en", `export.headers.${key}`)),
      ...expected,
    ]);

    const body = english.rows.slice(1);
    const textOf = async (id: string | undefined) =>
      (
        await must(
          db
            .from("comment")
            .select("original_text")
            .eq("id", id ?? "")
            .single(),
        )
      ).original_text;
    expect(body.filter((row) => row[8] === "Validated").map((row) => row[0])).toEqual([
      await textOf(validatedId),
    ]);
    expect(body.filter((row) => row[8] === "Rejected").map((row) => row[0])).toEqual([
      await textOf(rejectedId),
    ]);
    expect(body.filter((row) => row[8] === "Not validated").length).toBe(body.length - 2);
    // Comments without assessment are listed with empty axes, reply and references.
    expect(body.some((row) => row[5] === "" && row[6] === "" && row[4] === "")).toBe(true);
    // A cited row exposes its reference columns.
    expect(body.some((row) => row[2] !== "" && row[3] !== "" && row[4] !== "")).toBe(true);
    expect(english.sheet.name).toBe(translate("en", "export.sheetName"));
    expect(english.sheet.getRow(1).font?.bold).toBe(true);
    expect(english.sheet.views[0]).toMatchObject({ state: "frozen", ySplit: 1 });

    const french = await readSheet(await buildResponseSheet(db, projectId, "fr"));
    expect(french.rows[0]).toEqual(HEADERS.map((key) => catalogs.fr.export.headers[key]));
    expect(french.rows.slice(1)).toEqual(await expectedRows(db, projectId, "fr"));
  });

  it("numbers the citations of a row in citation order, the same in each column", async () => {
    const { db } = await newUser();
    const project = await must(
      db.from("project").insert({ name: "Export numbering" }).select("id").single(),
    );
    const spec = await must(
      db.rpc("import_specification", {
        p_project_id: project.id,
        p_file_name: "cctp.pdf",
        ...storedAt(project.id),
        p_fragments: [
          { ordinal: 0, article: "3.2.1", page: 4, text: "Premier passage cite par la reponse." },
          { ordinal: 1, article: null, page: null, text: "Second passage cite par la reponse." },
        ],
      }),
    );
    const fragments = await must(
      db.from("fragment").select("id, ordinal").eq("document_id", spec).order("ordinal"),
    );
    const comment = await must(
      serviceClient()
        .from("comment")
        .insert({
          project_id: project.id,
          document_id: spec,
          ordinal: 0,
          anchor: { kind: "cell", sheet: "Visa", cell: "B2" },
          original_text: "Une remarque.",
        })
        .select("id")
        .single(),
    );
    const recorded = await db.rpc("record_assessment", {
      p_comment_id: comment.id,
      p_technical_merit: "justified",
      p_contract_status: "in_scope",
      p_proposed_reply: "Voir ci-dessus.",
      p_origin: "human",
      p_status: "validated",
      p_citations: [
        { fragment_id: fragments[1]?.id, passage: "Second passage" },
        { fragment_id: fragments[0]?.id, passage: "Premier passage" },
      ],
    });
    expect(recorded.error).toBeNull();
    const { rows } = await readSheet(await buildResponseSheet(db, project.id, "en"));
    expect(rows[1]?.slice(2, 5)).toEqual([
      "[1] \n[2] 3.2.1",
      "[1] \n[2] 4",
      "[1] Second passage\n[2] Premier passage",
    ]);

    // The remarks whose validated reply the file holds are named to the caller: only those are
    // proposed as sent.
    expect((await buildResponseExport(db, project.id, "en")).written).toEqual([comment.id]);

    // Audit lot 4 (expert review): a reply recorded around the screen with a verdict word is
    // never written (invariant 1); its cell says so, and the remark is named to the caller.
    const around = await db.rpc("record_assessment", {
      p_comment_id: comment.id,
      p_technical_merit: "justified",
      p_contract_status: "in_scope",
      p_proposed_reply: "Le réseau est conforme au CCTP.",
      p_origin: "human",
      p_status: "validated",
      p_citations: [{ fragment_id: fragments[0]?.id, passage: "Premier passage" }],
    });
    expect(around.error).toBeNull();
    const exported = await buildResponseExport(db, project.id, "fr");
    expect(exported.withheld).toEqual([comment.id]);
    expect(exported.written).toEqual([]);
    const cells = (await readSheet(exported.bytes)).rows[1]?.map(String) ?? [];
    expect(cells).toContain(translate("fr", "export.replyWithheld"));
    expect(cells.join(" ")).not.toMatch(/conforme/i);
  });

  it("writes the cells a person reading the sheet expects, from values written by hand", async () => {
    // Not derived from the export logic: every expected cell below is a literal (audit finding 15).
    const { db } = await newUser();
    const project = await must(
      db.from("project").insert({ name: "Export literal" }).select("id").single(),
    );
    const spec = await must(
      db.rpc("import_specification", {
        p_project_id: project.id,
        p_file_name: "cctp.pdf",
        ...storedAt(project.id),
        p_fragments: [
          { ordinal: 0, article: "3.2.1", page: 4, text: "Les gaines sont en acier galvanise." },
        ],
      }),
    );
    const fragment = await must(db.from("fragment").select("id").eq("document_id", spec).single());
    const addComment = async (ordinal: number, anchor: Anchor, text: string) =>
      (
        await must(
          serviceClient()
            .from("comment")
            .insert({
              project_id: project.id,
              document_id: spec,
              ordinal,
              anchor,
              original_text: text,
            })
            .select("id")
            .single(),
        )
      ).id;
    const proposed = await addComment(
      0,
      { kind: "cell", sheet: "Visa", cell: "B2" },
      "Nature des gaines ?",
    );
    await addComment(1, { kind: "pdf", page: 7, rect: [0, 0, 1, 1] }, "Autre remarque.");
    const validated = await addComment(2, { kind: "bcf", topic: "T-12" }, "Sujet BCF.");
    const record = async (commentId: string, extra: Record<string, unknown>) => {
      const recorded = await db.rpc("record_assessment", {
        p_comment_id: commentId,
        p_proposed_reply: "Voir ci-dessus.",
        p_citations: [{ fragment_id: fragment.id, passage: "Les gaines sont en acier" }],
        ...extra,
      } as never);
      expect(recorded.error).toBeNull();
    };
    await record(proposed, {
      p_technical_merit: "justified",
      p_contract_status: "in_scope",
      p_origin: "llm",
      p_status: "proposed",
      p_model: "m",
      p_prompt_version: "p",
    });
    await record(validated, {
      p_technical_merit: "partially_justified",
      p_contract_status: "disputed",
      p_proposed_reply: "Reponse corrigee.",
      p_origin: "human",
      p_status: "validated",
    });

    const { rows } = await readSheet(await buildResponseSheet(db, project.id, "en"));
    expect(rows).toEqual([
      [
        "Original comment",
        "Location",
        "Article",
        "Page",
        "Cited passage",
        "Technical merit",
        "Contract status",
        "Proposed reply",
        "Validation status",
        "Model proposal",
      ],
      [
        "Nature des gaines ?",
        "Visa, cell B2",
        "[1] 3.2.1",
        "[1] 4",
        "[1] Les gaines sont en acier",
        "Justified",
        "In the contract",
        "Voir ci-dessus.",
        "Not validated",
        // A model proposal whose prompt version names no validated feature version.
        "Not validated: indicative result",
      ],
      ["Autre remarque.", "page 7", "", "", "", "", "", "", "Not validated", ""],
      [
        "Sujet BCF.",
        "BCF topic T-12",
        "[1] 3.2.1",
        "[1] 4",
        "[1] Les gaines sont en acier",
        "Partially justified",
        "Open to interpretation",
        "Reponse corrigee.",
        "Validated",
        "",
      ],
    ]);

    // French: accented labels written as escapes, so that this file keeps to ASCII.
    const french = await readSheet(await buildResponseSheet(db, project.id, "fr"));
    expect(french.rows[0]).toEqual([
      "Remarque d'origine",
      "Localisation",
      "Article",
      "Page",
      "Passage cit\u00e9",
      "Bien-fond\u00e9 technique",
      "Statut contractuel",
      "R\u00e9ponse propos\u00e9e",
      "Statut de validation",
      "Proposition du mod\u00e8le",
    ]);
    expect(french.rows[1]?.[1]).toBe("Visa, cellule B2");
    expect(french.rows[1]?.slice(5, 7)).toEqual(["Fond\u00e9e", "Dans le march\u00e9"]);
    expect(french.rows[1]?.[8]).toBe("Non valid\u00e9e");
    expect(french.rows[3]?.[8]).toBe("Valid\u00e9e");
    expect(french.rows[1]?.[9]).toBe("Non valid\u00e9 : r\u00e9sultat indicatif");
    expect(french.rows[3]?.[9]).toBe("");
  });

  it("uses no banned verdict word in any export label", () => {
    for (const catalog of Object.values(catalogs))
      expect(findBannedWords(JSON.stringify(catalog.export))).toEqual([]);
  });
});
