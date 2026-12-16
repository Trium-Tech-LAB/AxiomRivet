// PR 2 of the simple interface: the sentences of an answer that are already whole while the
// model is still writing it. Pure. What it returns is only ever shown after the same checks as
// the final answer (./answer.ts, `checkSentence`); the stored exchange is built from the final,
// validated answer alone, never from these.

import type { AssistantProposal } from "../llm";
import { assistantSentenceSchema } from "../llm";

type Sentence = AssistantProposal["sentences"][number];

/**
 * The complete objects of the top-level `sentences` array of a JSON text cut anywhere, in order,
 * each one parsed and matching the sentence schema. The scan stops at the first object that does
 * not parse or does not match: no later sentence is shown before an earlier one.
 */
export function completedSentences(raw: string, maxSentences = 8): Sentence[] {
  const out: Sentence[] = [];
  // Container stack: "{" or "[". `key` is the last string read as a key of the top object.
  const stack: string[] = [];
  let inString = false;
  let escaped = false;
  let stringStart = -1;
  let lastString = "";
  let topKey: string | null = null;
  let inSentences = false;
  let objectStart = -1;
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (c === "\\") escaped = true;
      else if (c === '"') {
        inString = false;
        lastString = raw.slice(stringStart, i + 1);
      }
      continue;
    }
    if (c === '"') {
      inString = true;
      stringStart = i;
      continue;
    }
    if (c === ":" && stack.length === 1) {
      try {
        topKey = JSON.parse(lastString) as string;
      } catch {
        return out;
      }
      continue;
    }
    if (c === "{" || c === "[") {
      stack.push(c);
      if (stack.length === 2 && c === "[" && topKey === "sentences") inSentences = true;
      if (inSentences && stack.length === 3 && c === "{") objectStart = i;
      continue;
    }
    if (c === "}" || c === "]") {
      if (inSentences && stack.length === 3 && c === "}" && objectStart >= 0) {
        let value: unknown;
        try {
          value = JSON.parse(raw.slice(objectStart, i + 1));
        } catch {
          return out;
        }
        const parsed = assistantSentenceSchema.safeParse(value);
        if (!parsed.success) return out;
        out.push(parsed.data);
        if (out.length >= maxSentences) return out;
        objectStart = -1;
      }
      if (inSentences && stack.length === 2) inSentences = false;
      stack.pop();
    }
  }
  return out;
}
