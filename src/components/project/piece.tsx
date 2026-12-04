import { useT } from "@/i18n";
import type { Database } from "@/lib/database.types";

type Kind = Database["public"]["Enums"]["piece_kind"];

/** The kind of a contract piece, its own name for `other`. */
export function PieceKind({ kind, label }: { kind: Kind | null; label?: string | null }) {
  const t = useT();
  if (!kind) return null;
  return <>{kind === "other" && label ? label : t(`pieceKinds.${kind}`)}</>;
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
