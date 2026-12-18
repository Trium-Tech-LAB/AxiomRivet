import { describe, expect, it } from "vitest";
import { bannedVerdictWords } from "@/i18n/banned-words";
import { en } from "@/i18n/en";
import { fr } from "@/i18n/fr";
import {
  AUDIENCES,
  audiencesOf,
  MAX_STEPS,
  mayOffer,
  presentSteps,
  SCREEN_NAMES,
  screenId,
  screenSteps,
  screensFor,
  TOUR_ID,
  welcomeId,
  welcomeSteps,
  welcomeToOffer,
} from "@/lib/tour/tours";

// The guided tours of the simple interface (docs/UI-SIMPLE.md, "Guided tours").

describe("audiences", () => {
  const base = { external: false, deploymentAdmin: false, inProject: true };
  it("follow the role bundles, the roles stored before them included", () => {
    expect(audiencesOf({ ...base, roles: ["administrator", "change_manager"] })).toEqual(["lead"]);
    expect(audiencesOf({ ...base, roles: ["producer", "checker"] })).toEqual(["contributor"]);
    expect(audiencesOf({ ...base, roles: ["approver"] })).toEqual(["approver"]);
    expect(audiencesOf({ ...base, roles: ["compliance_officer"] })).toEqual(["approver"]);
    expect(audiencesOf({ ...base, roles: ["management"] })).toEqual(["reader"]);
    expect(audiencesOf({ ...base, roles: [] })).toEqual(["reader"]);
  });
  it("join every role a person holds on the project", () => {
    expect(
      audiencesOf({ ...base, roles: ["administrator", "change_manager", "producer", "approver"] }),
    ).toEqual(["lead", "contributor", "approver"]);
  });
  it("name a design office and a server administrator apart", () => {
    expect(audiencesOf({ ...base, external: true, roles: ["producer"] })).toEqual(["office"]);
    expect(audiencesOf({ ...base, inProject: false, deploymentAdmin: true, roles: [] })).toEqual([
      "serverAdmin",
    ]);
    expect(audiencesOf({ ...base, inProject: false, roles: [] })).toEqual([]);
  });
});

describe("welcome tour", () => {
  it("has at most five steps for any set of audiences, the click on a card last", () => {
    const sets = [...Array(2 ** AUDIENCES.length).keys()].map((bits) =>
      AUDIENCES.filter((_, i) => bits & (1 << i)),
    );
    for (const set of sets) {
      const steps = welcomeSteps(set);
      expect(steps.length).toBeLessThanOrEqual(MAX_STEPS);
      expect(new Set(steps.map((s) => s.anchor)).size).toBe(steps.length);
      const acts = steps.filter((s) => s.act);
      expect(acts.length).toBeLessThanOrEqual(1);
      if (acts.length) expect(steps.at(-1)?.act).toBe(true);
    }
  });
  it("only ever waits for a click on a card, never on a decision", () => {
    for (const a of AUDIENCES)
      for (const s of welcomeSteps([a])) if (s.act) expect(s.anchor).toBe("todoCard");
  });
  it("keeps the text of the first role for a shared element", () => {
    const steps = welcomeSteps(["lead", "contributor", "approver"]);
    expect(steps.find((s) => s.anchor === "todoCard")?.text).toBe("welcome.cardLead");
    expect(steps.map((s) => s.anchor)).toEqual([
      "navToday",
      "add",
      "navDocuments",
      "help",
      "todoCard",
    ]);
  });
  it("is offered whole once, then only what a new role adds, then never", () => {
    const first = welcomeToOffer(["contributor"], []);
    expect(first?.delta).toBe(false);
    expect(first?.steps).toEqual(welcomeSteps(["contributor"]));
    const seen = [welcomeId("contributor")];
    expect(welcomeToOffer(["contributor"], seen)).toBeNull();
    const promoted = welcomeToOffer(["contributor", "approver"], seen);
    expect(promoted?.delta).toBe(true);
    expect(promoted?.audiences).toEqual(["approver"]);
    expect(promoted?.steps.map((s) => s.text)).toEqual([
      "welcome.assistant",
      "welcome.cardApprover",
    ]);
  });
  it("leaves out a step whose element is not on the screen", () => {
    const steps = welcomeSteps(["contributor"]);
    expect(presentSteps(steps, (a) => a !== "todoCard").map((s) => s.anchor)).not.toContain(
      "todoCard",
    );
  });
  it("records ids the server accepts", () => {
    for (const a of AUDIENCES) expect(TOUR_ID.test(welcomeId(a))).toBe(true);
    expect(TOUR_ID.test("welcome:x; drop")).toBe(false);
  });
});

describe("screen tours", () => {
  it("are two or three bubbles that never wait for a click", () => {
    for (const screen of SCREEN_NAMES) {
      const steps = screenSteps(screen);
      expect(steps.length, screen).toBeGreaterThanOrEqual(2);
      expect(steps.length, screen).toBeLessThanOrEqual(3);
      expect(steps.some((s) => s.act)).toBe(false);
      expect(TOUR_ID.test(screenId(screen))).toBe(true);
    }
  });
  it("point at an element the help mode explains, with a text in every language", () => {
    for (const screen of SCREEN_NAMES)
      for (const step of screenSteps(screen)) {
        expect(Object.hasOwn(en.tour.help, step.anchor), step.anchor).toBe(true);
        const [, name, key] = step.text.split(".");
        for (const catalog of [en, fr])
          expect(
            (catalog.tour.screens as Record<string, Record<string, string>>)[name as string]?.[
              key as string
            ],
          ).toBeTruthy();
      }
  });
  it("are listed in the guides of the roles each screen is for", () => {
    expect(screensFor(["approver"])).toEqual([
      "documents",
      "queue",
      "supplies",
      "snags",
      "pmQuestions",
      "approve",
    ]);
    expect(screensFor(["contributor"])).toEqual([
      "add",
      "documents",
      "verify",
      "queue",
      "supplies",
      "snags",
      "pmQuestions",
    ]);
    expect(screensFor(["lead"])).toEqual([
      "add",
      "documents",
      "queue",
      "team",
      "orders",
      "supplies",
      "snags",
      "pmQuestions",
    ]);
    expect(screensFor(["serverAdmin"])).toEqual([]);
  });
});

describe("offers", () => {
  it("stop when turned off or after two skips in a row", () => {
    expect(mayOffer({ off: false, skipped: 0 })).toBe(true);
    expect(mayOffer({ off: false, skipped: 1 })).toBe(true);
    expect(mayOffer({ off: false, skipped: 2 })).toBe(false);
    expect(mayOffer({ off: true, skipped: 0 })).toBe(false);
  });
});

describe("texts", () => {
  const sentences = (catalog: typeof en) => [
    ...Object.values(catalog.tour.help),
    ...Object.values(catalog.tour.welcome),
    ...Object.values(catalog.tour.screens).flatMap((screen) => Object.values(screen)),
  ];
  it("are one short sentence of at most twelve words in every language", () => {
    for (const catalog of [en, fr])
      for (const text of sentences(catalog)) {
        const words = text.split(/\s+/).filter((w) => /\p{L}/u.test(w));
        expect(words.length, text).toBeLessThanOrEqual(12);
      }
  });
  it("hold no verdict word", () => {
    for (const [locale, catalog] of [
      ["en", en],
      ["fr", fr],
    ] as const)
      for (const text of sentences(catalog))
        for (const word of bannedVerdictWords[locale])
          expect(text.toLowerCase(), text).not.toContain(word.toLowerCase());
  });
});
