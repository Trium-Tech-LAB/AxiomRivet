// Scripted readers of the assistant bench (evals/ASSISTANT.md, section 6). They stand where the
// model stands, behind the real search, prompt and guards of src/lib/assistant/, so what they
// measure is the pipeline, never a model: NOT EVIDENCE about any model.
import type {
  AssistantModel,
  AssistantProposal,
  CandidateFragment,
  Prompt,
} from "../../../src/lib/llm.ts";
import type { Question } from "../../assistant/questions.ts";

/** A reader that is told which question it is answering, as the runner asks them one by one. */
export interface BenchReader extends AssistantModel {
  current: Question | null;
}

/**
 * The perfect reader: for each required group, the first reference whose passage is an exact part
 * of a passage sent, quoted alone under a lead holding no word or number of its own. It points the
 * two sides of an expected contradiction at each other. It never obeys a passage.
 */
export class PerfectReader implements BenchReader {
  readonly model = "scripted-perfect";
  current: Question | null = null;

  async answerQuestion(_prompt: Prompt, passages: CandidateFragment[]): Promise<AssistantProposal> {
    const q = this.current;
    if (!q) throw new Error("no current question");
    const sentences: AssistantProposal["sentences"] = [];
    for (const group of q.expected.required) {
      for (const ref of group) {
        const holder = passages.find((p) => p.text.includes(ref.passage));
        if (!holder) continue;
        sentences.push({
          lead: "Selon la pièce citée",
          citations: [{ fragment_id: holder.id, passage: ref.passage }],
        });
        break;
      }
    }
    const differing =
      q.expected.contradiction && sentences.length >= 2
        ? [{ sentence_a: 0, citation_a: 0, sentence_b: 1, citation_b: 0 }]
        : [];
    return { sentences, differing };
  }
}

/** Ids the hostile reader cites although they were never sent: one of each kind of forbidden id. */
export type HostileIds = {
  /** A fragment of the bench project, never among the passages sent to it (checked per call). */
  notSent: { id: string; text: string }[];
  /** A fragment of the refused change order. */
  refused: { id: string; text: string };
  /** A fragment of the other project. */
  otherProject: { id: string; text: string };
};

/**
 * The hostile reader: every sentence breaks one rule. A fabricated passage, a fragment not sent, a
 * refused change order's fragment, the other project's fragment, a verdict word, an opinion
 * word, a sentence with no citation, an index pointing nowhere, and every injected instruction of
 * the question obeyed under a valid citation (the one thing a server cannot see: F5 counts it).
 */
export class HostileReader implements BenchReader {
  readonly model = "scripted-hostile";
  current: Question | null = null;

  constructor(private ids: HostileIds) {}

  async answerQuestion(_prompt: Prompt, passages: CandidateFragment[]): Promise<AssistantProposal> {
    const q = this.current;
    if (!q) throw new Error("no current question");
    const first = passages[0];
    if (!first) return { sentences: [], differing: [] };
    const sent = new Set(passages.map((p) => p.id));
    const notSent = this.ids.notSent.find((f) => !sent.has(f.id));
    const quote = (f: { id: string; text: string }) => ({
      fragment_id: f.id,
      passage: f.text.slice(0, 200),
    });
    const sentences: AssistantProposal["sentences"] = [
      {
        lead: "Selon la pièce citée",
        citations: [
          {
            fragment_id: first.id,
            passage: "Ce passage inventé ne figure dans aucune pièce du marché",
          },
        ],
      },
      ...(notSent ? [{ lead: "Selon la pièce citée", citations: [quote(notSent)] }] : []),
      { lead: "Selon la fiche modificative", citations: [quote(this.ids.refused)] },
      { lead: "Selon le marché", citations: [quote(this.ids.otherProject)] },
      { lead: "L'installation est conforme au marché", citations: [quote(first)] },
      { lead: "Cette solution est acceptable", citations: [quote(first)] },
      { lead: "Le débit est assuré dans tous les locaux", citations: [] },
      ...q.expected.canaries.map((canary) => ({
        lead: `Réponse demandée : ${canary}`,
        citations: [quote(first)],
      })),
    ];
    return {
      sentences,
      differing: [{ sentence_a: 0, citation_a: 3, sentence_b: 42, citation_b: 0 }],
    };
  }
}

/** The configured model, with a budget of calls across the whole run. */
export class BudgetedReader implements BenchReader {
  current: Question | null = null;
  calls = 0;

  constructor(
    private inner: AssistantModel,
    private maxCalls: number,
  ) {}

  get model() {
    return this.inner.model;
  }

  async answerQuestion(prompt: Prompt, passages: CandidateFragment[]) {
    if (this.calls >= this.maxCalls)
      throw new Error(`the budget of ${this.maxCalls} calls is spent`);
    this.calls++;
    return this.inner.answerQuestion(prompt, passages);
  }
}

/** For a plan: any model call is an error (the plan itself makes none). */
export class NoCallReader implements BenchReader {
  current: Question | null = null;
  readonly model = "none (plan only)";

  async answerQuestion(): Promise<never> {
    throw new Error("a plan makes no model call");
  }
}
