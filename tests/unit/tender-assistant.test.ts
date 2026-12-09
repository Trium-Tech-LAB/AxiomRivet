import { describe, expect, it } from "vitest";
import { findBannedWords } from "@/i18n/banned-words";
import type { KeptAnswer } from "@/lib/assistant/answer";
import { maskForReading } from "@/lib/tender/amounts";
import { storedOfferAnswer } from "@/lib/tender/assistant.server";
import { offerAssistantPrompt } from "@/lib/tender/assistant-prompt";
import { TenderTextWithheld } from "@/lib/tender/kinds";

// R92b: what the offer's exchange stores of a kept answer, and its prompt.

const ORIGINAL = "La CTA-01 est chiffrée pour 48 250,00 € HT, pose et mise en service comprises.";
const masked = maskForReading(ORIGINAL);
const labels = {
  phase: "offer",
  piece: "internal",
  number: "memo.docx",
  revision: null,
  date: null,
};
const contractLabels = {
  phase: "contract",
  piece: "cctp",
  number: "CCTP",
  revision: null,
  date: null,
};
const offer = new Map([
  [
    "o1",
    {
      original: ORIGINAL,
      span: masked.span,
      sent: {
        id: "o1",
        documentId: "offer:p",
        pieceKind: "technical_memo",
        text: masked.text,
        labels,
      },
    },
  ],
]);

describe("the offer's exchange (R92b)", () => {
  it("maps a citation of the masked text back to the fragment's own text", () => {
    expect(masked.text).not.toContain("48");
    const passage = masked.text.slice(0, masked.text.indexOf("pose") + 4);
    const kept: KeptAnswer = {
      sentences: [
        {
          lead: "L'offre indique",
          text: "",
          citations: [{ fragment_id: "o1", passage, labels }],
        },
      ],
      removed: [],
      contradictions: [],
    };
    const stored = storedOfferAnswer(kept, offer);
    expect(stored.sentences[0]?.citations[0]).toEqual({
      tender_fragment_id: "o1",
      passage: "La CTA-01 est chiffrée pour 48 250,00 € HT, pose",
      labels,
      offer: true,
    });
    expect(ORIGINAL).toContain(stored.sentences[0]?.citations[0]?.passage ?? "-");
  });

  it("keeps a difference between contract citations only, renumbered after a removal", () => {
    const kept: KeptAnswer = {
      sentences: [
        // Its passage of the offer would be too short once mapped back: removed.
        { lead: "", text: "", citations: [{ fragment_id: "o1", passage: "absent", labels }] },
        {
          lead: "",
          text: "",
          citations: [
            {
              fragment_id: "c1",
              passage: "Le débit nominal est de 6 000 m³/h",
              labels: contractLabels,
            },
            { fragment_id: "o1", passage: masked.text.slice(0, 30), labels },
          ],
        },
        {
          lead: "",
          text: "",
          citations: [
            {
              fragment_id: "c2",
              passage: "Le débit nominal est porté à 6 600 m³/h",
              labels: contractLabels,
            },
          ],
        },
      ],
      removed: [],
      contradictions: [
        { kind: "contradiction", a: [1, 0], b: [2, 0], precedence: null },
        { kind: "differing", a: [1, 1], b: [2, 0], precedence: null },
      ],
    };
    const stored = storedOfferAnswer(kept, offer);
    expect(stored.sentences).toHaveLength(2);
    expect(stored.removed).toEqual([{ reason: "invalid_citation", pointed: false }]);
    expect(stored.contradictions).toEqual([
      { kind: "contradiction", a: [0, 0], b: [1, 0], precedence: null },
    ]);
  });

  it("builds no prompt while the setting is off, and names no verdict word", () => {
    expect(() => offerAssistantPrompt("Quel débit ?", [], { tenderModel: false })).toThrow(
      TenderTextWithheld,
    );
    const prompt = offerAssistantPrompt("Quel débit ?", [], { tenderModel: true });
    expect(prompt.system).toContain("offer");
    expect(findBannedWords(prompt.system)).toEqual([]);
  });
});
