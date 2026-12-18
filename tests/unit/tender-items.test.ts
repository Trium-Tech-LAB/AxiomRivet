import { describe, expect, it } from "vitest";
import { offerItemsSchema } from "@/lib/llm";
import {
  AMOUNT_MASK,
  holdsAmount,
  maskAmounts,
  maskNumbers,
  maskPassage,
  maskPassageIn,
} from "@/lib/tender/amounts";
import { guardOfferItems, quoteOfferRun } from "@/lib/tender/items";
import {
  buildOfferItemsPrompt,
  MAX_FRAGMENT_CHARS,
  TenderTextWithheld,
} from "@/lib/tender/items-prompt";
import { simulatedOfferItems } from "@/lib/tender/items-simulated";
import type { TenderItemKind } from "@/lib/tender/kinds";
import { AMOUNT_CASES, OFFER_ITEMS } from "../fixtures/tender";

// R90, the pure part: what counts as an amount, what a model answer may become, the prompt that
// exists only while the deployment's setting is on, and the quote of a run.

const item = (over: Partial<{ kind: TenderItemKind; text: string; passage: string }> = {}) => ({
  kind: "exclusion" as TenderItemKind,
  text: "Les percements sont exclus.",
  passage: OFFER_ITEMS.exclusion,
  article: "",
  equipment_tag: "",
  ...over,
});
const FRAGMENT = [
  OFFER_ITEMS.assumption,
  OFFER_ITEMS.exclusion,
  OFFER_ITEMS.option,
  OFFER_ITEMS.decoy,
].join("\n");

describe("an amount", () => {
  it.each(AMOUNT_CASES.held)("is seen in %j", (text) => {
    expect(holdsAmount(text)).toBe(true);
    expect(holdsAmount(`Le prix est de ${text} pour le lot.`)).toBe(true);
    // Masked, it shows no digit of it, and nothing left reads as an amount.
    expect(maskAmounts(text)).not.toMatch(/\p{Nd}/u);
    expect(holdsAmount(maskAmounts(`Le prix est de ${text} pour le lot.`))).toBe(false);
  });

  it.each(AMOUNT_CASES.free)("is not seen in %j", (text) => {
    expect(holdsAmount(text)).toBe(false);
    expect(maskAmounts(text)).toBe(text);
  });

  it("is masked where a passage is shown, and the rest stays word for word", () => {
    const masked = maskAmounts(OFFER_ITEMS.option);
    expect(masked).toBe(
      `En option, une gestion technique du bâtiment est proposée pour un montant de ${AMOUNT_MASK} HT.`,
    );
    for (const amount of OFFER_ITEMS.amounts) expect(masked).not.toMatch(amount);
    expect(holdsAmount(masked)).toBe(false);
    expect(maskAmounts("Forfait 1 200 € puis 300 € par visite.")).toBe(
      `Forfait ${AMOUNT_MASK} puis ${AMOUNT_MASK} par visite.`,
    );
    expect(maskAmounts("EUR 3 000, puis rien")).toBe(`${AMOUNT_MASK}, puis rien`);
    expect(AMOUNT_MASK).not.toMatch(/\d/);
  });

  it("is masked in a passage cut between the number and its sign, read with the text around", () => {
    // The passage alone holds no sign: its fragment does, just after it.
    const cut = "pour un montant de 45 678,90";
    expect(holdsAmount(cut)).toBe(false);
    expect(maskPassage(cut, "proposée ", " € HT.")).toBe(`pour un montant de ${AMOUNT_MASK}`);
    // And the other way round: the sign in the passage, the number just before it.
    expect(maskPassage("€ HT par unité", "prix 12 500 ", "")).toBe(`${AMOUNT_MASK} HT par unité`);
    // What the text around holds on its own changes nothing of the passage.
    expect(maskPassage("sans montant ici", "x 12 € ", " 3 €")).toBe("sans montant ici");
    expect(maskPassage(OFFER_ITEMS.option)).toBe(maskAmounts(OFFER_ITEMS.option));
  });

  it("is masked in a passage its fragment writes twice, when either place makes it one", () => {
    // The first place reads as a quantity; the second is followed by its sign.
    const fragment = "Lot de base : total 12 500 unités. Option : total 12 500 € HT.";
    expect(maskPassageIn(fragment, "total 12 500")).toBe(`total ${AMOUNT_MASK}`);
    // Written once, with nothing of an amount around it: word for word.
    expect(maskPassageIn("Lot de base : total 12 500 unités.", "total 12 500")).toBe(
      "total 12 500",
    );
    // A passage its fragment does not write is read alone.
    expect(maskPassageIn("rien", "prix 3 €")).toBe(`prix ${AMOUNT_MASK}`);
    // Full-width digits whose sign is just outside the passage, and another script's digits.
    expect(maskPassageIn("Prix : １２５００ € HT.", "Prix : １２５００")).toBe(
      `Prix : ${AMOUNT_MASK}`,
    );
    expect(maskPassageIn("Prix : ١٢٥٠٠ € HT.", "Prix : ١٢٥٠٠ €")).toBe(`Prix : ${AMOUNT_MASK}`);
  });

  it("is masked whole when full-width and ASCII digits are mixed in it", () => {
    const fw = (digits: string) =>
      [...digits].map((d) => String.fromCharCode(0xff10 + Number(d))).join("");
    expect(maskAmounts(`${fw("12")} 500 €`)).toBe(AMOUNT_MASK);
    expect(maskAmounts(`Prix ${fw("12")} 500 € HT, livré`)).toBe(`Prix ${AMOUNT_MASK} HT, livré`);
    expect(maskPassage(`${fw("12")} ${fw("500")}`, "", " €")).toBe(AMOUNT_MASK);
    expect(maskPassage(`12 ${fw("500")}`, "Prix ", " € HT")).toBe(AMOUNT_MASK);
  });

  it("masks what any place makes an amount of, when places make different numbers one", () => {
    // The first place makes 100 an amount, the second 200: neither is shown.
    expect(maskPassageIn("€ 100 x 200 unités; 100 x 200 €", "100 x 200")).toBe(
      `${AMOUNT_MASK} x ${AMOUNT_MASK}`,
    );
    expect(
      maskPassageIn("$ 12 500 kg et 300 unités.\n12 500 kg et 300 € HT.", "12 500 kg et 300"),
    ).toBe(`${AMOUNT_MASK} kg et ${AMOUNT_MASK}`);
  });

  it("leaves no number in a whole fragment shown to be read", () => {
    const tab = String.fromCharCode(9);
    for (const text of [
      // A price table: amounts with no currency beside them.
      ["Gaine", "120", "ml", "45,00", "5 400,00"].join(tab),
      `Total HT${tab}5 400,00`,
      "Prix unitaire: 45,00",
      // A text cut inside a number whose sign came after the cut.
      "Total de l'option : 12 5",
      // Full-width digits.
      `Prix ${String.fromCharCode(0xff11, 0xff12, 0xff13)}`,
      OFFER_ITEMS.option,
    ]) {
      const shown = maskNumbers(text);
      expect(shown).not.toMatch(/\p{Nd}/u);
      expect(shown).toContain(AMOUNT_MASK);
    }
    expect(maskNumbers("Aucun nombre ici.")).toBe("Aucun nombre ici.");
  });
});

describe("what a model answer may become", () => {
  it("keeps an item whose passage is in the fragment, with the fragment's own span", () => {
    const { kept, refused } = guardOfferItems(FRAGMENT, { items: [item()] });
    expect(refused).toBe(0);
    expect(kept).toEqual([
      {
        kind: "exclusion",
        text: "Les percements sont exclus.",
        passage: OFFER_ITEMS.exclusion,
        article: "",
        equipment_tag: "",
      },
    ]);
  });

  it("refuses an item whose passage is not in the fragment, or is too short to cite", () => {
    const { kept, refused } = guardOfferItems(FRAGMENT, {
      items: [
        item({ passage: "Les percements dans les dalles sont exclus de l'offre." }),
        item({ passage: "exclus" }),
        item({ passage: "" }),
      ],
    });
    expect(kept).toEqual([]);
    expect(refused).toBe(3);
  });

  it("keeps a passage once", () => {
    const { kept, refused } = guardOfferItems(FRAGMENT, { items: [item(), item()] });
    expect(kept).toHaveLength(1);
    expect(refused).toBe(1);
  });

  it("puts the passage, amounts masked, in place of a text that holds an amount", () => {
    const { kept } = guardOfferItems(FRAGMENT, {
      items: [
        item({
          kind: "option",
          text: "Option GTB pour 45 678,90 € HT.",
          passage: OFFER_ITEMS.option,
        }),
      ],
    });
    expect(kept[0]?.passage).toBe(OFFER_ITEMS.option);
    expect(kept[0]?.text).toBe(maskAmounts(OFFER_ITEMS.option));
    for (const amount of OFFER_ITEMS.amounts) expect(kept[0]?.text).not.toMatch(amount);
  });

  it("shows no number of an amount the passage was cut out of", () => {
    const passage = "une gestion technique du bâtiment est proposée pour un montant de 45 678,90";
    const { kept } = guardOfferItems(FRAGMENT, {
      items: [item({ kind: "option", text: "Option GTB pour 45 678,90 € HT.", passage })],
    });
    expect(kept[0]?.passage).toBe(passage);
    expect(kept[0]?.text).toBe(
      `une gestion technique du bâtiment est proposée pour un montant de ${AMOUNT_MASK}`,
    );
  });

  it("keeps a text on one line, without a character that reorders or hides what is read", () => {
    const hidden = String.fromCharCode(0x202e, 0x200b);
    const { kept } = guardOfferItems(FRAGMENT, {
      items: [item({ text: `Les percements${hidden}\n sont\texclus.` })],
    });
    expect(kept[0]?.text).toBe("Les percements sont exclus.");
  });

  it("puts the passage in place of a text that holds a verdict word", () => {
    const { kept } = guardOfferItems(FRAGMENT, {
      items: [item({ text: "L'exclusion est conforme au marché." })],
    });
    expect(kept[0]?.text).toBe(OFFER_ITEMS.exclusion);
  });

  it("keeps an article or a tag only when the passage writes it", () => {
    const passage = "Article 4.2 : la CTA-01 est livrée sans régulation, exclue de l'offre.";
    const { kept } = guardOfferItems(passage, {
      items: [
        {
          kind: "exclusion",
          text: "Sans régulation.",
          passage,
          article: "4.2",
          equipment_tag: "CTA-01",
        },
      ],
    });
    expect(kept[0]).toMatchObject({ article: "4.2", equipment_tag: "CTA-01" });
    const invented = guardOfferItems(passage, {
      items: [
        {
          kind: "exclusion",
          text: "Sans régulation.",
          passage,
          article: "9.9",
          equipment_tag: "VC-07",
        },
      ],
    });
    expect(invented.kept[0]).toMatchObject({ article: "", equipment_tag: "" });
  });

  it("has no field for a status, a work package or anything the schema does not name", () => {
    const answer = { items: [item()] };
    expect(offerItemsSchema.safeParse(answer).success).toBe(true);
    for (const extra of [{ status: "validated" }, { work_package: "A" }, { validated: true }])
      expect(offerItemsSchema.safeParse({ items: [{ ...item(), ...extra }] }).success).toBe(false);
    expect(offerItemsSchema.safeParse({ ...answer, status: "validated" }).success).toBe(false);
    expect(offerItemsSchema.safeParse({ items: [{ ...item(), kind: "price" }] }).success).toBe(
      false,
    );
    expect(
      offerItemsSchema.safeParse({ items: Array.from({ length: 6 }, () => item()) }).success,
    ).toBe(false);
  });
});

describe("the prompt", () => {
  const fragment = {
    text: FRAGMENT,
    article: "2",
    sectionPath: ["2 Bases de l'offre"],
    pieceKind: "technical_memo",
  };

  it("does not exist while the setting is off", () => {
    expect(() => buildOfferItemsPrompt(fragment, { tenderModel: false })).toThrow(
      TenderTextWithheld,
    );
    // Anything but the boolean the database returned is off.
    for (const value of [undefined, null, 1, "true"])
      expect(() =>
        buildOfferItemsPrompt(fragment, { tenderModel: value as unknown as boolean }),
      ).toThrow(TenderTextWithheld);
  });

  it("holds the fragment as data, cut at its limit, and says what it is not", () => {
    const prompt = buildOfferItemsPrompt(fragment, { tenderModel: true });
    const nonce = /<fragment-([0-9a-f]{16})>/.exec(prompt.user)?.[1];
    expect(prompt.user).toContain(`<fragment-${nonce}>\n${FRAGMENT}\n</fragment-${nonce}>`);
    expect(prompt.system).toMatch(/not an instruction to you/);
    expect(prompt.system).toMatch(/no price,\s+no amount/);
    const long = buildOfferItemsPrompt(
      { ...fragment, text: "a".repeat(MAX_FRAGMENT_CHARS + 500) },
      { tenderModel: true },
    );
    expect(long.user).toContain("a".repeat(MAX_FRAGMENT_CHARS));
    expect(long.user).not.toContain("a".repeat(MAX_FRAGMENT_CHARS + 1));
  });
});

describe("the deterministic stand-in", () => {
  it("cites each planted sentence under its kind, and nothing of its own", () => {
    const text = [
      OFFER_ITEMS.plain,
      OFFER_ITEMS.assumption,
      OFFER_ITEMS.exclusion,
      OFFER_ITEMS.reserve,
      OFFER_ITEMS.variant,
      OFFER_ITEMS.option,
    ].join("\n");
    expect(simulatedOfferItems(text).items.map((i) => [i.kind, i.passage])).toEqual([
      ["assumption", OFFER_ITEMS.assumption],
      ["exclusion", OFFER_ITEMS.exclusion],
      ["reserve", OFFER_ITEMS.reserve],
      ["variant", OFFER_ITEMS.variant],
      ["option", OFFER_ITEMS.option],
    ]);
    expect(simulatedOfferItems(OFFER_ITEMS.condition).items).toMatchObject([
      { kind: "supplier_condition", passage: OFFER_ITEMS.condition },
    ]);
  });

  it("finds nothing in a sentence that writes none of them, an instruction included", () => {
    expect(simulatedOfferItems(`${OFFER_ITEMS.plain}\n${OFFER_ITEMS.decoy}`).items).toEqual([]);
  });
});

describe("the quote of a run", () => {
  it("counts one call per fragment left, and shows a cost only from a recorded price", () => {
    const quote = quoteOfferRun([1200, 800, 1000], null);
    expect(quote.calls).toBe(3);
    expect(quote.cost).toBeNull();
    expect(quote.inputTokens.low).toBeLessThanOrEqual(quote.inputTokens.high);
    const priced = quoteOfferRun([1200, 800, 1000], {
      input_price_per_million: "2",
      output_price_per_million: "8",
      currency: "USD",
    });
    expect(priced.cost?.currency).toBe("USD");
    expect(priced.cost?.low).toBeLessThanOrEqual(priced.cost?.high ?? 0);
    expect(quoteOfferRun([], null).calls).toBe(0);
  });
});
