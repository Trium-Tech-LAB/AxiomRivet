// Pure scoring of the four measures: no database, no file, no clock.
import { EvalInputError, MIN_PASSAGE, norm } from "./norm.ts";
import { judgementKey, type Reference, type ReferenceRow, type SourceRow } from "./reference.ts";

export type ObservedAnchor =
  | { kind: "cell"; sheet: string; cell: string }
  | { kind: "pdf"; page: number }
  | { kind: "bcf"; topic: string };

export interface ObservedDocument {
  id: string;
  type: string;
  fileName: string;
  skipped: { anchor: ObservedAnchor }[];
}
export interface ObservedFragment {
  id: string;
  documentId: string;
  sectionPath: string[];
  article: string | null;
  text: string;
}
export interface ObservedComment {
  id: string;
  documentId: string;
  anchor: ObservedAnchor;
  originalText: string;
}
export interface ObservedAssessment {
  commentId: string;
  technicalMerit: string;
  contractStatus: string;
  citations: { fragmentId: string; passage: string }[];
  /** Why the assessment was forced to undetermined, comma-separated; null when it was not. */
  undeterminedReason?: string | null;
}
export interface Observed {
  documents: ObservedDocument[];
  /** Fragments of the project, as read back under RLS. */
  fragments: ObservedFragment[];
  comments: ObservedComment[];
  /** The current (latest) assessment of each assessed comment. */
  assessments: ObservedAssessment[];
  /** Labels of the sources the import refused as a whole. */
  refusedSources: string[];
}

export type WrongCategory =
  | "not_extracted"
  | "no_assessment"
  | "abstained"
  | "model_error"
  | "other_section"
  | "cited_when_none_expected";

export const baseName = (path: string): string => path.split("/").pop() ?? path;

const documentOf = (source: SourceRow, observed: Observed) =>
  observed.documents.find((d) => d.type === source.role && d.fileName === baseName(source.path));

/** Rows that a practitioner cannot tell apart: same source, locator and trimmed text. */
const rowKey = (r: ReferenceRow) => `${r.source}|${r.locator}|${r.commentText.trim()}`;
/** Comments that a practitioner cannot tell apart: same page and same trimmed text. */
const twinKey = (c: ObservedComment) =>
  `${c.anchor.kind === "pdf" ? c.anchor.page : ""}|${c.originalText.trim()}`;

/** Maps each reference row to its extracted comment id, or null for a miss. */
export function matchComments(
  reference: Reference,
  observed: Observed,
): Map<string, string | null> {
  const matches = new Map<string, string | null>();
  const taken = new Map<string, ReferenceRow>();
  for (const row of reference.comments) {
    const source = reference.sources.find((s) => s.source === row.source) as SourceRow;
    const document = documentOf(source, observed);
    if (!document) {
      if (observed.refusedSources.includes(source.source)) {
        matches.set(row.id, null);
        continue;
      }
      throw new EvalInputError(`row ${row.id}: source "${source.source}" has no imported document`);
    }
    const wanted = norm(row.commentText);
    const rawWanted = row.commentText.trim();
    const found = observed.comments.filter((c) => {
      if (c.documentId !== document.id) return false;
      if (source.role === "review_sheet")
        return (
          c.anchor.kind === "cell" &&
          c.anchor.sheet === source.sheet &&
          c.anchor.cell === row.locator
        );
      // A text without letters or digits ("?") has no norm prefix: compare the raw texts.
      const sameText =
        wanted === ""
          ? rawWanted !== "" && c.originalText.trim() === rawWanted
          : norm(c.originalText).startsWith(wanted);
      if (!sameText) return false;
      if (source.role === "annotated_pdf")
        return c.anchor.kind === "pdf" && c.anchor.page === Number(row.locator);
      return c.anchor.kind === "bcf";
    });
    let comment = found[0];
    if (found.length > 1) {
      if (new Set(found.map(twinKey)).size > 1)
        throw new EvalInputError(
          `row ${row.id}: ambiguous match, ${found.length} extracted comments`,
        );
      // Indistinguishable comments pair one to one with identical rows, in order.
      comment = found.find((c) => !taken.has(c.id));
    } else if (comment) {
      const other = taken.get(comment.id);
      // An identical row after the first one has no comment of its own left: a miss.
      if (other && rowKey(other) === rowKey(row)) comment = undefined;
      else if (other)
        throw new EvalInputError(`rows ${other.id} and ${row.id} match the same extracted comment`);
    }
    if (comment) taken.set(comment.id, row);
    matches.set(row.id, comment?.id ?? null);
  }
  return matches;
}

const isAnnotated = (r: ReferenceRow) => r.noReference || r.refs.length > 0;

/** Section of a fragment: its document and path, or the fragment itself when the path is empty. */
const sectionKey = (f: ObservedFragment) =>
  f.sectionPath.length > 0
    ? `${f.documentId}\u0000${f.sectionPath.join("\u0001")}`
    : `fragment\u0000${f.id}`;

export interface ResolvedRow {
  sections: Set<string>;
  /** Reference article that none of the resolved fragments carries. */
  discrepancies: number;
}

/** Resolves each passage to the specification fragments containing it; none is an input error. */
export function resolveReferences(
  reference: Reference,
  observed: Observed,
): Map<string, ResolvedRow> {
  const specs = new Set(
    observed.documents.filter((d) => d.type === "specification").map((d) => d.id),
  );
  const fragments = observed.fragments
    .filter((f) => specs.has(f.documentId))
    .map((f) => ({ f, text: norm(f.text) }));
  const out = new Map<string, ResolvedRow>();
  for (const row of reference.comments) {
    const sections = new Set<string>();
    let discrepancies = 0;
    row.refs.forEach((ref, i) => {
      const hits = fragments.filter((x) => x.text.includes(norm(ref.passage))).map((x) => x.f);
      if (hits.length === 0)
        throw new EvalInputError(
          `row ${row.id}: ref${i + 1}_passage matches no specification fragment`,
        );
      for (const f of hits) sections.add(sectionKey(f));
      const numbered = hits.filter((f) => f.article !== null);
      if (ref.article && numbered.length > 0 && !numbered.some((f) => f.article === ref.article))
        discrepancies++;
    });
    out.set(row.id, { sections, discrepancies });
  }
  return out;
}

export interface Rate {
  numerator: number;
  denominator: number;
}

export type Failure3a =
  | "fragment_not_in_project"
  | "not_a_specification"
  | "passage_not_in_fragment"
  | "passage_too_short";

/** Mechanical re-check of one displayed citation (measure 3a). */
export function checkCitation(
  citation: { fragmentId: string; passage: string },
  fragments: Map<string, ObservedFragment>,
  specifications: Set<string>,
): Failure3a | null {
  const fragment = fragments.get(citation.fragmentId);
  if (!fragment) return "fragment_not_in_project";
  if (!specifications.has(fragment.documentId)) return "not_a_specification";
  if (!fragment.text.includes(citation.passage)) return "passage_not_in_fragment";
  if (norm(citation.passage).length < MIN_PASSAGE) return "passage_too_short";
  return null;
}

export interface CitationToJudge {
  id: string;
  section: string;
  passage: string;
}

export interface Score {
  matches: Map<string, string | null>;
  m1: {
    matched: number;
    total: number;
    reportedMisses: string[];
    unreportedMisses: string[];
    refusedMisses: string[];
    extras: string[];
  };
  m2: {
    right: number;
    total: number;
    wrong: { id: string; category: WrongCategory }[];
    /** The same measure over rows with references, and over no_reference rows. */
    withReference: { right: number; total: number };
    noReference: { right: number; total: number };
    /** Citations of rows with references whose section is acceptable, over all of them. */
    citationPrecision: Rate;
    emptySectionPath: Rate;
    splitDiscrepancies: string[];
  };
  m3: {
    displayed: number;
    failures3a: { label: string; reason: Failure3a }[];
    toJudge: CitationToJudge[];
    judgedOnTopic: number;
    judgedWrong: number;
    pending: CitationToJudge[];
  };
  axes: {
    technicalMerit: Rate;
    contractStatus: Rate;
    outOfScope: { truePositive: number; predicted: number; actual: number };
  };
}

const missKey = (s: SourceRow, locator: string) =>
  s.role === "review_sheet"
    ? `${s.sheet}!${locator}`
    : s.role === "annotated_pdf"
      ? `page ${locator}`
      : "any";
const skipKey = (a: ObservedAnchor) =>
  a.kind === "cell" ? `${a.sheet}!${a.cell}` : a.kind === "pdf" ? `page ${a.page}` : "any";

const anchorLabel = (a: ObservedAnchor) =>
  a.kind === "cell"
    ? `${a.sheet}!${a.cell}`
    : a.kind === "pdf"
      ? `page ${a.page}`
      : `topic ${a.topic}`;

/** `judgements` maps judgementKey(id, passage) to a judgement value; a missing key is pending. */
export function score(
  reference: Reference,
  observed: Observed,
  judgements: Map<string, string>,
): Score {
  const matches = matchComments(reference, observed);
  const resolved = resolveReferences(reference, observed);
  const rowOfComment = new Map<string, ReferenceRow>();
  for (const row of reference.comments) {
    const id = matches.get(row.id);
    if (id) rowOfComment.set(id, row);
  }
  const sourceOf = (row: ReferenceRow) =>
    reference.sources.find((s) => s.source === row.source) as SourceRow;

  // Measure 1: a miss is reported when it pairs one-to-one with a skipped entry of the same
  // document (same cell, same page; any entry for a BCF archive).
  const misses = reference.comments.filter((r) => matches.get(r.id) === null);
  const refusedMisses: string[] = [];
  const reportedMisses: string[] = [];
  const unreportedMisses: string[] = [];
  const budget = new Map<string, number>();
  for (const row of misses) {
    const source = sourceOf(row);
    if (observed.refusedSources.includes(source.source)) {
      refusedMisses.push(row.id);
      continue;
    }
    const document = documentOf(source, observed) as ObservedDocument;
    const wantedKey = missKey(source, row.locator);
    const key = `${document.id}|${wantedKey}`;
    if (!budget.has(key))
      budget.set(key, document.skipped.filter((s) => skipKey(s.anchor) === wantedKey).length);
    const left = budget.get(key) as number;
    if (left > 0) {
      budget.set(key, left - 1);
      reportedMisses.push(row.id);
    } else unreportedMisses.push(row.id);
  }
  const matchedIds = new Set(rowOfComment.keys());
  const commentDocs = new Set(
    reference.sources
      .filter((s) => s.role !== "specification")
      .map((s) => documentOf(s, observed)?.id)
      .filter((id): id is string => id !== undefined),
  );
  const extras = observed.comments
    .filter((c) => commentDocs.has(c.documentId) && !matchedIds.has(c.id))
    .map((c) => anchorLabel(c.anchor));

  // Measure 2.
  const assessments = new Map(observed.assessments.map((a) => [a.commentId, a]));
  const fragments = new Map(observed.fragments.map((f) => [f.id, f]));
  const wrong: { id: string; category: WrongCategory }[] = [];
  let annotated = 0;
  const withReference = { right: 0, total: 0 };
  const noReference = { right: 0, total: 0 };
  const citationPrecision = { numerator: 0, denominator: 0 };
  for (const row of reference.comments.filter(isAnnotated)) {
    annotated++;
    const population = row.noReference ? noReference : withReference;
    population.total++;
    const category = ((): WrongCategory | null => {
      const commentId = matches.get(row.id);
      if (!commentId) return "not_extracted";
      const assessment = assessments.get(commentId);
      if (!assessment) return "no_assessment";
      const cited = assessment.citations;
      if (row.noReference) {
        if (cited.length > 0) return "cited_when_none_expected";
        // A failed model call is not an abstention: it says nothing about the reference.
        return (assessment.undeterminedReason ?? "").split(",").includes("modelError")
          ? "model_error"
          : null;
      }
      const ok = (resolved.get(row.id) as ResolvedRow).sections;
      const inOk = cited.filter((c) => {
        const f = fragments.get(c.fragmentId);
        return f !== undefined && ok.has(sectionKey(f));
      });
      citationPrecision.numerator += inOk.length;
      citationPrecision.denominator += cited.length;
      if (cited.length === 0) return "abstained";
      return inOk.length > 0 ? null : "other_section";
    })();
    if (category) wrong.push({ id: row.id, category });
    else population.right++;
  }
  const specs = new Set(
    observed.documents.filter((d) => d.type === "specification").map((d) => d.id),
  );
  const specFragments = observed.fragments.filter((f) => specs.has(f.documentId));

  // Measure 3.
  const failures3a: { label: string; reason: Failure3a }[] = [];
  const toJudge: CitationToJudge[] = [];
  let displayed = 0;
  let judgedOnTopic = 0;
  let judgedWrong = 0;
  const pending: CitationToJudge[] = [];
  for (const assessment of observed.assessments) {
    const comment = observed.comments.find((c) => c.id === assessment.commentId);
    const row = rowOfComment.get(assessment.commentId);
    for (const citation of assessment.citations) {
      displayed++;
      const reason = checkCitation(citation, fragments, specs);
      if (reason) {
        failures3a.push({
          label: row?.id ?? (comment ? anchorLabel(comment.anchor) : assessment.commentId),
          reason,
        });
        continue;
      }
      if (!row || !isAnnotated(row)) continue;
      const fragment = fragments.get(citation.fragmentId) as ObservedFragment;
      const outside =
        row.noReference ||
        !(resolved.get(row.id) as ResolvedRow).sections.has(sectionKey(fragment));
      if (!outside) continue;
      const item = {
        id: row.id,
        section: fragment.sectionPath.join(" > "),
        passage: citation.passage,
      };
      toJudge.push(item);
      const judgement = judgements.get(judgementKey(row.id, citation.passage));
      if (judgement === "on_topic") judgedOnTopic++;
      else if (judgement === "wrong") judgedWrong++;
      else pending.push(item);
    }
  }

  // Axes, diagnostics only.
  const axes = {
    technicalMerit: { numerator: 0, denominator: 0 },
    contractStatus: { numerator: 0, denominator: 0 },
    outOfScope: { truePositive: 0, predicted: 0, actual: 0 },
  };
  for (const row of reference.comments) {
    const assessment = matches.get(row.id)
      ? assessments.get(matches.get(row.id) as string)
      : undefined;
    if (!assessment) continue;
    if (row.technicalMerit) {
      axes.technicalMerit.denominator++;
      if (row.technicalMerit === assessment.technicalMerit) axes.technicalMerit.numerator++;
    }
    if (row.contractStatus) {
      axes.contractStatus.denominator++;
      if (row.contractStatus === assessment.contractStatus) axes.contractStatus.numerator++;
      const actual = row.contractStatus === "potentially_out_of_scope";
      const predicted = assessment.contractStatus === "potentially_out_of_scope";
      if (actual) axes.outOfScope.actual++;
      if (predicted) axes.outOfScope.predicted++;
      if (actual && predicted) axes.outOfScope.truePositive++;
    }
  }

  return {
    matches,
    m1: {
      matched: reference.comments.length - misses.length,
      total: reference.comments.length,
      reportedMisses,
      unreportedMisses,
      refusedMisses,
      extras,
    },
    m2: {
      right: annotated - wrong.length,
      total: annotated,
      wrong,
      withReference,
      noReference,
      citationPrecision,
      emptySectionPath: {
        numerator: specFragments.filter((f) => f.sectionPath.length === 0).length,
        denominator: specFragments.length,
      },
      splitDiscrepancies: reference.comments
        .filter((r) => (resolved.get(r.id)?.discrepancies ?? 0) > 0)
        .map((r) => r.id),
    },
    m3: { displayed, failures3a, toJudge, judgedOnTopic, judgedWrong, pending },
    axes,
  };
}

/** Minutes per comment of each arm, and their ratio (with tool over without). */
export function scoreTiming(timing: Reference["timing"]) {
  const arm = (name: string) => {
    const rows = timing.filter((t) => t.arm === name);
    const comments = rows.reduce((n, t) => n + t.commentCount, 0);
    const minutes = rows.reduce((n, t) => n + t.minutes, 0);
    return comments > 0 ? { comments, minutes, perComment: minutes / comments } : null;
  };
  const without = arm("without_tool");
  const withTool = arm("with_tool");
  return {
    without,
    withTool,
    ratio: without && withTool ? withTool.perComment / without.perComment : null,
  };
}
