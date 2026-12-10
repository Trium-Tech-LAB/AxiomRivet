// R95: the overdue review returns as a workbook for the chase, in the locale active at export
// time: document, index, deposit day, the review duration used and its source, the day the return
// was due and the days over. Counts days only: no sentence on who is liable or what is owed.

import ExcelJS from "exceljs";
import { type Locale, translate } from "@/i18n";
import type { LateReturnsRead } from "./late-returns.server";

const COLUMNS = [
  "document",
  "workPackage",
  "index",
  "depositedOn",
  "reviewDays",
  "source",
  "dueOn",
  "daysOver",
  "awaiting",
] as const;

export async function exportLateReturns(read: LateReturnsRead, locale: Locale) {
  const t = (key: Parameters<typeof translate>[1], vars?: Record<string, string | number>) =>
    translate(locale, key, vars);
  const day = (iso: string | null) =>
    iso
      ? new Intl.DateTimeFormat(locale, { dateStyle: "short", timeZone: "UTC" }).format(
          new Date(`${iso}T00:00:00Z`),
        )
      : "";
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet(t("lateReturns.export.sheet"));
  sheet.addRow(COLUMNS.map((c) => t(`lateReturns.export.columns.${c}`))).font = { bold: true };
  for (const r of read.overdue)
    sheet.addRow([
      `${r.code} ${r.title}`,
      r.workPackageId ? (read.packages[r.workPackageId] ?? "") : "",
      r.index ?? "",
      day(r.depositedOn),
      r.reviewDays,
      r.indicative
        ? `${t(`lateReturns.sources.${r.source}`)} (${t("lateReturns.indicative")})`
        : t(`lateReturns.sources.${r.source}`),
      day(r.dueOn),
      r.daysOver,
      // R99: the expected reviewers that have not returned the index.
      r.missing.join(", "),
    ]);
  sheet.columns.forEach((column, i) => {
    column.width = [50, 12, 8, 12, 12, 28, 12, 10, 30][i];
  });
  return {
    fileName: `${t("lateReturns.export.fileName")}.xlsx`,
    bytes: new Uint8Array(await workbook.xlsx.writeBuffer()),
  };
}
