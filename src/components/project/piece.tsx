import { useT } from "@/i18n";
import type { Database } from "@/lib/database.types";
import { stem } from "@/lib/intake/classify";

type Kind = Database["public"]["Enums"]["piece_kind"];

/**
 * The name an `other` piece is shown under: its own label, or none when that label only repeats
 * the file's name, as the classification rules write it for an annex they cannot name (a type
 * column that repeats the file column reads as a fault, and doubles the table's width).
 */
export function otherLabel(label: string | null | undefined, fileName?: string): string | null {
  const own = label?.trim();
  if (!own) return null;
  if (fileName && own.toLowerCase() === stem(fileName).trim().toLowerCase()) return null;
  return own;
}

/** The kind of a contract piece, its own name for `other`, its number for a change order. */
export function PieceKind({
  kind,
  label,
  fileName,
}: {
  kind: Kind | null;
  label?: string | null;
  /** The piece's file: an `other` label that only repeats it is not shown. */
  fileName?: string;
}) {
  const t = useT();
  if (!kind) return null;
  if (kind === "change_order" && label) return <>{t("changeOrders.numbered", { number: label })}</>;
  const own = kind === "other" ? otherLabel(label, fileName) : null;
  return <>{own ?? t(`pieceKinds.${kind}`)}</>;
}

/** Where a fragment sits in its piece: a DPGF row, a page, or nothing for a .docx. */
export function FragmentLocation({
  fragment,
}: {
  fragment: { page: number | null; sheet?: string | null; row_number?: number | null };
}) {
  const t = useT();
  if (fragment.sheet)
    return (
      <>{t("specification.location", { sheet: fragment.sheet, row: fragment.row_number ?? "–" })}</>
    );
  return <>{fragment.page ?? "–"}</>;
}
