import type { NoteCandidate, NoteInventory } from "../llm";

/**
 * Deterministic stand-in for the inventory proposal, selected with LLM_PROVIDER=simulated: every
 * value the reader found in the fragment, named by its label. It measures the pipeline, not a model.
 */
export function simulatedNoteInventory(candidates: NoteCandidate[]): NoteInventory {
  return {
    items: candidates.map((c) => ({
      quantity: c.label ?? c.passage,
      value: c.value,
      unit: c.unit ?? "",
      passage: c.passage,
      inputs: [],
    })),
  };
}
