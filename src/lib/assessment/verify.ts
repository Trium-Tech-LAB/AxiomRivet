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
  | "noCandidate";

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

/**
 * Turns a model output into what is stored. Any failed citation, any banned verdict word in the
 * text the tool would write, or a determined answer without citation forces both axes to
 * undetermined, drops the citations and records the reasons: such a proposal is never displayed
 * as valid.
 */
export function decide(output: LlmAssessment, failures: CitationFailure[]): AssessmentDecision {
  const reasons: UndeterminedReason[] = [];
  if (failures.length > 0) reasons.push("invalidCitation");
  if (findBannedWords(`${output.proposed_reply}\n${output.missing_information}`).length > 0)
    reasons.push("verdictWord");
  const determined =
    output.technical_merit !== "undetermined" || output.contract_status !== "undetermined";
  if (determined && output.citations.length === 0) reasons.push("noCitation");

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
