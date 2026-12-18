import { findBannedWords } from "@/i18n/banned-words";
import type { LlmAssessment } from "../llm";

/** A cited passage with fewer letters and digits than this proves nothing about the fragment. */
export const MIN_PASSAGE_CHARS = 20;

/** Letters and digits only, lowercased: the measure of a passage's length (evals/README.md). */
export const norm = (text: string) =>
  text
    .normalize("NFKC")
    .toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");

/** Why a proposal was forced to undetermined. Stored as is; labels live in the catalogs. */
export type UndeterminedReason =
  | "invalidCitation"
  | "noCitation"
  | "verdictWord"
  | "modelError"
  | "noCandidate"
  | "unverifiedReference"
  | "rejectedByDatabase"
  | "unstable";

const LETTER = /\p{L}/u;
const SPACE = /\s/;

/**
 * The passage as it stands in the fragment, when the model's copy differs only by whitespace or by
 * a word split at a line end ("gal-\nvanise", "anti-\nvibratile"). A break is crossed inside a
 * word only between two letters, so digits, ranges and signs are never glued. What is returned is
 * always a substring of the fragment, so invariant 2 holds; null when there is no such span.
 * Linear scan per start position: no regular expression, no backtracking, never throws.
 */
export function locatePassage(fragment: string, passage: string): string | null {
  const normalized = passage.normalize("NFC");
  if (fragment.includes(normalized)) return normalized;
  const wanted = [...normalized.trim()];
  const text = [...fragment];
  if (wanted.length === 0) return null;
  // Length of a line-end break at `at`: optional hyphen, blanks, a newline, then whitespace.
  const lineBreak = (at: number, hyphen: boolean) => {
    let k = at;
    if (hyphen && text[k] === "-") k++;
    while (text[k] === " " || text[k] === "\t") k++;
    if (text[k] !== "\n") return 0;
    k++;
    while (k < text.length && SPACE.test(text[k] ?? "")) k++;
    return k - at;
  };
  for (let start = 0; start < text.length; start++) {
    if (text[start] !== wanted[0]) continue;
    let i = 0;
    let j = start;
    while (i < wanted.length && j < text.length) {
      const want = wanted[i] ?? "";
      if (SPACE.test(want)) {
        if (!SPACE.test(text[j] ?? "")) break;
        while (i < wanted.length && SPACE.test(wanted[i] ?? "")) i++;
        while (j < text.length && SPACE.test(text[j] ?? "")) j++;
        continue;
      }
      if (text[j] === want) {
        i++;
        j++;
        continue;
      }
      const previous = wanted[i - 1] ?? "";
      const beforePrevious = wanted[i - 2] ?? "";
      const inWord =
        LETTER.test(want) &&
        (LETTER.test(previous) || (previous === "-" && LETTER.test(beforePrevious)));
      const skip = inWord ? lineBreak(j, LETTER.test(previous)) : 0;
      if (skip === 0 || text[j + skip] !== want) break;
      j += skip;
    }
    if (i === wanted.length) return text.slice(start, j).join("");
  }
  return null;
}

export type CitationFailure = {
  fragmentId: string;
  problem: "unknownFragment" | "passageTooShort" | "passageNotVerbatim";
};

/**
 * Invariant 2, server side: the fragment must be one of the project's fragments (the map holds
 * only those) and the passage an exact substring of its text, after NFC normalization only.
 */
export function verifyCitations(
  citations: LlmAssessment["citations"],
  projectFragments: Map<string, string>,
): CitationFailure[] {
  const failures: CitationFailure[] = [];
  for (const { fragment_id: fragmentId, passage } of citations) {
    const text = projectFragments.get(fragmentId);
    const normalized = passage.normalize("NFC");
    if (text === undefined) failures.push({ fragmentId, problem: "unknownFragment" });
    else if (norm(normalized).length < MIN_PASSAGE_CHARS)
      failures.push({ fragmentId, problem: "passageTooShort" });
    else if (!text.includes(normalized))
      failures.push({ fragmentId, problem: "passageNotVerbatim" });
  }
  return failures;
}

export type AssessmentDecision = {
  technicalMerit: LlmAssessment["technical_merit"];
  contractStatus: LlmAssessment["contract_status"];
  citations: { fragment_id: string; passage: string }[];
  proposedReply: string;
  missingInformation: string | null;
  undeterminedReason: string | null;
};

/** What the decision needs besides the output: the comment and the articles of cited fragments. */
export type DecisionContext = {
  comment: string;
  articles: Map<string, string | null>;
  /** The model's own wording of citations replaced by the fragment's span (locatePassage). */
  copies?: { fragment_id: string; copy: string }[];
};

/**
 * Spans between « », “ ”, straight double quotes, ‘ ’, „ “ or ‹ ›, trimmed, empty ones dropped.
 * ‘ written after a letter or a digit, or ’ written before one, is an apostrophe ("l‘installation",
 * "l’entreprise"), never a quotation mark: inside ‘ ’ an apostrophe is part of the quotation.
 */
export const QUOTED =
  /«([^»]*)»|“([^”]*)”|"([^"]*)"|(?<![\p{L}\p{N}])‘((?:[^’]|’(?=[\p{L}\p{N}]))*)’(?![\p{L}\p{N}])|„([^“”]*)[“”]|‹([^›]*)›/gu;
const spanOf = (m: RegExpMatchArray) => (m.slice(1).find((g) => g !== undefined) ?? "").trim();
export const quotedSpans = (text: string) => [...text.matchAll(QUOTED)].map(spanOf).filter(Boolean);

/** A letter, a digit, a hyphen, an apostrophe or a soft hyphen: what binds to a word. */
const BINDS = /[\p{L}\p{N}\p{M}\p{Pd}'’\u00ad]/u;

/** The passage holds the span on whole words: nothing that binds to a word on either side. */
function holdsOnWholeWords(passage: string, span: string): boolean {
  for (let at = passage.indexOf(span); at !== -1; at = passage.indexOf(span, at + 1)) {
    const before = passage[at - 1] ?? "";
    const after = passage[at + span.length] ?? "";
    if (!BINDS.test(before) && !BINDS.test(after)) return true;
  }
  return false;
}

/**
 * The text without its quotations of the given passages (invariant 1): only a span the text puts
 * between quotation marks, that has at least MIN_PASSAGE_CHARS letters and digits, as a citation
 * must, and that one of the passages holds as is on whole words, is quoted source and taken out;
 * every other word, a passage's words written without quotation marks or a word lifted out of a
 * passage between quotation marks included, stays. Each removed quotation leaves a space, so that
 * it never joins the words on either side.
 * Known limit, allowed by invariant 1 for quoted source text: a quotation that long, on whole
 * words of a passage, is exempt even when it holds a verdict word or leaves out a negation that
 * precedes it in the passage.
 */
export function withoutQuotedPassages(text: string, passages: string[]): string {
  const sources = passages.map((p) => p.normalize("NFC")).filter((p) => p.trim());
  const own = text.normalize("NFC");
  let kept = "";
  let from = 0;
  for (const m of own.matchAll(QUOTED)) {
    const span = spanOf(m);
    if (norm(span).length < MIN_PASSAGE_CHARS) continue;
    if (!sources.some((p) => holdsOnWholeWords(p, span))) continue;
    kept += `${own.slice(from, m.index)} `;
    from = m.index + m[0].length;
  }
  return kept + own.slice(from);
}

/** Explicit article references only ("art. 3.2", "article 4"), never a bare decimal number. */
export const ARTICLE_REFERENCE = /(?<![\p{L}\p{N}])(?:articles?|art\.?)\s*(\d+(?:\.\d+)*)/giu;

/** "3.2" and "3.2.1" are related when one is a prefix of the other, at a dot boundary. */
const related = (a: string, b: string) => a === b || a.startsWith(`${b}.`) || b.startsWith(`${a}.`);

export const mentions = (text: string, reference: string) =>
  new RegExp(`(?<![\\d.])${reference.replaceAll(".", "\\.")}(?!\\d|\\.\\d)`).test(text);

/**
 * The reply may only name articles of the cited fragments (or their ancestors and descendants)
 * or articles the comment itself mentions, and may only quote text found in a cited passage or
 * in the comment.
 */
function replyIsConsistent(
  reply: string,
  citations: LlmAssessment["citations"],
  { comment, articles, copies = [] }: DecisionContext,
): boolean {
  const passages = [...citations.map((c) => c.passage), ...copies.map((c) => c.copy)].map((p) =>
    p.normalize("NFC"),
  );
  const source = comment.normalize("NFC");
  const spans = quotedSpans(reply.normalize("NFC"));
  if (!spans.every((span) => source.includes(span) || passages.some((p) => p.includes(span))))
    return false;
  const cited = citations.flatMap((c) => articles.get(c.fragment_id) ?? []);
  const unquoted = reply.normalize("NFC").replace(QUOTED, " ");
  return [...unquoted.matchAll(ARTICLE_REFERENCE)].every(
    ([, reference = ""]) => cited.some((a) => related(a, reference)) || mentions(source, reference),
  );
}

/**
 * Turns a model output into what is stored. Any failed citation, any banned verdict word in the
 * text the tool would write (only a quotation, between quotation marks, of a verified cited
 * passage is quoted source and exempt), a
 * reference or a quotation in the reply that no cited fragment or comment supports, or a
 * determined answer without citation forces both axes to undetermined, drops the citations and
 * records the reasons: such a proposal is never displayed as valid.
 */
export function decide(
  output: LlmAssessment,
  failures: CitationFailure[],
  context: DecisionContext,
): AssessmentDecision {
  const reasons: UndeterminedReason[] = [];
  if (failures.length > 0) reasons.push("invalidCitation");
  const failed = new Set(failures.map((f) => f.fragmentId));
  const exempt = [
    ...output.citations.map((c) => ({ fragment_id: c.fragment_id, text: c.passage })),
    ...(context.copies ?? []).map((c) => ({ fragment_id: c.fragment_id, text: c.copy })),
  ]
    .filter((c) => !failed.has(c.fragment_id))
    .map((c) => c.text);
  const authored = withoutQuotedPassages(
    `${output.proposed_reply}\n${output.missing_information}`,
    exempt,
  );
  if (findBannedWords(authored).length > 0) reasons.push("verdictWord");
  const determined =
    output.technical_merit !== "undetermined" || output.contract_status !== "undetermined";
  if (determined && output.citations.length === 0) reasons.push("noCitation");
  // Without any citation the missing citation is the reason; it already says it all.
  if (
    !reasons.includes("noCitation") &&
    !replyIsConsistent(output.proposed_reply, output.citations, context)
  )
    reasons.push("unverifiedReference");

  const base = {
    proposedReply: output.proposed_reply.normalize("NFC"),
    missingInformation: output.missing_information.trim() || null,
  };
  if (reasons.length === 0) {
    return {
      ...base,
      technicalMerit: output.technical_merit,
      contractStatus: output.contract_status,
      citations: output.citations.map((c) => ({ ...c, passage: c.passage.normalize("NFC") })),
      undeterminedReason: null,
    };
  }
  return {
    // A text carrying a verdict word is not kept at all, so that no screen or export shows it.
    ...(reasons.includes("verdictWord") ? { proposedReply: "", missingInformation: null } : base),
    technicalMerit: "undetermined",
    contractStatus: "undetermined",
    citations: [],
    undeterminedReason: reasons.join(","),
  };
}
