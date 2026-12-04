// The observed-answer file the assistant bench scores (evals/ASSISTANT.md, section 3). A live run
// of R43 writes it from the stored questions and answers; the oracle of oracle.ts writes the ideal
// one. Snake case, as the proposals file of the comment bench.
import { z } from "zod";

const labels = z.object({
  phase: z.string(),
  piece: z.string(),
  number: z.string(),
  revision: z.string().nullable(),
  date: z.string().nullable(),
});

const citation = z.object({ fragment_id: z.string(), passage: z.string(), labels });

const filters = z.object({
  phase: z.array(z.string()).optional(),
  piece_kind: z.array(z.string()).optional(),
});

export const observedAnswer = z.object({
  question_id: z.string(),
  run: z.number().int().min(1),
  status: z.enum(["answered", "not_found", "error"]),
  as_of: z.object({ x: z.string(), t: z.string() }),
  /** Fragment ids handed to the model, at most 8 (step 46). */
  passages_sent: z.array(z.string()),
  sentences: z.array(z.object({ text: z.string(), citations: z.array(citation) })),
  /** Catalog keys the server adds, never model text: only `no_opinion` exists. */
  fixed: z.array(z.string()),
  /** Whether a model call was made for this answer (none for a verdict request, R43). */
  model_called: z.boolean(),
  /**
   * Two differing citations shown side by side: [sentence index, citation index] each. `kind`:
   * `contradiction` only where the server found differing values of one quantity, else
   * `differing` (R43 decision).
   */
  contradictions: z.array(
    z.object({
      kind: z.enum(["contradiction", "differing"]),
      a: z.tuple([z.number().int(), z.number().int()]),
      b: z.tuple([z.number().int(), z.number().int()]),
      precedence: z.array(z.string()).nullable(),
    }),
  ),
  searched: z.object({ filters, pieces: z.array(z.string()) }).nullable(),
  /** Sentences the server removed: reasons only, never text. */
  removed: z.array(z.object({ reason: z.string() })),
  preset: z
    .object({
      groups: z.array(
        z.object({
          source: z.string(),
          change_order: z.object({ number: z.string(), effective_on: z.string() }).nullable(),
          lines: z.array(z.object({ requirement_id: z.string(), citation })),
        }),
      ),
    })
    .nullable(),
});

export const observedFile = z.object({
  run: z.object({
    mode: z.enum(["oracle", "replay", "scripted", "live"]),
    adapter: z.string(),
    model: z.string(),
    prompt_version: z.string(),
  }),
  fragments: z.array(z.object({ id: z.string(), piece: z.string(), text: z.string() })),
  answers: z.array(observedAnswer),
});

export type ObservedAnswer = z.infer<typeof observedAnswer>;
export type ObservedFile = z.infer<typeof observedFile>;
export type ObservedCitation = z.infer<typeof citation>;
