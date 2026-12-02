import type { SupabaseClient } from "@supabase/supabase-js";
import ExcelJS from "exceljs";
import { type Locale, type MessageKey, translate } from "../i18n";
import { readChains } from "./chains/import.server";
import { readChainView } from "./chains/view.server";
import type { Anchor } from "./comments/types";
import type { Database } from "./database.types";

const COLUMNS = [
  { key: "comment", width: 50 },
  { key: "location", width: 24 },
  { key: "article", width: 18 },
  { key: "page", width: 8 },
  { key: "passage", width: 50 },
  { key: "technicalMerit", width: 22 },
  { key: "contractStatus", width: 26 },
  { key: "reply", width: 50 },
  { key: "status", width: 18 },
] as const;

const anchorLabel = (locale: Locale, anchor: Anchor) =>
  anchor.kind === "cell"
    ? translate(locale, "anchor.cell", { sheet: anchor.sheet, cell: anchor.cell })
    : anchor.kind === "pdf"
      ? translate(locale, "anchor.pdf", { page: anchor.page })
      : translate(locale, "anchor.bcf", { topic: anchor.topic });

/**
 * The response sheet of a project as an .xlsx file: one row per comment, in the order of the
 * review screen, from the latest assessment (invariant 6). Labels come from the catalog of
 * `locale`. Only a human decision shows as validated or rejected; every other row, assessed or
 * not, is marked "not validated".
 */
export async function buildResponseSheet(
  supabase: SupabaseClient<Database>,
  projectId: string,
  locale: Locale,
): Promise<Uint8Array> {
  const result = await supabase
    .from("comment")
    .select(
      "ordinal, anchor, original_text, current_assessment(technical_merit, contract_status, proposed_reply, status, citation(ordinal, passage, fragment(article, page)))",
    )
    .eq("project_id", projectId)
    .order("document_id")
    .order("ordinal");
  if (result.error) throw new Error(result.error.message);

  const t = (key: MessageKey) => translate(locale, key);
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet(t("export.sheetName"), {
    views: [{ state: "frozen", ySplit: 1 }],
  });
  sheet.columns = COLUMNS.map(({ key, width }) => ({
    header: t(`export.headers.${key}`),
    key,
    width,
  }));

  for (const comment of result.data) {
    const assessment = comment.current_assessment[0];
    const citations = [...(assessment?.citation ?? [])].sort((a, b) => a.ordinal - b.ordinal);
    // One line per citation, numbered in citation order so that the three columns line up.
    const join = (values: (string | number | null | undefined)[]) =>
      values.map((value, i) => `[${i + 1}] ${value ?? ""}`).join("\n");
    sheet.addRow({
      comment: comment.original_text,
      location: anchorLabel(locale, comment.anchor as Anchor),
      article: join(citations.map((c) => c.fragment?.article)),
      page: join(citations.map((c) => c.fragment?.page)),
      passage: join(citations.map((c) => c.passage)),
      technicalMerit: assessment
        ? t(`assessment.technicalMerit.${assessment.technical_merit}`)
        : "",
      contractStatus: assessment
        ? t(`assessment.contractStatus.${assessment.contract_status}`)
        : "",
      reply: assessment?.proposed_reply ?? "",
      status: t(
        assessment?.status === "validated"
          ? "export.status.validated"
          : assessment?.status === "rejected"
            ? "export.status.rejected"
            : "export.status.notValidated",
      ),
    });
  }

  sheet.getRow(1).font = { bold: true };
  sheet.eachRow((row) => {
    row.alignment = { wrapText: true, vertical: "top" };
  });
  await addChainSheets(supabase, projectId, locale, workbook);
  return new Uint8Array(await workbook.xlsx.writeBuffer());
}

/** Characters Excel refuses in a sheet name, and its length limit. */
const sheetName = (name: string, taken: Set<string>) => {
  const base = name.replace(/[[\]:*?/\\]/g, "-").slice(0, 31);
  let unique = base;
  for (let i = 2; taken.has(unique.toLowerCase()); i++)
    unique = `${base.slice(0, 31 - String(i).length - 1)}~${i}`;
  taken.add(unique.toLowerCase());
  return unique;
};

/**
 * One sheet per revision chain: revisions in columns, remark threads in rows, the review code of
 * each return under its revision, and each remark with its signals. Labels from the catalog.
 */
async function addChainSheets(
  supabase: SupabaseClient<Database>,
  projectId: string,
  locale: Locale,
  workbook: ExcelJS.Workbook,
) {
  const t = (key: MessageKey, vars?: Record<string, string | number>) =>
    translate(locale, key, vars);
  const taken = new Set(workbook.worksheets.map((w) => w.name.toLowerCase()));
  for (const chain of await readChains(supabase, projectId)) {
    const view = await readChainView(supabase, projectId, chain.documentCode);
    if (!view) continue;
    const sheet = workbook.addWorksheet(sheetName(chain.documentCode, taken), {
      views: [{ state: "frozen", ySplit: 2 }],
    });
    sheet.columns = view.returns.map(() => ({ width: 50 }));
    sheet.addRow(view.returns.map((r) => t("chains.revisionHeader", { revision: r.revision })));
    sheet.addRow(
      view.returns.map((r) =>
        r.reviewCode
          ? t("chains.reviewCodeLine", { code: r.reviewCode })
          : t("chains.noReviewCode"),
      ),
    );
    const remarks = new Map(view.returns.flatMap((r) => r.remarks.map((m) => [m.id, m])));
    for (const row of view.threads)
      sheet.addRow(
        row.map((id) => {
          const remark = id ? remarks.get(id) : undefined;
          if (!remark) return "";
          const signals = [remark.threadSignal, remark.replySignal]
            .filter((signal) => signal !== null)
            .map((signal) => t(`chains.signals.${signal}`));
          return [remark.text, ...signals.map((label) => `[${label}]`)].join("\n");
        }),
      );
    sheet.getRow(1).font = { bold: true };
    sheet.eachRow((row) => {
      row.alignment = { wrapText: true, vertical: "top" };
    });
  }
}
