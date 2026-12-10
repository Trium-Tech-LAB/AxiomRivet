// R103: the registers' workbooks, labelled from the catalogs (maintainer, 2026-12-10): the JSON
// lines keep the database's identifiers, each header cell's note gives them.
import { catalogs, type Locale } from "@/i18n";
import { DISPLAYED_CHECK_RESULT, REVISION_CHECKS } from "./rules";
import { ARCHIVED } from "./tables";

/** The columns of a register's sheet: the displayed views' own, else the archived ones. */
export const registerColumns = (table: string): readonly string[] =>
  table === "displayed_check_result"
    ? DISPLAYED_CHECK_RESULT
    : table === "revision_check"
      ? REVISION_CHECKS
      : (ARCHIVED[table] ?? []);

/** A register sheet's name in a locale; the identifier when the catalog has none. */
export function registerSheetName(locale: Locale, table: string) {
  const names: Record<string, string> = catalogs[locale].archive.registerSheets;
  // Not cut: the unit test holds every name to Excel's 31 characters.
  return names[table] ?? table;
}

/** A register column's header in a locale; the identifier when the catalog has none. */
export function registerColumnLabel(locale: Locale, column: string) {
  const labels: Record<string, string> = catalogs[locale].archive.registerColumns;
  return labels[column] ?? column;
}
