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
  | "topicWithoutText";

export type SkippedEntry = { anchor: Anchor; reason: SkipReason };

/** Invariant 5: every entry of the source is either a comment or a skipped entry. */
export type Reconciliation = {
  sourceEntries: number;
  comments: CommentDraft[];
  skipped: SkippedEntry[];
};

export function reconcile(comments: CommentDraft[], skipped: SkippedEntry[]): Reconciliation {
  return { sourceEntries: comments.length + skipped.length, comments, skipped };
}
