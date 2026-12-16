// The only LLM call site of the project (CLAUDE.md, deviation 3): one bounded call per comment
// (assessment), per fragment (requirement proposal, step 20) or per datasheet (R22),
// no tool, structured output validated by Zod. Model, effort and key come from the environment,
// unless a deployment administrator saved a provider (src/lib/model-settings, R1a).

import { existsSync } from "node:fs";
import Anthropic, { type ClientOptions } from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";

import { CONTRACT_STATUS, TECHNICAL_MERIT } from "./assessment/values";
import { simulatedAnswer } from "./assistant/simulated";
import { simulatedNoteInventory } from "./calc-note/simulated";
import { PIECE_KINDS } from "./contract/kinds";
import { simulatedComparison } from "./datasheet/simulated";
import type { DatasheetInput } from "./datasheet/values";
import { simulatedInterfaces } from "./interfaces/simulated";
import { simulatedSorts } from "./register/sort-simulated";
import { simulatedRequirement } from "./requirements/simulated";
import { COMPARATORS, PROPOSED_QUANTITY_KINDS } from "./requirements/values";
import { simulatedQuestions } from "./search/questions-simulated";
import { simulatedSiteDecisions } from "./site-decisions/simulated";
import { simulatedOfferItems } from "./tender/items-simulated";
import { TENDER_ITEM_KINDS } from "./tender/kinds";

export { CONTRACT_STATUS, TECHNICAL_MERIT };

/** Bounds on what one call may return. */
export const OUTPUT_LIMITS = { citations: 6, replyChars: 4000, missingChars: 2000, noteItems: 30 };

export const llmAssessmentSchema = z.object({
  technical_merit: z.enum(TECHNICAL_MERIT),
  contract_status: z.enum(CONTRACT_STATUS),
  citations: z
    .array(z.object({ fragment_id: z.string(), passage: z.string() }))
    .max(OUTPUT_LIMITS.citations),
  proposed_reply: z.string().max(OUTPUT_LIMITS.replyChars),
  missing_information: z.string().max(OUTPUT_LIMITS.missingChars),
});
export type LlmAssessment = z.infer<typeof llmAssessmentSchema>;

export type Prompt = { system: string; user: string };

export type CandidateFragment = {
  id: string;
  sectionPath: string[];
  article: string | null;
  page: number | null;
  text: string;
  /** Kind of the contract piece the fragment belongs to (cctp, ccap, dpgf...). */
  pieceKind: string | null;
  /** A DPGF row: its sheet and row number. */
  sheet?: string | null;
  rowNumber?: number | null;
};

/**
 * R8 bulk intake: the kind of one contract file the rules left open, with what else the model reads
 * in it. "unknown" when it cannot tell; "other" is never proposed, it needs a person's label.
 */
export const pieceClassificationSchema = z.object({
  kind: z.enum([...PIECE_KINDS.filter((k) => k !== "other"), "unknown"]),
  work_package: z.string().max(50),
  index: z.string().max(10),
  date: z.string().max(10),
});
export type PieceClassification = z.infer<typeof pieceClassificationSchema>;

/** Tokens one call consumed, as the provider reports them. */
export type TokenUsage = { inputTokens: number; outputTokens: number };

/** An answer, with the usage when the provider gave it (a model without a provider has none). */
export type ModelAnswer = LlmAssessment & { usage?: TokenUsage };

/** What the assessment needs from a model. The simulated one is selected explicitly. */
export interface AssessmentModel {
  readonly model: string;
  assess(prompt: Prompt, candidates: CandidateFragment[], comment: string): Promise<ModelAnswer>;
}

/** Step 20: one requirement proposed from one specification fragment. */
export const requirementProposalSchema = z.object({
  is_requirement: z.boolean(),
  text: z.string().max(1000),
  passage: z.string().max(2000),
  quantity: z
    .object({
      kind: z.enum(PROPOSED_QUANTITY_KINDS),
      comparator: z.enum(COMPARATORS),
      threshold: z.string().max(30),
      unit: z.string().max(20),
    })
    .nullable(),
});
export type RequirementProposal = z.infer<typeof requirementProposalSchema>;
export type RequirementAnswer = RequirementProposal & { usage?: TokenUsage };

/** What the requirement proposal needs from a model. */
export interface RequirementModel {
  readonly model: string;
  proposeRequirement(prompt: Prompt, fragment: CandidateFragment): Promise<RequirementAnswer>;
}

/** R19: the calculations one fragment of a calculation note states, each with its citation. */
export const noteInventorySchema = z.object({
  items: z
    .array(
      z.object({
        quantity: z.string().max(200),
        value: z.string().max(40),
        unit: z.string().max(20),
        passage: z.string().max(2000),
        inputs: z.array(z.string().max(100)).max(20),
      }),
    )
    .max(OUTPUT_LIMITS.noteItems),
});
export type NoteInventory = z.infer<typeof noteInventorySchema>;
export type NoteInventoryAnswer = NoteInventory & { usage?: TokenUsage };

/** A value the note's reader found in the fragment: a hint for the model, never an item. */
export type NoteCandidate = {
  passage: string;
  value: string;
  unit: string | null;
  label: string | null;
};

/** What the inventory of a note needs from a model. */
export interface InventoryModel {
  readonly model: string;
  proposeNoteItems(
    prompt: Prompt,
    fragment: CandidateFragment,
    candidates: NoteCandidate[],
  ): Promise<NoteInventoryAnswer>;
}

/** The usage of a call, or nothing when a count is missing or is not a non-negative integer. */
function tokenUsage(input: unknown, output: unknown): { usage: TokenUsage } | undefined {
  const valid = (n: unknown): n is number => Number.isInteger(n) && (n as number) >= 0;
  return valid(input) && valid(output)
    ? { usage: { inputTokens: input, outputTokens: output } }
    : undefined;
}

/** Thrown when the model declines or its output cannot be used; the comment stays unassessed. */
export class LlmError extends Error {}

/** The provider refused the request itself (400, 413): a fault of the request, not of an answer. */
export class LlmRejectedError extends LlmError {}

/** Per call. Thinking is adaptive on current models and counts against this cap. */
const MAX_TOKENS = 16000;
/** The connection test asks for almost nothing and reads nothing of the answer. */
const PING_MAX_TOKENS = 16;
const PING_PROMPT = "Reply with OK.";

/**
 * R22: the rows one bounded call proposes for one datasheet, each a characteristic it states (a
 * cited passage of one of its fragments, with the value and unit as written, empty when none), a
 * requirement offered by the server (its id and a passage of its validated text), or both. The
 * server checks every citation and computes every flag; the model writes no free text.
 */
export const datasheetComparisonSchema = z.object({
  rows: z
    .array(
      z.object({
        characteristic: z
          .object({
            fragment_id: z.string().max(100),
            passage: z.string().max(2000),
            value: z.string().max(30),
            unit: z.string().max(20),
          })
          .nullable(),
        requirement: z
          .object({ requirement_id: z.string().max(100), passage: z.string().max(2000) })
          .nullable(),
      }),
    )
    .max(120),
});
export type DatasheetProposal = z.infer<typeof datasheetComparisonSchema>;
export type DatasheetAnswer = DatasheetProposal & { usage?: TokenUsage };

/** What the datasheet comparison needs from a model (R22). */
export interface DatasheetModel {
  readonly model: string;
  compareDatasheet(prompt: Prompt, input: DatasheetInput): Promise<DatasheetAnswer>;
}

/**
 * R38: the interface items one bounded call proposes from one fragment of a contract piece. The
 * work packages are named by their index in the list the prompt gives, never by free text; the
 * passage must be an exact substring of the fragment (checked by the server and the database).
 * Strict: a key the schema does not name refuses the whole answer.
 */
export const interfaceProposalSchema = z
  .object({
    items: z
      .array(
        z
          .object({
            subject: z.string().max(500),
            location: z.string().max(500),
            self_index: z.number().int(),
            other_index: z.number().int(),
            provides_self: z.string().max(1000),
            provides_other: z.string().max(1000),
            passage: z.string().max(2000),
            assigns: z.enum(["self", "other", "none"]),
          })
          .strict(),
      )
      .max(3),
  })
  .strict();
export type InterfaceProposal = z.infer<typeof interfaceProposalSchema>;
export type InterfaceAnswer = InterfaceProposal & { usage?: TokenUsage };

/** A work package as the interface prompt lists it. */
export type InterfacePackage = { index: number; code: string; name: string; trade: string };

/** What the interface register needs from a model (R38). */
export interface InterfaceModel {
  readonly model: string;
  proposeInterfaces(
    prompt: Prompt,
    fragment: CandidateFragment,
    packages: InterfacePackage[],
    selfIndexes: number[],
  ): Promise<InterfaceAnswer>;
}

/**
 * R43: the answer to one question, from the passages the server sent. Each sentence is a short
 * lead in the model's words and the exact passages it rests on; the server composes the shown
 * text from both and checks every citation. `differing` points at two citations that state
 * different things (sentence and citation indexes): the server alone decides whether it is a
 * contradiction.
 */
/** One sentence of the assistant's answer: its own words and the passages it cites. */
export const assistantSentenceSchema = z.object({
  lead: z.string().max(600),
  citations: z.array(z.object({ fragment_id: z.string(), passage: z.string().max(2000) })).max(4),
});

export const assistantAnswerSchema = z.object({
  sentences: z.array(assistantSentenceSchema).max(8),
  differing: z
    .array(
      z.object({
        sentence_a: z.number().int(),
        citation_a: z.number().int(),
        sentence_b: z.number().int(),
        citation_b: z.number().int(),
      }),
    )
    .max(6),
});
export type AssistantProposal = z.infer<typeof assistantAnswerSchema>;
export type AssistantAnswer = AssistantProposal & { usage?: TokenUsage };

/** What the assistant needs from a model (R43). */
export interface AssistantModel {
  readonly model: string;
  /**
   * `onText`, when given, receives the answer's raw text as it grows (streaming): the caller
   * may show what it can check of it early, but only the resolved answer is validated and kept.
   */
  answerQuestion(
    prompt: Prompt,
    passages: CandidateFragment[],
    onText?: TextListener,
  ): Promise<AssistantAnswer>;
}

/** Receives the whole text received so far, each time it grows. */
export type TextListener = (text: string) => void;

/**
 * A listener that cannot change the call's outcome: whatever it throws (a reader that left, say)
 * is dropped, and it is not called again. The answer is still read, validated and returned.
 */
export function isolated(listener: TextListener): TextListener {
  let broken = false;
  return (text) => {
    if (broken) return;
    try {
      listener(text);
    } catch {
      broken = true;
    }
  };
}

/**
 * Audit of 1.2: the sort one bounded call proposes for a batch of remarks of one return, each
 * named by its index in the list the prompt gives, never by free text. `unsure` writes nothing.
 * Strict: a key the schema does not name refuses the whole answer.
 */
export const remarkSortSchema = z
  .object({
    sorts: z
      .array(
        z
          .object({
            index: z.number().int(),
            action: z.enum(["reply_only", "rework", "unsure"]),
          })
          .strict(),
      )
      .max(80),
  })
  .strict();
export type RemarkSortProposal = z.infer<typeof remarkSortSchema>;
export type RemarkSortAnswer = RemarkSortProposal & { usage?: TokenUsage };

/** A remark as the sort prompt lists it. */
export type SortRemark = { index: number; text: string };

/** What the sort of a return's remarks needs from a model (audit of 1.2). */
export interface SortModel {
  readonly model: string;
  proposeRemarkSorts(prompt: Prompt, remarks: SortRemark[]): Promise<RemarkSortAnswer>;
}

/** What the bulk intake needs from a model (R8). */
/**
 * R90: what one fragment of a tender piece writes that the works must know, each item with the
 * exact passage that writes it. The model names a kind and restates; it sets no status and no
 * work package, and a key the schema does not name refuses the whole answer.
 */
export const offerItemsSchema = z
  .object({
    items: z
      .array(
        z
          .object({
            kind: z.enum(TENDER_ITEM_KINDS),
            text: z.string().max(500),
            passage: z.string().max(2000),
            article: z.string().max(100),
            equipment_tag: z.string().max(100),
          })
          .strict(),
      )
      .max(5),
  })
  .strict();
export type OfferItemsProposal = z.infer<typeof offerItemsSchema>;
export type OfferItemsAnswer = OfferItemsProposal & { usage?: TokenUsage };

/** What the offer assumptions register needs from a model (R90). */
export interface OfferItemModel {
  readonly model: string;
  proposeOfferItems(prompt: Prompt, fragment: CandidateFragment): Promise<OfferItemsAnswer>;
}

/**
 * R141: the decisions and actions one fragment of a site meeting's minutes records, each with the
 * exact passage that records it. The model names a kind, restates in a short sentence and may
 * point at a work package by its index in the list the prompt gives; it sets no status and no due
 * date. Strict: a key the schema does not name refuses the whole answer.
 */
export const siteDecisionsSchema = z
  .object({
    items: z
      .array(
        z
          .object({
            kind: z.enum(["decision", "action"]),
            text: z.string().max(1000),
            passage: z.string().max(2000),
            work_package_index: z.number().int().nullable(),
          })
          .strict(),
      )
      .max(5),
  })
  .strict();
export type SiteDecisionsProposal = z.infer<typeof siteDecisionsSchema>;
export type SiteDecisionsAnswer = SiteDecisionsProposal & { usage?: TokenUsage };

/** What the site decision register needs from a model (R141). */
export interface SiteDecisionModel {
  readonly model: string;
  proposeSiteDecisions(
    prompt: Prompt,
    fragment: CandidateFragment,
    packages: InterfacePackage[],
  ): Promise<SiteDecisionsAnswer>;
}

/**
 * R116: the questions one bounded call writes for a batch of passages of one document, each
 * passage named by its index in the list the prompt gives, never by an identifier. The database
 * keeps at most 5 one-line questions of up to 200 characters per passage and drops the rest, so
 * the schema only bounds the size of the answer. A question is never cited and never shown as a
 * source. Strict: a key the schema does not name refuses the whole answer.
 */
export const reverseQuestionsSchema = z
  .object({
    items: z
      .array(
        z
          .object({
            index: z.number().int(),
            questions: z.array(z.string().max(400)).max(10),
          })
          .strict(),
      )
      .max(20),
  })
  .strict();
export type ReverseQuestionsProposal = z.infer<typeof reverseQuestionsSchema>;
export type ReverseQuestionsAnswer = ReverseQuestionsProposal & { usage?: TokenUsage };

/**
 * R117: the variants one bounded call writes for a question of the assistant or of the search
 * screen. The server keeps at most 4 one-line variants of up to 300 characters, distinct from the
 * question, and drops the rest, so the schema only bounds the size of the answer: one variant
 * too long never loses the others. A variant only helps a passage be
 * found: it is never cited, never shown as a source and never sent to the answer model.
 */
export const reformulationSchema = z
  .object({ variants: z.array(z.string().max(4000)).max(20) })
  .strict();
export type ReformulationProposal = z.infer<typeof reformulationSchema>;
export type ReformulationAnswer = ReformulationProposal & { usage?: TokenUsage };

/** What the reformulation of a question needs from a model (R117). */
export interface ReformulationModel {
  readonly model: string;
  reformulate(prompt: Prompt, question: string): Promise<ReformulationAnswer>;
}

/** A passage as the questions prompt lists it. */
export type QuestionPassage = { index: number; text: string };

/** What the questions per passage need from a model (R116). */
export interface QuestionModel {
  readonly model: string;
  writeQuestions(prompt: Prompt, passages: QuestionPassage[]): Promise<ReverseQuestionsAnswer>;
}

export interface ClassificationModel {
  readonly model: string;
  classifyPiece(prompt: Prompt): Promise<PieceClassification & { usage?: TokenUsage }>;
}

/** A model client of the adapter: every task, and the minimal call of the settings screen (R1a). */
export type ModelClient = AssessmentModel &
  RequirementModel &
  ClassificationModel &
  DatasheetModel &
  InterfaceModel &
  InventoryModel &
  AssistantModel &
  SortModel &
  OfferItemModel &
  SiteDecisionModel &
  QuestionModel &
  ReformulationModel & {
    /** One minimal call; resolves when the provider answered, never returns its content. */
    ping(): Promise<void>;
  };

/** What AnthropicModel needs from the SDK client: tests inject a stub with this shape. */
type MessageResult = Pick<Anthropic.Message, "stop_reason" | "content"> & {
  usage?: Pick<Anthropic.Usage, "input_tokens" | "output_tokens">;
};
export type MessagesClient = {
  messages: {
    create(params: Anthropic.MessageCreateParamsNonStreaming): Promise<MessageResult>;
    /** The SDK's streaming helper: text deltas, then the final message. */
    stream?(params: Anthropic.MessageCreateParamsNonStreaming): {
      on(event: "text", listener: (delta: string) => void): unknown;
      finalMessage(): Promise<MessageResult>;
    };
  };
};

export class AnthropicModel implements ModelClient {
  constructor(
    readonly model: string,
    private effort: "low" | "medium" | "high",
    private client: MessagesClient,
  ) {}

  async assess(prompt: Prompt): Promise<ModelAnswer> {
    return this.call(prompt, llmAssessmentSchema);
  }

  async ping(): Promise<void> {
    await this.client.messages.create({
      model: this.model,
      max_tokens: PING_MAX_TOKENS,
      messages: [{ role: "user", content: PING_PROMPT }],
    });
  }

  async proposeRequirement(prompt: Prompt): Promise<RequirementAnswer> {
    return this.call(prompt, requirementProposalSchema);
  }

  async classifyPiece(prompt: Prompt) {
    return this.call(prompt, pieceClassificationSchema);
  }

  async compareDatasheet(prompt: Prompt): Promise<DatasheetAnswer> {
    return this.call(prompt, datasheetComparisonSchema);
  }

  async proposeInterfaces(prompt: Prompt): Promise<InterfaceAnswer> {
    return this.call(prompt, interfaceProposalSchema);
  }

  async answerQuestion(
    prompt: Prompt,
    _passages?: CandidateFragment[],
    onText?: TextListener,
  ): Promise<AssistantAnswer> {
    return this.call(prompt, assistantAnswerSchema, onText);
  }

  async proposeNoteItems(prompt: Prompt): Promise<NoteInventoryAnswer> {
    return this.call(prompt, noteInventorySchema);
  }

  async proposeRemarkSorts(prompt: Prompt): Promise<RemarkSortAnswer> {
    return this.call(prompt, remarkSortSchema);
  }

  async proposeOfferItems(prompt: Prompt): Promise<OfferItemsAnswer> {
    return this.call(prompt, offerItemsSchema);
  }

  async proposeSiteDecisions(prompt: Prompt): Promise<SiteDecisionsAnswer> {
    return this.call(prompt, siteDecisionsSchema);
  }

  async writeQuestions(prompt: Prompt): Promise<ReverseQuestionsAnswer> {
    return this.call(prompt, reverseQuestionsSchema);
  }

  async reformulate(prompt: Prompt): Promise<ReformulationAnswer> {
    return this.call(prompt, reformulationSchema);
  }

  private async call<T extends z.ZodType>(
    prompt: Prompt,
    schema: T,
    onText?: TextListener,
  ): Promise<z.infer<T> & { usage?: TokenUsage }> {
    let response: MessageResult;
    const params: Anthropic.MessageCreateParamsNonStreaming = {
      model: this.model,
      max_tokens: MAX_TOKENS,
      system: prompt.system,
      messages: [{ role: "user", content: prompt.user }],
      output_config: { effort: this.effort, format: zodOutputFormat(schema) },
    };
    try {
      // The stream helper would run the format's own `parse` on the final text and throw before
      // the stop reason is read: it gets the bare JSON schema, and this method parses as always.
      const { parse: _parse, ...bare } = zodOutputFormat(schema);
      const stream =
        onText &&
        this.client.messages.stream?.({
          ...params,
          output_config: { effort: this.effort, format: bare },
        });
      if (stream && onText) {
        let text = "";
        const listen = isolated(onText);
        stream.on("text", (delta) => {
          text += delta;
          listen(text);
        });
        response = await stream.finalMessage();
      } else response = await this.client.messages.create(params);
    } catch (error) {
      // A request the API refuses (400, 413) concerns this comment only. Authentication,
      // permission, rate-limit, server and connection errors concern the whole run: they pass.
      if (
        error instanceof Anthropic.BadRequestError ||
        (error instanceof Anthropic.APIError && error.status === 413)
      )
        throw new LlmRejectedError(`request rejected (${error.status})`);
      throw error;
    }
    if (response.stop_reason === "refusal") throw new LlmError("model refusal");
    if (response.stop_reason === "max_tokens") throw new LlmError("output truncated");
    const text = response.content.find((block) => block.type === "text");
    if (text?.type !== "text") throw new LlmError("no text in the response");
    let json: unknown;
    try {
      json = JSON.parse(text.text);
    } catch {
      throw new LlmError("output is not JSON");
    }
    const parsed = schema.safeParse(json);
    if (!parsed.success) throw new LlmError("output does not match the schema");
    return {
      ...(parsed.data as object),
      ...tokenUsage(response.usage?.input_tokens, response.usage?.output_tokens),
    } as z.infer<T> & { usage?: TokenUsage };
  }
}

/**
 * Deterministic stand-in, selected only by LLM_PROVIDER=simulated: it cites the opening sentence of
 * the best candidate and never claims more. It exists so that the journey, the tests and the
 * evaluation run without a provider; its answers measure the pipeline, not a model.
 */
export class SimulatedModel implements ModelClient {
  readonly model: string = "simulated";

  async ping(): Promise<void> {}

  async proposeRequirement(
    _prompt: Prompt,
    fragment: CandidateFragment,
  ): Promise<RequirementAnswer> {
    return simulatedRequirement(fragment.text);
  }

  async compareDatasheet(_prompt: Prompt, input: DatasheetInput): Promise<DatasheetProposal> {
    return simulatedComparison(input);
  }

  /**
   * The first sentence of each of the first three passages (at least 20 letters), quoted with
   * no words of its own: it measures the pipeline and its guards, never a model.
   */
  async answerQuestion(
    _prompt: Prompt,
    passages: CandidateFragment[],
    onText?: TextListener,
  ): Promise<AssistantProposal> {
    const answer = simulatedAnswer(passages);
    if (onText) isolated(onText)(JSON.stringify(answer));
    return answer;
  }

  async proposeInterfaces(
    _prompt: Prompt,
    fragment: CandidateFragment,
    packages: InterfacePackage[],
    selfIndexes: number[],
  ): Promise<InterfaceProposal> {
    return simulatedInterfaces(fragment.text, packages, selfIndexes);
  }

  /** The reader's values of the fragment, as items: it measures the pipeline, not a model. */
  async proposeNoteItems(
    _prompt: Prompt,
    _fragment: CandidateFragment,
    candidates: NoteCandidate[],
  ): Promise<NoteInventory> {
    return simulatedNoteInventory(candidates);
  }

  /** A few words of the remark decide, or nothing: it measures the pipeline, not a model. */
  async proposeRemarkSorts(_prompt: Prompt, remarks: SortRemark[]): Promise<RemarkSortProposal> {
    return simulatedSorts(remarks);
  }

  /** The sentences that hold a cue word, quoted: it measures the pipeline, not a model. */
  async proposeOfferItems(
    _prompt: Prompt,
    fragment: CandidateFragment,
  ): Promise<OfferItemsProposal> {
    return simulatedOfferItems(fragment.text);
  }

  /** The sentences that hold a cue word, quoted: it measures the pipeline, not a model. */
  async proposeSiteDecisions(
    _prompt: Prompt,
    fragment: CandidateFragment,
    packages: InterfacePackage[],
  ): Promise<SiteDecisionsProposal> {
    return simulatedSiteDecisions(fragment.text, packages);
  }

  /** One question from each passage's opening words: it measures the pipeline, not a model. */
  async writeQuestions(
    _prompt: Prompt,
    passages: QuestionPassage[],
  ): Promise<ReverseQuestionsProposal> {
    return simulatedQuestions(passages);
  }

  /** No variant: the question alone is searched, as with the option off. */
  async reformulate(): Promise<ReformulationProposal> {
    return { variants: [] };
  }

  /** Never claims a kind: what the rules leave open stays open, and is listed as unclassified. */
  async classifyPiece(): Promise<PieceClassification> {
    return { kind: "unknown", work_package: "", index: "", date: "" };
  }

  async assess(_prompt: Prompt, candidates: CandidateFragment[]): Promise<LlmAssessment> {
    const best = candidates[0];
    if (!best) {
      return {
        technical_merit: "undetermined",
        contract_status: "undetermined",
        citations: [],
        proposed_reply: "",
        missing_information: "No passage of the contract documents matches this comment.",
      };
    }
    const lines = best.text.split("\n");
    const passage = (lines.length > 1 ? lines[1] : lines[0]) ?? best.text;
    const where = best.article ?? best.sectionPath.at(-1);
    return {
      technical_merit: "justified",
      contract_status: "in_scope",
      citations: [{ fragment_id: best.id, passage }],
      proposed_reply: where ? `Voir ${where} : "${passage}"` : `Voir "${passage}"`,
      missing_information: "",
    };
  }
}

/** Loads .env.local once if present, so the key can live there as documented. */
export function loadLocalEnv() {
  // Tests set their environment explicitly and never read the developer's keys.
  if (!process.env.VITEST && existsSync(".env.local")) process.loadEnvFile(".env.local");
}

/** No provider is configured: the run stops instead of silently answering with a stand-in. */
export class NoProviderError extends Error {}

/** Where the deployment stands against its monthly call cap when a call is refused. */
export type CallCapUsage = {
  /** The cap of the latest model settings. */
  cap: number;
  /** Calls of the whole deployment this month: every function, project and account. */
  used: number;
  /** First day of the next UTC month, YYYY-MM-DD: the counter starts again from zero. */
  resetsOn: string;
};

/** The monthly call cap of the model settings is reached: no call is made (R1a). */
export class CallCapError extends Error {
  constructor(
    message: string,
    readonly usage: CallCapUsage | null = null,
  ) {
    super(message);
  }
}

/** First day of the month after `now`, in UTC, as the database's model_call_month counts. */
export function nextCallMonth(now: Date = new Date()): string {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1))
    .toISOString()
    .slice(0, 10);
}

/** The cap and the count the database states in the detail of its AR010 refusal, if readable. */
export function callCapUsage(detail: unknown, now: Date = new Date()): CallCapUsage | null {
  if (typeof detail !== "string") return null;
  try {
    const parsed = JSON.parse(detail) as { cap?: unknown; used?: unknown };
    const cap = Number(parsed.cap);
    const used = Number(parsed.used);
    if (!Number.isSafeInteger(cap) || !Number.isSafeInteger(used)) return null;
    return { cap, used, resetsOn: nextCallMonth(now) };
  } catch {
    return null;
  }
}

/** Runs `before` ahead of every call (the call log and the cap of R1a), then the model. */
export class MeteredModel implements ModelClient {
  constructor(
    private inner: ModelClient,
    private before: () => Promise<void>,
  ) {}

  get model() {
    return this.inner.model;
  }

  async assess(...args: Parameters<ModelClient["assess"]>): Promise<ModelAnswer> {
    await this.before();
    return this.inner.assess(...args);
  }

  async proposeRequirement(
    ...args: Parameters<ModelClient["proposeRequirement"]>
  ): Promise<RequirementAnswer> {
    await this.before();
    return this.inner.proposeRequirement(...args);
  }

  async classifyPiece(...args: Parameters<ModelClient["classifyPiece"]>) {
    await this.before();
    return this.inner.classifyPiece(...args);
  }

  async compareDatasheet(
    ...args: Parameters<ModelClient["compareDatasheet"]>
  ): Promise<DatasheetAnswer> {
    await this.before();
    return this.inner.compareDatasheet(...args);
  }

  async proposeNoteItems(
    ...args: Parameters<ModelClient["proposeNoteItems"]>
  ): Promise<NoteInventoryAnswer> {
    await this.before();
    return this.inner.proposeNoteItems(...args);
  }

  async proposeInterfaces(
    ...args: Parameters<ModelClient["proposeInterfaces"]>
  ): Promise<InterfaceAnswer> {
    await this.before();
    return this.inner.proposeInterfaces(...args);
  }

  async answerQuestion(
    ...args: Parameters<ModelClient["answerQuestion"]>
  ): Promise<AssistantAnswer> {
    await this.before();
    return this.inner.answerQuestion(...args);
  }

  async proposeRemarkSorts(
    ...args: Parameters<ModelClient["proposeRemarkSorts"]>
  ): Promise<RemarkSortAnswer> {
    await this.before();
    return this.inner.proposeRemarkSorts(...args);
  }

  async proposeOfferItems(
    ...args: Parameters<ModelClient["proposeOfferItems"]>
  ): Promise<OfferItemsAnswer> {
    await this.before();
    return this.inner.proposeOfferItems(...args);
  }

  async proposeSiteDecisions(
    ...args: Parameters<ModelClient["proposeSiteDecisions"]>
  ): Promise<SiteDecisionsAnswer> {
    await this.before();
    return this.inner.proposeSiteDecisions(...args);
  }

  async writeQuestions(
    ...args: Parameters<ModelClient["writeQuestions"]>
  ): Promise<ReverseQuestionsAnswer> {
    await this.before();
    return this.inner.writeQuestions(...args);
  }

  async reformulate(...args: Parameters<ModelClient["reformulate"]>): Promise<ReformulationAnswer> {
    await this.before();
    return this.inner.reformulate(...args);
  }

  async ping(): Promise<void> {
    await this.before();
    return this.inner.ping();
  }
}

/**
 * LLM_PROVIDER=simulated gives the deterministic stand-in (demos, tests). Otherwise the key and
 * the model id are both required: the model never comes from code.
 */

/** Appended to the system prompt: this API has no schema-constrained output, only a JSON mode. */
export const schemaInstruction = (schema: z.ZodType) =>
  `\n\nAnswer with one JSON object that matches this JSON Schema, and nothing else (no code fence, no commentary):\n${JSON.stringify(z.toJSONSchema(schema))}`;
export const OPENAI_SCHEMA_INSTRUCTION = schemaInstruction(llmAssessmentSchema);

const RETRY_WAITS_MS = [1000, 3000];
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

type ChatCompletion = {
  choices?: { finish_reason?: string | null; message?: { content?: string | null } }[];
  usage?: { prompt_tokens?: unknown; completion_tokens?: unknown };
};

/**
 * Reads a chat completion streamed as server-sent events into the shape of one completion:
 * the text of every delta in order, the last finish reason, and the usage of the final chunk.
 * A stream that ends without a finish reason is refused, as an early end of the body.
 */
export async function readChatStream(
  body: ReadableStream<Uint8Array>,
  onText: TextListener,
): Promise<ChatCompletion> {
  const decoder = new TextDecoder();
  let pending = "";
  let text = "";
  let finish: string | null = null;
  let usage: ChatCompletion["usage"];
  const line = (raw: string) => {
    const data = raw.startsWith("data:") ? raw.slice(5).trim() : null;
    if (!data || data === "[DONE]") return;
    let chunk: {
      choices?: { delta?: { content?: string | null }; finish_reason?: string | null }[];
      usage?: ChatCompletion["usage"];
      error?: unknown;
    };
    try {
      chunk = JSON.parse(data);
    } catch {
      throw new LlmError("stream chunk is not JSON");
    }
    if (chunk.error) throw new LlmError("provider error in the stream");
    if (chunk.usage) usage = chunk.usage;
    const choice = chunk.choices?.[0];
    if (choice?.finish_reason) finish = choice.finish_reason;
    const delta = choice?.delta?.content;
    if (delta) {
      text += delta;
      onText(text);
    }
  };
  for await (const bytes of body) {
    pending += decoder.decode(bytes, { stream: true });
    const lines = pending.split(/\r?\n/);
    pending = lines.pop() ?? "";
    for (const l of lines) line(l);
  }
  pending += decoder.decode();
  if (pending) line(pending);
  // A body that closes before any finish reason was cut: the text may parse, but the
  // generation never ended, so the truncation and refusal checks could not run.
  if (!finish) throw new LlmError("stream ended before the completion finished");
  return { choices: [{ finish_reason: finish, message: { content: text } }], usage };
}

const isOpenRouter = (baseURL: string) => {
  // "openrouter.ai." (fully qualified) reaches the same host: it gets the policy too.
  const host = URL.parse(baseURL)?.hostname.replace(/\.$/, "");
  return host === "openrouter.ai" || (host?.endsWith(".openrouter.ai") ?? false);
};

/**
 * Sent with every request to OpenRouter (maintainer, 2026-12-04): route only to endpoints with zero
 * data retention that do not collect data. A request it cannot route so fails; it is never sent
 * again without the policy.
 */
export const OPENROUTER_PROVIDER_POLICY = { zdr: true, data_collection: "deny" } as const;

/** Reasoning effort of an OpenAI-compatible call; "none" turns reasoning off where the model allows it. */
export const REASONING_EFFORTS = ["none", "low", "medium", "high"] as const;
export type ReasoningEffort = (typeof REASONING_EFFORTS)[number];

/** The calls of a model client; each may run at its own effort (evals/MODELS.md). */
export const LLM_TASKS = [
  "assessment",
  "requirement",
  "classification",
  "datasheet",
  "inventory",
  "interface",
  "assistant",
  "sort",
  "offer_item",
  "reverse_question",
  "reformulation",
  "site_decision",
] as const;
export type LlmTask = (typeof LLM_TASKS)[number];
export type TaskEfforts = Partial<Record<LlmTask, ReasoningEffort>>;

/**
 * LLM_EFFORT for every task, LLM_EFFORT_ASSESSMENT (_REQUIREMENT, _CLASSIFICATION, _DATASHEET,
 * _INVENTORY, _INTERFACE, _ASSISTANT, _SORT, _OFFER_ITEM, _REVERSE_QUESTION, _REFORMULATION,
 * _SITE_DECISION) for one.
 * Unset: no effort is sent and the provider's default applies. A value outside the list stops
 * the run instead of being dropped silently.
 */
export function effortsFromEnv(env: NodeJS.ProcessEnv): TaskEfforts {
  const read = (name: string) => {
    const value = env[name];
    if (!value) return undefined;
    const effort = REASONING_EFFORTS.find((e) => e === value);
    if (!effort) throw new Error(`${name} must be one of ${REASONING_EFFORTS.join(", ")}`);
    return effort;
  };
  const all = read("LLM_EFFORT");
  return Object.fromEntries(
    LLM_TASKS.flatMap((task) => {
      const effort = read(`LLM_EFFORT_${task.toUpperCase()}`) ?? all;
      return effort ? [[task, effort]] : [];
    }),
  );
}

/** Chat-completions client for an OpenAI-compatible endpoint (OpenRouter, Ollama, vLLM...). */
export class OpenAiCompatibleModel implements ModelClient {
  constructor(
    readonly model: string,
    private baseURL: string,
    /** Empty for a local server that takes no key: no authorization header is sent. */
    private apiKey: string,
    private fetchFn: typeof fetch = fetch,
    private sleep: (ms: number) => Promise<void> = wait,
    /** A task without an effort gets the provider's default for the model. */
    private efforts: TaskEfforts = {},
  ) {}

  /** One call plus up to two retries on 429, 5xx and network errors; other failures pass at once. */
  private async post(payload: Record<string, unknown>): Promise<Response> {
    const openRouter = isOpenRouter(this.baseURL);
    const body = JSON.stringify(
      openRouter ? { ...payload, provider: OPENROUTER_PROVIDER_POLICY } : payload,
    );
    for (let attempt = 0; ; attempt++) {
      let response: Response | undefined;
      let failure: unknown;
      try {
        response = await this.fetchFn(`${this.baseURL.replace(/\/+$/, "")}/chat/completions`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            ...(this.apiKey && { authorization: `Bearer ${this.apiKey}` }),
            "user-agent": "axiomrivet/0.1",
          },
          body,
          // A prompt and its key go to the configured host only, never where a redirect points.
          redirect: "error",
          signal: AbortSignal.timeout(5 * 60_000),
        });
      } catch (error) {
        failure = error;
      }
      if (response && openRouter && response.status === 404)
        throw new Error(
          "OpenRouter has no endpoint for this model with zero data retention and no data collection (404): choose another model",
        );
      if (response && response.status !== 429 && response.status < 500) return response;
      const wasted = RETRY_WAITS_MS[attempt];
      if (wasted === undefined)
        throw failure ?? new Error(`LLM provider error (${response?.status})`);
      await this.sleep(wasted);
    }
  }

  async assess(prompt: Prompt): Promise<ModelAnswer> {
    return this.call(prompt, llmAssessmentSchema, OPENAI_SCHEMA_INSTRUCTION, "assessment");
  }

  async ping(): Promise<void> {
    const response = await this.post({
      model: this.model,
      messages: [{ role: "user", content: PING_PROMPT }],
      max_tokens: PING_MAX_TOKENS,
    });
    await response.body?.cancel();
    if (!response.ok) throw new Error(`LLM provider error (${response.status})`);
  }

  async proposeRequirement(prompt: Prompt): Promise<RequirementAnswer> {
    return this.call(
      prompt,
      requirementProposalSchema,
      schemaInstruction(requirementProposalSchema),
      "requirement",
    );
  }

  async classifyPiece(prompt: Prompt) {
    return this.call(
      prompt,
      pieceClassificationSchema,
      schemaInstruction(pieceClassificationSchema),
      "classification",
    );
  }

  async compareDatasheet(prompt: Prompt): Promise<DatasheetAnswer> {
    return this.call(
      prompt,
      datasheetComparisonSchema,
      schemaInstruction(datasheetComparisonSchema),
      "datasheet",
    );
  }

  async proposeNoteItems(prompt: Prompt): Promise<NoteInventoryAnswer> {
    return this.call(
      prompt,
      noteInventorySchema,
      schemaInstruction(noteInventorySchema),
      "inventory",
    );
  }

  async proposeInterfaces(prompt: Prompt): Promise<InterfaceAnswer> {
    return this.call(
      prompt,
      interfaceProposalSchema,
      schemaInstruction(interfaceProposalSchema),
      "interface",
    );
  }

  async answerQuestion(
    prompt: Prompt,
    _passages?: CandidateFragment[],
    onText?: TextListener,
  ): Promise<AssistantAnswer> {
    return this.call(
      prompt,
      assistantAnswerSchema,
      schemaInstruction(assistantAnswerSchema),
      "assistant",
      onText,
    );
  }

  async proposeRemarkSorts(prompt: Prompt): Promise<RemarkSortAnswer> {
    return this.call(prompt, remarkSortSchema, schemaInstruction(remarkSortSchema), "sort");
  }

  async proposeOfferItems(prompt: Prompt): Promise<OfferItemsAnswer> {
    return this.call(prompt, offerItemsSchema, schemaInstruction(offerItemsSchema), "offer_item");
  }

  async proposeSiteDecisions(prompt: Prompt): Promise<SiteDecisionsAnswer> {
    return this.call(
      prompt,
      siteDecisionsSchema,
      schemaInstruction(siteDecisionsSchema),
      "site_decision",
    );
  }

  async writeQuestions(prompt: Prompt): Promise<ReverseQuestionsAnswer> {
    return this.call(
      prompt,
      reverseQuestionsSchema,
      schemaInstruction(reverseQuestionsSchema),
      "reverse_question",
    );
  }

  async reformulate(prompt: Prompt): Promise<ReformulationAnswer> {
    return this.call(
      prompt,
      reformulationSchema,
      schemaInstruction(reformulationSchema),
      "reformulation",
    );
  }

  private async call<T extends z.ZodType>(
    prompt: Prompt,
    schema: T,
    instruction: string,
    task: LlmTask,
    onText?: TextListener,
  ): Promise<z.infer<T> & { usage?: TokenUsage }> {
    const effort = this.efforts[task];
    const response = await this.post({
      model: this.model,
      messages: [
        { role: "system", content: prompt.system + instruction },
        { role: "user", content: prompt.user },
      ],
      max_tokens: MAX_TOKENS,
      // The provider's default sampling changed the answer on a rerun in most real cases.
      temperature: 0,
      response_format: { type: "json_object" },
      // OpenRouter's unified parameter; other servers take OpenAI's.
      ...(effort &&
        (isOpenRouter(this.baseURL) ? { reasoning: { effort } } : { reasoning_effort: effort })),
      ...(onText && { stream: true, stream_options: { include_usage: true } }),
    });
    // A server that refuses the stream parameters gets the same request without them.
    if (onText && response.status === 400) {
      await response.body?.cancel();
      return this.call(prompt, schema, instruction, task);
    }
    // A request the API refuses (400, 413) concerns this comment only; any other failure
    // (authentication, permission, unknown route) concerns the whole run.
    if (response.status === 400 || response.status === 413)
      throw new LlmRejectedError(`request rejected (${response.status})`);
    if (!response.ok) throw new Error(`LLM provider error (${response.status})`);
    let completion: ChatCompletion;
    // A server that ignores `stream` answers in one JSON body: read either.
    const streamed = response.headers.get("content-type")?.includes("text/event-stream") ?? false;
    try {
      completion =
        onText && streamed && response.body
          ? await readChatStream(response.body, isolated(onText))
          : ((await response.json()) as ChatCompletion);
    } catch (error) {
      if (error instanceof LlmError) throw error;
      throw new LlmError("response is not JSON");
    }
    const choice = completion.choices?.[0];
    if (choice?.finish_reason === "length") throw new LlmError("output truncated");
    if (choice?.finish_reason === "content_filter") throw new LlmError("model refusal");
    const content = choice?.message?.content;
    if (!content) throw new LlmError("no text in the response");
    let json: unknown;
    try {
      json = JSON.parse(content);
    } catch {
      throw new LlmError("output is not JSON");
    }
    const parsed = schema.safeParse(json);
    if (!parsed.success) throw new LlmError("output does not match the schema");
    return {
      ...(parsed.data as object),
      ...tokenUsage(completion.usage?.prompt_tokens, completion.usage?.completion_tokens),
    } as z.infer<T> & { usage?: TokenUsage };
  }
}

/**
 * Client options from the environment: the Anthropic API with ANTHROPIC_API_KEY, or an
 * Anthropic-compatible gateway with LLM_BASE_URL and LLM_API_KEY (sent as a bearer token).
 * maxRetries bounds the calls per comment: one call plus at most two retries on transient errors.
 */
export function anthropicClientOptions(env: NodeJS.ProcessEnv): ClientOptions | null {
  const common = { maxRetries: 2, timeout: 5 * 60_000 };
  if (env.LLM_BASE_URL && env.LLM_API_KEY)
    return {
      ...common,
      baseURL: env.LLM_BASE_URL,
      apiKey: null,
      authToken: env.LLM_API_KEY,
      defaultHeaders: { "user-agent": "axiomrivet/0.1" },
    };
  if (env.ANTHROPIC_API_KEY) return { ...common, apiKey: env.ANTHROPIC_API_KEY };
  return null;
}

/** The provider from the environment; saved settings come first (resolveModel, R1a). */
export function getAssessmentModel(): ModelClient {
  loadLocalEnv();
  if (process.env.LLM_PROVIDER === "simulated") return new SimulatedModel();
  if (process.env.LLM_API === "openai") {
    const { LLM_BASE_URL: baseURL, LLM_API_KEY: apiKey, LLM_MODEL: id } = process.env;
    if (!baseURL || !apiKey || !id)
      throw new NoProviderError(
        "No LLM provider: LLM_API=openai requires LLM_BASE_URL, LLM_API_KEY and LLM_MODEL",
      );
    return new OpenAiCompatibleModel(
      id,
      baseURL,
      apiKey,
      undefined,
      undefined,
      effortsFromEnv(process.env),
    );
  }
  if (process.env.LLM_BASE_URL && isOpenRouter(process.env.LLM_BASE_URL))
    throw new NoProviderError(
      "No LLM provider: use OpenRouter with LLM_API=openai, which sends its data policy",
    );
  const options = anthropicClientOptions(process.env);
  const model = process.env.LLM_MODEL;
  if (!options || !model)
    throw new NoProviderError(
      "No LLM provider: set ANTHROPIC_API_KEY (or LLM_BASE_URL and LLM_API_KEY for a gateway) with LLM_MODEL, or LLM_PROVIDER=simulated",
    );
  const effort = process.env.LLM_EFFORT;
  return new AnthropicModel(
    model,
    effort === "low" || effort === "high" ? effort : "medium",
    new Anthropic(options),
  );
}
