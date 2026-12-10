// R99: the project's reviewers and the reviewer of each returned file, read with the caller's own
// session: our members read them, an external design office reads none (its reads come back
// empty, and its screens show no reviewer).
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../database.types";
import { all } from "../tags/tags.server";
import { type Reviewer, type ReviewerKind, reviewerKey } from "./reviewers";

type Client = SupabaseClient<Database>;

/** The project's reviewers, current and withdrawn, by label. */
export async function readReviewers(supabase: Client, projectId: string): Promise<Reviewer[]> {
  const read = await supabase
    .from("reviewer_state")
    .select("reviewer_id, label, kind, expected, withdrawn, expected_since")
    .eq("project_id", projectId);
  if (read.error) throw new Error(read.error.message);
  return (read.data ?? [])
    .map((r) => ({
      id: r.reviewer_id ?? "",
      label: r.label ?? "",
      kind: (r.kind ?? "other") as ReviewerKind,
      expected: r.expected ?? false,
      withdrawn: r.withdrawn ?? false,
      expectedSince: r.expected ? (r.expected_since ?? null) : null,
    }))
    .sort((a, b) => a.label.localeCompare(b.label, "en", { sensitivity: "base" }));
}

/** The returned files of a project with their reviewer key, and the keys per document and index. */
export type FileReviewers = {
  /** The reviewer key of each returned file (a document that is no return is absent). */
  ofFile: Map<string, string>;
  /** The keys of the files returned for any index of a document code. */
  ofCode: Map<string, Set<string>>;
  /** The reviewers (ids only) that returned a file for one index: key `${code}\n${index}`. */
  ofIndex: Map<string, Set<string>>;
};

export const indexKey = (code: string, index: string) => `${code}\n${index}`;

export async function readFileReviewers(
  supabase: Client,
  projectId: string,
): Promise<FileReviewers> {
  const [returns, named] = await Promise.all([
    all<{
      document_id: string;
      submission: { document_code: string; revision: string } | null;
    }>((from, to) =>
      supabase
        .from("review_return")
        .select("document_id, submission(document_code, revision)")
        .eq("project_id", projectId)
        .order("id")
        .range(from, to),
    ),
    all<{ document_id: string | null; reviewer_id: string | null }>((from, to) =>
      supabase
        .from("review_file_reviewer_state")
        .select("document_id, reviewer_id")
        .eq("project_id", projectId)
        .order("document_id")
        .range(from, to),
    ),
  ]);
  const reviewerOf = new Map(named.map((n) => [n.document_id ?? "", n.reviewer_id]));
  const ofFile = new Map<string, string>();
  const ofCode = new Map<string, Set<string>>();
  const ofIndex = new Map<string, Set<string>>();
  for (const r of returns) {
    const reviewer = reviewerOf.get(r.document_id) ?? null;
    const key = reviewerKey(reviewer);
    ofFile.set(r.document_id, key);
    if (!r.submission) continue;
    const code = r.submission.document_code;
    if (!ofCode.has(code)) ofCode.set(code, new Set());
    ofCode.get(code)?.add(key);
    if (reviewer) {
      const k = indexKey(code, r.submission.revision);
      if (!ofIndex.has(k)) ofIndex.set(k, new Set());
      ofIndex.get(k)?.add(reviewer);
    }
  }
  return { ofFile, ofCode, ofIndex };
}

/** The reviewer keys of the files returned for any index of each entry, by entry id. */
export async function entryReviewerKeys(
  supabase: Client,
  projectId: string,
  rows: { entryId: string; code: string }[],
): Promise<Record<string, string[]>> {
  const files = await readFileReviewers(supabase, projectId);
  return Object.fromEntries(rows.map((r) => [r.entryId, [...(files.ofCode.get(r.code) ?? [])]]));
}
