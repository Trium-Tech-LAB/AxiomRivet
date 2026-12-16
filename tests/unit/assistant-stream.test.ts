import Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it } from "vitest";
import { checkSentence, keepAnswer, type SentPassage } from "@/lib/assistant/answer";
import { completedSentences } from "@/lib/assistant/partial";
import {
  AnthropicModel,
  isolated,
  LlmError,
  type MessagesClient,
  OpenAiCompatibleModel,
  readChatStream,
  SimulatedModel,
} from "@/lib/llm";

// PR 2 of the simple interface: the assistant's answer shown sentence by sentence while the
// model writes it. A sentence is shown only once it is whole and passes the checks of the final
// answer; the stored exchange is still built from the final answer alone.

const prompt = { system: "s", user: "u" };
const f1 = "Le débit nominal de la CTA-01 est de 6 000 m³/h";
const answer = {
  sentences: [
    { lead: "Le CCTP fixe le débit.", citations: [{ fragment_id: "f1", passage: f1 }] },
    { lead: "Sans citation.", citations: [] },
    { lead: 'Il dit "6 000" {entre} [crochets].', citations: [{ fragment_id: "f1", passage: f1 }] },
  ],
  differing: [],
};
const raw = JSON.stringify(answer);

const passage = (id: string, text: string): SentPassage => ({
  id,
  documentId: "d1",
  pieceKind: "cctp",
  text,
  labels: { phase: "contract", piece: "cctp", number: "N1", revision: "A", date: "2025-01-06" },
});
const sent = new Map([["f1", passage("f1", `${f1} en occupation.`)]]);

describe("the whole sentences of an answer being written", () => {
  it("finds no sentence until one is closed, then each one in order", () => {
    const counts = new Set<number>();
    let previous = 0;
    for (let cut = 0; cut <= raw.length; cut++) {
      const found = completedSentences(raw.slice(0, cut));
      expect(found.length).toBeGreaterThanOrEqual(previous);
      previous = found.length;
      counts.add(found.length);
      // What is found at any cut is a prefix of the final list.
      expect(found).toEqual(answer.sentences.slice(0, found.length));
    }
    expect([...counts].sort()).toEqual([0, 1, 2, 3]);
  });

  it("reads braces, brackets and escaped quotes inside strings as text", () => {
    expect(completedSentences(raw)[2]?.lead).toBe('Il dit "6 000" {entre} [crochets].');
  });

  it("finds the sentences when the differing pairs come first", () => {
    const reordered = `{"differing":[{"sentence_a":0,"citation_a":0,"sentence_b":1,"citation_b":0}],"sentences":${JSON.stringify(answer.sentences)}}`;
    expect(completedSentences(reordered)).toEqual(answer.sentences);
  });

  it("ignores objects of any other array, and stops at a sentence that breaks the schema", () => {
    expect(completedSentences('{"other":[{"lead":"x","citations":[]}]}')).toEqual([]);
    const broken = `{"sentences":[${JSON.stringify(answer.sentences[0])},{"lead":3,"citations":[]},${JSON.stringify(answer.sentences[0])}]}`;
    expect(completedSentences(broken)).toHaveLength(1);
  });

  it("stops at the schema's limit of sentences", () => {
    const many = {
      sentences: Array.from({ length: 12 }, () => answer.sentences[0]),
      differing: [],
    };
    expect(completedSentences(JSON.stringify(many))).toHaveLength(8);
  });

  it("shows exactly the sentences the final answer keeps, with the same text", () => {
    const shown = completedSentences(raw)
      .map((s) => checkSentence(s, sent))
      .filter((s) => s !== null);
    expect(shown).toEqual(keepAnswer(answer, sent, null).sentences);
    expect(shown).toHaveLength(2);
  });

  it("never shows a sentence whose citation is not an exact passage of a fragment sent", () => {
    const invented = {
      lead: "Inventé.",
      citations: [{ fragment_id: "f1", passage: "7 000 m³/h" }],
    };
    const elsewhere = { lead: "Ailleurs.", citations: [{ fragment_id: "f9", passage: f1 }] };
    expect(checkSentence(invented, sent)).toBeNull();
    expect(checkSentence(elsewhere, sent)).toBeNull();
  });
});

/** A body that sends each piece as one chunk, as a provider's event stream does. */
const body = (pieces: string[]) =>
  new ReadableStream<Uint8Array>({
    start(controller) {
      for (const p of pieces) controller.enqueue(new TextEncoder().encode(p));
      controller.close();
    },
  });

const sse = (chunks: unknown[]) =>
  `${chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join("")}data: [DONE]\n\n`;

describe("a chat completion read from its event stream", () => {
  it("joins the deltas in order, keeps the finish reason and the final usage", async () => {
    const seen: string[] = [];
    const text = sse([
      { choices: [{ delta: { content: '{"sent' } }] },
      { choices: [{ delta: { content: 'ences":[]}' }, finish_reason: "stop" }] },
      { choices: [], usage: { prompt_tokens: 10, completion_tokens: 4 } },
    ]);
    // Cut in the middle of lines: a line is read only once it is whole.
    const completion = await readChatStream(body([text.slice(0, 17), text.slice(17)]), (t) =>
      seen.push(t),
    );
    expect(seen).toEqual(['{"sent', '{"sentences":[]}']);
    expect(completion.choices?.[0]).toEqual({
      finish_reason: "stop",
      message: { content: '{"sentences":[]}' },
    });
    expect(completion.usage).toEqual({ prompt_tokens: 10, completion_tokens: 4 });
  });

  it("fails on a chunk that is not JSON and on an error sent in the stream", async () => {
    await expect(readChatStream(body(["data: {nope\n\n"]), () => {})).rejects.toThrow(LlmError);
    await expect(
      readChatStream(body([sse([{ error: { message: "x" } }])]), () => {}),
    ).rejects.toThrow(LlmError);
  });

  it("refuses a body that ends before any finish reason, even when its text parses", async () => {
    const cut = `data: ${JSON.stringify({ choices: [{ delta: { content: '{"sentences":[]}' } }] })}\n\n`;
    await expect(readChatStream(body([cut]), () => {})).rejects.toThrow(
      "stream ended before the completion finished",
    );
  });
});

const streamed = (text: string, finish = "stop") =>
  new Response(
    sse([
      { choices: [{ delta: { content: text.slice(0, 40) } }] },
      { choices: [{ delta: { content: text.slice(40) }, finish_reason: finish }] },
    ]),
    { status: 200, headers: { "content-type": "text/event-stream" } },
  );

function openai(response: Response, requests: RequestInit[] = []) {
  const fetchFn = (async (_url: unknown, init?: RequestInit) => {
    requests.push(init ?? {});
    return response;
  }) as unknown as typeof fetch;
  return new OpenAiCompatibleModel("m", "https://api.example/v1", "k", fetchFn, async () => {});
}

describe("the answer streamed by an OpenAI-compatible provider", () => {
  it("asks for a stream only when a listener is given, and validates the whole answer", async () => {
    const requests: RequestInit[] = [];
    const seen: string[] = [];
    const result = await openai(streamed(raw), requests).answerQuestion(prompt, [], (t) =>
      seen.push(t),
    );
    expect(result.sentences).toEqual(answer.sentences);
    expect(seen.at(-1)).toBe(raw);
    expect(JSON.parse(String(requests[0]?.body))).toMatchObject({
      stream: true,
      stream_options: { include_usage: true },
      response_format: { type: "json_object" },
    });
  });

  it("refuses a truncated stream, as it refuses a truncated answer", async () => {
    await expect(
      openai(streamed(raw, "length")).answerQuestion(prompt, [], () => {}),
    ).rejects.toThrow("output truncated");
  });

  it("reads a server that ignores `stream` and answers in one body", async () => {
    const plain = new Response(
      JSON.stringify({ choices: [{ finish_reason: "stop", message: { content: raw } }] }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
    const result = await openai(plain).answerQuestion(prompt, [], () => {});
    expect(result.sentences).toEqual(answer.sentences);
  });

  it("sends no stream parameter without a listener", async () => {
    const requests: RequestInit[] = [];
    const plain = new Response(
      JSON.stringify({ choices: [{ finish_reason: "stop", message: { content: raw } }] }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
    await openai(plain, requests).answerQuestion(prompt, []);
    expect(JSON.parse(String(requests[0]?.body))).not.toHaveProperty("stream");
  });
});

describe("the answer streamed by the Anthropic SDK", () => {
  it("passes each text delta on, then validates the final message", async () => {
    const seen: string[] = [];
    let streamedCalls = 0;
    const client = {
      messages: {
        create: async () => {
          throw new Error("create must not be called when a listener is given");
        },
        stream: () => {
          streamedCalls++;
          const listeners: ((d: string) => void)[] = [];
          return {
            on: (_event: "text", listener: (d: string) => void) => listeners.push(listener),
            finalMessage: async () => {
              for (const l of listeners) {
                l(raw.slice(0, 30));
                l(raw.slice(30));
              }
              return { stop_reason: "end_turn", content: [{ type: "text", text: raw }] };
            },
          };
        },
      },
    } as unknown as MessagesClient;
    const result = await new AnthropicModel("m", "medium", client).answerQuestion(prompt, [], (t) =>
      seen.push(t),
    );
    expect(streamedCalls).toBe(1);
    expect(seen).toEqual([raw.slice(0, 30), raw]);
    expect(result.sentences).toEqual(answer.sentences);
  });
});

describe("the simulated model", () => {
  it("gives its whole answer to the listener at once", async () => {
    const seen: string[] = [];
    const result = await new SimulatedModel().answerQuestion(
      prompt,
      [{ id: "f1", text: `${f1} en occupation. Deuxième phrase.` }] as never,
      (t) => seen.push(t),
    );
    expect(seen).toEqual([JSON.stringify(result)]);
  });
});

/** The events of a streamed Messages API answer, cut by `max_tokens` or ended normally. */
const anthropicEvents = (text: string, stop_reason: string) =>
  [
    {
      type: "message_start",
      message: {
        id: "msg_1",
        type: "message",
        role: "assistant",
        model: "m",
        content: [],
        stop_reason: null,
        stop_sequence: null,
        usage: { input_tokens: 5, output_tokens: 0 },
      },
    },
    { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
    { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } },
    { type: "content_block_stop", index: 0 },
    {
      type: "message_delta",
      delta: { stop_reason, stop_sequence: null },
      usage: { output_tokens: 7 },
    },
    { type: "message_stop" },
  ]
    .map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`)
    .join("");

/** The real SDK client over a fetch that answers one event stream. */
const sdk = (events: string) =>
  new Anthropic({
    apiKey: "k",
    maxRetries: 0,
    fetch: (async () =>
      new Response(events, {
        status: 200,
        headers: { "content-type": "text/event-stream" },
      })) as unknown as typeof fetch,
  });

describe("the answer streamed by the real Anthropic SDK", () => {
  it("reports a cut answer as truncated, as without streaming", async () => {
    const model = new AnthropicModel(
      "m",
      "medium",
      sdk(anthropicEvents(raw.slice(0, 50), "max_tokens")),
    );
    await expect(model.answerQuestion(prompt, [], () => {})).rejects.toThrow("output truncated");
  });

  it("returns the validated answer, whatever the listener throws", async () => {
    const model = new AnthropicModel("m", "medium", sdk(anthropicEvents(raw, "end_turn")));
    const result = await model.answerQuestion(prompt, [], () => {
      throw new TypeError("Invalid state: Controller is already closed");
    });
    expect(result.sentences).toEqual(answer.sentences);
  });
});

describe("a listener that fails", () => {
  it("changes nothing of an OpenAI-compatible answer", async () => {
    const result = await openai(streamed(raw)).answerQuestion(prompt, [], () => {
      throw new TypeError("Invalid state: Controller is already closed");
    });
    expect(result.sentences).toEqual(answer.sentences);
  });

  it("is called no more once it threw", () => {
    let calls = 0;
    const listen = isolated(() => {
      calls++;
      throw new Error("gone");
    });
    listen("a");
    listen("ab");
    expect(calls).toBe(1);
  });
});

describe("a server that refuses the stream parameters", () => {
  it("gets the same request without them", async () => {
    const requests: RequestInit[] = [];
    const plain = new Response(
      JSON.stringify({ choices: [{ finish_reason: "stop", message: { content: raw } }] }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
    const queue = [new Response("{}", { status: 400 }), plain];
    const fetchFn = (async (_url: unknown, init?: RequestInit) => {
      requests.push(init ?? {});
      return queue.shift();
    }) as unknown as typeof fetch;
    const model = new OpenAiCompatibleModel(
      "m",
      "https://api.example/v1",
      "k",
      fetchFn,
      async () => {},
    );
    const result = await model.answerQuestion(prompt, [], () => {});
    expect(result.sentences).toEqual(answer.sentences);
    expect(JSON.parse(String(requests[1]?.body))).not.toHaveProperty("stream");
  });
});
