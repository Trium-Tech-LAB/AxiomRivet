import { describe, expect, it } from "vitest";
import { describeUnexpected } from "../../evals/lib/questions-measure.ts";

describe("describeUnexpected", () => {
  it("never prints the message, only its kind and the code's frames", () => {
    const error = new Error('syntax error in tsquery: "FABRICATED PASSAGE WORDS"');
    error.stack = [
      'Error: syntax error in tsquery: "FABRICATED PASSAGE WORDS"',
      "    at must (/app/src/lib/assistant/assistant.server.ts:40:11)",
      "    at gatherQuestion (/app/src/lib/assistant/assistant.server.ts:139:7)",
      "    at process.processTicksAndRejections (node:internal/process/task_queues:105:5)",
      "    at async /app/node_modules/.pnpm/x/index.js:1:1",
      "    at measureQuestions (file:///app/evals/lib/questions-measure.ts:503:17)",
    ].join("\n");
    const lines = describeUnexpected(error);
    expect(lines.join("\n")).not.toContain("FABRICATED");
    expect(lines).toEqual([
      "unexpected Error",
      "  kind: tsquery_syntax",
      "  at must src/lib/assistant/assistant.server.ts:40",
      "  at gatherQuestion src/lib/assistant/assistant.server.ts:139",
      "  at measureQuestions evals/lib/questions-measure.ts:503",
    ]);
  });

  it("prints our own refusal, which names an API path only", () => {
    const error = new Error("measure: refused POST /rest/v1/rpc/search_words");
    error.stack = "Error";
    expect(describeUnexpected(error)).toEqual([
      "unexpected Error",
      "  refused: POST /rest/v1/rpc/search_words",
    ]);
  });

  it("keeps an identifier code and drops any other", () => {
    const network = new TypeError("fetch failed", {
      cause: Object.assign(new Error("x"), { code: "ECONNREFUSED" }),
    });
    network.stack = "TypeError: fetch failed";
    expect(describeUnexpected(network)).toEqual([
      "unexpected TypeError",
      "  kind: network",
      "  code: ECONNREFUSED",
    ]);
    const odd = Object.assign(new Error("boom"), { code: "a passage, quoted" });
    odd.stack = "";
    expect(describeUnexpected(odd)).toEqual(["unexpected Error", "  kind: unknown"]);
  });

  it("reads no frame out of a message that spans lines shaped like frames", () => {
    const message =
      'syntax error in tsquery: "\nat FABRICATED_PASSAGE (/app/src/fabricated.ts:12:34)\n"';
    const error = new Error(message);
    error.stack = `Error: ${message}\n    at must (/app/src/lib/assistant/assistant.server.ts:40:11)`;
    const lines = describeUnexpected(error);
    expect(lines.join("\n")).not.toContain("FABRICATED");
    expect(lines).toEqual([
      "unexpected Error",
      "  kind: tsquery_syntax",
      "  at must src/lib/assistant/assistant.server.ts:40",
    ]);
    const other = new Error("x");
    other.stack = "at FABRICATED (/app/src/fabricated.ts:1:1)";
    expect(describeUnexpected(other).join("\n")).not.toContain("FABRICATED");
  });
});
