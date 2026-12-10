// R12b: the register of refusals as the screen and the export read it. Codes are the database's
// English identifiers; their labels live in the catalogs.
import { z } from "zod";

import { REGISTER_KINDS, type RegisterKind } from "../register/kinds";
import { keptByReviewer, reviewerFilterSchema } from "../reviewers/reviewers";

export { REGISTER_KINDS, type RegisterKind } from "../register/kinds";

export const REFUSAL_KINDS = ["index_returned", "remark_not_accepted"] as const;
export type RefusalKind = (typeof REFUSAL_KINDS)[number];

/** The fixed list of causes per kind (refusal_cause_fits in the database). */
export const CAUSES = {
  index_returned: [
    "incomplete",
    "calculation_to_redo",
    "contract_requirement_not_taken_up",
    "remark_not_taken_up",
    "inconsistent_with_other_document",
    "presentation",
    "other",
  ],
  remark_not_accepted: [
    "outside_contract",
    "already_answered",
    "contradicted_by_contract_piece",
    "technical_basis_missing",
    "request_unclear",
    "other",
  ],
} as const;
export type RefusalCause = (typeof CAUSES)[RefusalKind][number];
export const ALL_CAUSES = [...new Set([...CAUSES.index_returned, ...CAUSES.remark_not_accepted])];

export type RefusalRow = {
  id: string;
  kind: RefusalKind;
  cause: RefusalCause;
  note: string | null;
  entryId: string | null;
  /** The register entry's title, when the document has one. */
  title: string | null;
  /** The register entry's kind of document (R41 counts per document type). */
  entryKind: RegisterKind | null;
  documentCode: string | null;
  index: string | null;
  workPackageId: string | null;
  partyId: string | null;
  /** ISO timestamp of the record. */
  at: string;
  /** R99: the reviewer key of the remark's file; null for an index refused to a design office. */
  reviewerKey?: string | null;
  /** A remark: its text and where the source viewer opens it. */
  remark: { text: string; fragmentId: string | null; documentId: string } | null;
};

export const refusalFilterSchema = z.object({
  kind: z.enum(REFUSAL_KINDS).optional(),
  cause: z.enum(ALL_CAUSES as [RefusalCause, ...RefusalCause[]]).optional(),
  party: z.uuid().optional(),
  wp: z.uuid().optional(),
  doc: z.string().max(500).optional(),
  type: z.enum(REGISTER_KINDS).optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  reviewer: reviewerFilterSchema.optional(),
});
export type RefusalFilter = z.infer<typeof refusalFilterSchema>;

/** The refusals the filter keeps, in the order given. The screen and the export both use it. */
export function filterRefusals(rows: RefusalRow[], f: RefusalFilter): RefusalRow[] {
  return rows.filter((r) => {
    const day = r.at.slice(0, 10);
    return (
      (!f.kind || r.kind === f.kind) &&
      (!f.cause || r.cause === f.cause) &&
      (!f.party || r.partyId === f.party) &&
      (!f.wp || r.workPackageId === f.wp) &&
      (!f.doc || r.documentCode === f.doc) &&
      (!f.type || r.entryKind === f.type) &&
      (!f.from || day >= f.from) &&
      (!f.to || day <= f.to) &&
      keptByReviewer(r.reviewerKey, f.reviewer)
    );
  });
}
