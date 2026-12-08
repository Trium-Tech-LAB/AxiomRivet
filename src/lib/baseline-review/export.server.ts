// R83: the findings a person sorted as questions to the project manager, one sheet, in the locale
// active at export time.

import ExcelJS from "exceljs";
import { type Locale, translate } from "@/i18n";
import { findingSummary } from "./summary";
import type { RunView } from "./view.server";

export async function exportQuestions(run: RunView, locale: Locale) {
  const t = (key: Parameters<typeof translate>[1], vars?: Record<string, string | number>) =>
    translate(locale, key, vars);
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet(t("baselineReview.export.sheet"));
  sheet.addRow(
    (["number", "workPackage", "kind", "detail", "sources", "comment", "validation"] as const).map(
      (c) => t(`baselineReview.export.columns.${c}`),
    ),
  ).font = { bold: true };
  let n = 0;
  for (const f of run.findings) {
    if (f.triage?.status !== "question") continue;
    n++;
    sheet.addRow([
      n,
      f.workPackage ?? t("baselineReview.findings.common"),
      t(`baselineReview.findings.kinds.${f.kind}`),
      findingSummary(f, (key, vars) => t(key, vars)),
      f.sources.map((s) => (s.passage ? `${s.fileName}: "${s.passage}"` : s.fileName)).join("\n"),
      f.triage.comment ?? "",
      f.indicative ? t("validation.featureIndicative") : t("validation.ruleValidated"),
    ]);
  }
  sheet.columns.forEach((column, i) => {
    column.width = [6, 12, 34, 50, 70, 50, 30][i];
  });
  sheet.eachRow((row) => {
    row.alignment = { vertical: "top", wrapText: true };
  });
  return {
    fileName: `${t("baselineReview.export.fileName")}.xlsx`,
    base64: Buffer.from(await workbook.xlsx.writeBuffer()).toString("base64"),
  };
}
