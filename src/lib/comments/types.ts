/** Where a comment sits in its source. Stored as is in `comment.anchor`. */
export type Anchor =
  | { kind: "cell"; sheet: string; cell: string }
  // quote: the page text the remark is pinned on (text-quote selector), when the page has one.
  | { kind: "pdf"; page: number; rect: number[]; quote?: string }
  | { kind: "bcf"; topic: string };

export type CommentDraft = {
  ordinal: number;
  anchor: Anchor;
  originalText: string;
  reviewedDocument?: string | null;
  itemMark?: string | null;
  author?: string | null;
  /** Mapped columns of a review sheet (R37): the work package and due date as the cells say. */
  mappedWorkPackage?: string | null;
  mappedDueText?: string | null;
  mappedDueOn?: string | null;
  bcf?: {
    status: string | null;
    type: string | null;
    modelFile: string | null;
    elementIds: string[];
    snapshot: { bytes: Uint8Array; contentType: "image/png" | "image/jpeg" } | null;
  };
};

export type SkipReason =
  | "empty"
  | "unreadable"
  | "mergedCell"
  | "annotationWithoutText"
  | "unsupportedAnnotation"
  | "topicWithoutText";

export type SkippedEntry = { anchor: Anchor; reason: SkipReason };

/** Invariant 5: every entry of the source is either a comment or a skipped entry. */
export type Reconciliation = {
  sourceEntries: number;
  comments: CommentDraft[];
  skipped: SkippedEntry[];
};

/**
 * `sourceEntries` is counted by the parser from the source itself, apart from its classification
 * loop. A gap means the parser dropped or invented an entry: a programming error, never silent.
 */
export function reconcile(
  sourceEntries: number,
  comments: CommentDraft[],
  skipped: SkippedEntry[],
): Reconciliation {
  if (comments.length + skipped.length !== sourceEntries)
    throw new Error(
      `reconciliation gap: ${sourceEntries} source entries, ${comments.length} comments, ${skipped.length} skipped`,
    );
  return { sourceEntries, comments, skipped };
}
