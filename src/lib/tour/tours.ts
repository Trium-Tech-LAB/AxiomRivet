// The guided tours of the simple interface (docs/UI-SIMPLE.md, "Guided tours"): which tour a
// person is offered, and its steps. A tour only shows and explains: it never validates, approves
// or refuses anything, and a step that waits for the person's click only ever waits for a click
// that opens something (a card, a document), never for a decision. The texts live in the catalogs
// (`tour.*`): an anchor without its help text, or a step without its text, fails `tsc`.

import type { Messages } from "@/i18n/en";
import type { ProjectRole } from "../workflow/workflow";

/** Who a tour is written for: the three role bundles, a reader, a design office, a server admin. */
export const AUDIENCES = [
  "lead",
  "contributor",
  "approver",
  "reader",
  "office",
  "serverAdmin",
] as const;
export type Audience = (typeof AUDIENCES)[number];

/** An element a step or the help mode points at: `data-tour="<anchor>"` on a real control. */
export type TourAnchor = keyof Messages["tour"]["help"];
/** The text of one welcome step, per audience where it differs. */
type WelcomeKey = keyof Messages["tour"]["welcome"];

/**
 * The audiences of a person on the current screen. Roles are per project, so a person may be a
 * contributor on one project and an approver on another; a person holding several roles gets one
 * tour that joins them. The roles stored before the bundles (compliance officer, management) map
 * to the bundle they became.
 */
export function audiencesOf(input: {
  roles: readonly ProjectRole[];
  external: boolean;
  deploymentAdmin: boolean;
  inProject: boolean;
}): Audience[] {
  if (input.external) return ["office"];
  if (!input.inProject) return input.deploymentAdmin ? ["serverAdmin"] : [];
  const has = (...r: ProjectRole[]) => r.some((role) => input.roles.includes(role));
  const out: Audience[] = [];
  if (has("administrator", "change_manager")) out.push("lead");
  if (has("producer", "checker")) out.push("contributor");
  if (has("approver", "compliance_officer")) out.push("approver");
  if (out.length === 0) out.push("reader");
  return out;
}

export type TourStep = {
  anchor: TourAnchor;
  /** A key of `tour.welcome` or `tour.screens.<screen>`. */
  text: string;
  /**
   * The step waits for the person to click the element itself (it may also press Next). Only
   * for a click that opens something: never Validate, Approve, Refuse or Send.
   */
  act?: boolean;
};

/** At most five bubbles: a longer tour is not finished, and teaches nothing. */
export const MAX_STEPS = 5;

/**
 * The welcome steps of each audience, in the order a tour shows them; the step on the first card
 * comes last, so the tour ends on the person's own click. `welcome` keys are typed: a missing text
 * fails `tsc`.
 */
const WELCOME: Record<Audience, { anchor: TourAnchor; text: WelcomeKey; act?: boolean }[]> = {
  lead: [
    { anchor: "navToday", text: "today" },
    { anchor: "add", text: "add" },
    { anchor: "site", text: "site" },
    { anchor: "help", text: "help" },
    { anchor: "todoCard", text: "cardLead", act: true },
  ],
  contributor: [
    { anchor: "navToday", text: "today" },
    { anchor: "add", text: "add" },
    { anchor: "navDocuments", text: "documents" },
    { anchor: "help", text: "help" },
    { anchor: "todoCard", text: "cardContributor", act: true },
  ],
  approver: [
    { anchor: "navToday", text: "today" },
    { anchor: "navDocuments", text: "documents" },
    { anchor: "navAssistant", text: "assistant" },
    { anchor: "help", text: "help" },
    { anchor: "todoCard", text: "cardApprover", act: true },
  ],
  reader: [
    { anchor: "site", text: "siteReader" },
    { anchor: "navDocuments", text: "documents" },
    { anchor: "navAssistant", text: "assistant" },
    { anchor: "help", text: "help" },
  ],
  // A design office's To do has no cards: the indices expected of it, deposited in place.
  office: [
    { anchor: "navToday", text: "todayOffice" },
    { anchor: "add", text: "addOffice" },
    { anchor: "help", text: "help" },
    { anchor: "officeDue", text: "cardOffice" },
  ],
  // A server administrator's home is the list of projects: the server's actions above it, its
  // settings below. No step waits on a click: an action card opens a setting, never a decision.
  serverAdmin: [
    { anchor: "adminActions", text: "cardAdmin" },
    { anchor: "adminSettings", text: "settingsAdmin" },
    { anchor: "projectsList", text: "projectsAdmin" },
    { anchor: "help", text: "help" },
  ],
};

/** The order a joined tour shows its anchors in. */
const ORDER: TourAnchor[] = [
  "navToday",
  "add",
  "navDocuments",
  "navAssistant",
  "site",
  "account",
  "adminActions",
  "adminSettings",
  "projectsList",
  "help",
  "officeDue",
  "todoCard",
];
/** Which anchors go first when a joined tour is longer than MAX_STEPS. */
const PRIORITY: TourAnchor[] = [
  "todoCard",
  "officeDue",
  "adminActions",
  "navToday",
  "help",
  "add",
  "navDocuments",
  "navAssistant",
  "account",
  "adminSettings",
  "projectsList",
  "site",
];

function cap(steps: TourStep[]): TourStep[] {
  if (steps.length <= MAX_STEPS) return steps;
  const kept = new Set(
    [...steps]
      .sort((a, b) => PRIORITY.indexOf(a.anchor) - PRIORITY.indexOf(b.anchor))
      .slice(0, MAX_STEPS)
      .map((s) => s.anchor),
  );
  return steps.filter((s) => kept.has(s.anchor));
}

/**
 * One welcome tour for every audience the person holds here: each anchor once, the text of the
 * first audience that has it (lead before contributor before approver), at most five steps.
 */
export function welcomeSteps(audiences: readonly Audience[]): TourStep[] {
  const byAnchor = new Map<TourAnchor, TourStep>();
  for (const audience of audiences)
    for (const step of WELCOME[audience])
      if (!byAnchor.has(step.anchor))
        byAnchor.set(step.anchor, { ...step, text: `welcome.${step.text}` });
  return cap(ORDER.flatMap((anchor) => byAnchor.get(anchor) ?? []));
}

/** The record that a person saw the welcome of one audience: kept across projects. */
export const welcomeId = (audience: Audience) => `welcome:${audience}`;

/**
 * The welcome a person is offered now: the whole tour when they saw none of their audiences'
 * welcomes, only what is new for them when they got a new role (a contributor made approver sees
 * the approver's steps they never saw), nothing when every audience was seen.
 */
export function welcomeToOffer(
  audiences: readonly Audience[],
  seen: readonly string[],
): { steps: TourStep[]; audiences: Audience[]; delta: boolean } | null {
  const unseen = audiences.filter((a) => !seen.includes(welcomeId(a)));
  if (unseen.length === 0) return null;
  const known = audiences.filter((a) => seen.includes(welcomeId(a)));
  if (known.length === 0)
    return { steps: welcomeSteps(audiences), audiences: [...audiences], delta: false };
  const old = new Set(welcomeSteps(known).map((s) => `${s.anchor}|${s.text}`));
  const steps = welcomeSteps(unseen).filter((s) => !old.has(`${s.anchor}|${s.text}`));
  return steps.length > 0 ? { steps, audiences: unseen, delta: true } : null;
}

/**
 * The anchors present on the screen now, in step order: a step whose element is not shown (no
 * card to do, a button the person's rights hide) is left out rather than pointing at nothing.
 */
export function presentSteps(steps: readonly TourStep[], isShown: (a: TourAnchor) => boolean) {
  return steps.filter((s) => isShown(s.anchor));
}

/** A tour id as stored: `welcome:<audience>` or `screen:<screen>`. */
export const TOUR_ID = /^(welcome|screen):[A-Za-z]{1,30}$/;

/** Offered tours stop after this many skips in a row; the "?" button keeps them all. */
export const SKIPS_TO_STOP = 2;

/**
 * The deployment's default for a person who never chose (AXR_TOUR_OFFERS): tours are offered unless
 * the operator, or the end-to-end suite, sets `off`. A person's own choice always wins.
 */
export function toursOffByDefault(env: Record<string, string | undefined>): boolean {
  return env.AXR_TOUR_OFFERS?.trim() === "off";
}

/** Whether a tour may open by itself: never once the person turned offers off or skipped twice. */
export function mayOffer(state: { off: boolean; skipped: number }): boolean {
  return !state.off && state.skipped < SKIPS_TO_STOP;
}

// ---------------------------------------------------------------------------------------------
// First-visit tours of a screen

/** The screens with a tour of their own, as named in the catalogs (`tour.screens.<screen>`). */
export type Screen = keyof Messages["tour"]["screens"];

type ScreenTours = {
  [S in Screen]: {
    /** Who the screen is for: its tour is listed in their guides. */
    audiences: readonly Audience[];
    steps: { anchor: TourAnchor; text: keyof Messages["tour"]["screens"][S] }[];
  };
};

/**
 * Two or three bubbles on the first visit of a screen, on its main controls. None waits for a
 * click: a decision screen's tour only shows where things are.
 */
const SCREENS: ScreenTours = {
  add: {
    audiences: ["lead", "contributor", "office"],
    steps: [
      { anchor: "addOrigin", text: "origin" },
      { anchor: "addUnknown", text: "unknown" },
    ],
  },
  documents: {
    audiences: AUDIENCES.filter((a) => a !== "serverAdmin"),
    steps: [
      { anchor: "find", text: "find" },
      { anchor: "findAsk", text: "ask" },
      { anchor: "documentsList", text: "list" },
    ],
  },
  verify: {
    audiences: ["contributor"],
    steps: [
      { anchor: "decisionDocument", text: "document" },
      { anchor: "decisionSteps", text: "steps" },
      { anchor: "giveBack", text: "giveBack" },
    ],
  },
  queue: {
    audiences: ["lead", "contributor", "approver"],
    steps: [
      { anchor: "queueDocument", text: "document" },
      { anchor: "queueMove", text: "move" },
      { anchor: "decisionFull", text: "full" },
    ],
  },
  officeAdd: {
    audiences: ["office"],
    steps: [
      { anchor: "officeExpected", text: "expected" },
      { anchor: "officeNew", text: "new" },
    ],
  },
  team: {
    audiences: ["lead"],
    steps: [
      { anchor: "teamInvite", text: "invite" },
      { anchor: "teamOffices", text: "offices" },
    ],
  },
  orders: {
    audiences: ["lead"],
    steps: [
      { anchor: "ordersNew", text: "new" },
      { anchor: "ordersSent", text: "sent" },
    ],
  },
  supplies: {
    audiences: ["lead", "contributor", "approver"],
    steps: [
      { anchor: "supplyLate", text: "late" },
      { anchor: "supplyFull", text: "full" },
    ],
  },
  snags: {
    audiences: ["lead", "contributor", "approver"],
    steps: [
      { anchor: "snagToClear", text: "toClear" },
      { anchor: "snagFull", text: "full" },
    ],
  },
  pmQuestions: {
    audiences: ["lead", "contributor", "approver"],
    steps: [
      { anchor: "pmHowToRaise", text: "toSend" },
      { anchor: "pmFull", text: "full" },
    ],
  },
  approve: {
    audiences: ["approver"],
    steps: [
      { anchor: "whoDid", text: "who" },
      { anchor: "decisionDocument", text: "document" },
      { anchor: "giveBack", text: "giveBack" },
    ],
  },
};

export const SCREEN_NAMES = Object.keys(SCREENS) as Screen[];

/** The steps of a screen's tour, their texts as `tour.*` keys. */
export function screenSteps(screen: Screen): TourStep[] {
  return SCREENS[screen].steps.map((s) => ({
    anchor: s.anchor,
    text: `screens.${screen}.${String(s.text)}`,
  }));
}

/** The record that a person saw a screen's tour: kept across projects. */
export const screenId = (screen: Screen) => `screen:${screen}`;

/** The screens whose tours a person's guides list: those of their audiences. */
export function screensFor(audiences: readonly Audience[]): Screen[] {
  return SCREEN_NAMES.filter((s) => SCREENS[s].audiences.some((a) => audiences.includes(a)));
}
