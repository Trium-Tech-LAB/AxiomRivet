import type { MessageKey } from "@/i18n";
import type { Trade } from "@/lib/contract/contract";

/**
 * The project's screens grouped by subject (audit of simplicity, 2026-12-10): the menu shows one
 * entry per section, and the section's page shows its screens as tabs. Each screen keeps its own
 * address; a section is a way to find it, not a new page.
 */
export interface SectionTab {
  /** The path segment after the project id. */
  segment: string;
  label: MessageKey;
  /** Shown only to an account that sees a work package of one of these trades. */
  trades?: readonly Trade[];
}

export interface Section {
  id: "deliverables" | "remarks" | "checks" | "contract" | "steering" | "tender" | "settings";
  /** The menu entry and the name of the tab bar. */
  label: MessageKey;
  /** The first tab is where the menu entry leads. */
  tabs: readonly SectionTab[];
  /** Shown only to an account that reads the tender file (R86). */
  tender?: boolean;
}

const tab = (segment: string, label: MessageKey, trades?: readonly Trade[]): SectionTab => ({
  segment,
  label,
  trades,
});

export const SECTIONS: readonly Section[] = [
  {
    id: "deliverables",
    label: "register.open",
    tabs: [
      tab("register", "nav.tabs.register"),
      tab("orders", "orders.open"),
      tab("pm-questions", "nav.tabs.pmQuestions"),
      tab("refusals", "refusals.open"),
      tab("as-built", "asBuilt.open"),
      tab("snags", "snags.open"),
    ],
  },
  {
    id: "remarks",
    label: "review.open",
    tabs: [
      tab("review", "nav.tabs.review"),
      tab("follow-up", "followUp.open"),
      tab("across", "across.open"),
      tab("links", "links.open"),
    ],
  },
  {
    id: "checks",
    label: "checks.open",
    tabs: [
      tab("checks", "nav.tabs.checks"),
      tab("notes", "notes.open"),
      tab("tags", "tags.open"),
      tab("equipment", "equipment.open"),
      tab("datasheets", "datasheets.open"),
      tab("smoke", "smoke.open", ["hvac", "smoke_control"]),
      tab("lighting", "lighting.open", ["electrical_power"]),
      tab("fire-detection", "fireDetection.open", ["low_current"]),
      tab("sprinkler", "sprinklerInstallations.open", ["sprinkler"]),
      tab("loads", "nav.tabs.loads", ["electrical_power"]),
      tab("points", "points.open"),
    ],
  },
  {
    id: "contract",
    label: "contract.open",
    tabs: [
      tab("contract", "nav.tabs.contract"),
      tab("change-orders", "changeOrders.open"),
      tab("requirements", "requirements.open"),
      tab("references", "references.open"),
      tab("precedence", "precedence.open"),
      tab("baseline-review", "baselineReview.open"),
    ],
  },
  {
    id: "steering",
    label: "steering.open",
    tabs: [
      tab("steering", "nav.tabs.steering"),
      tab("dashboard", "dashboard.open"),
      tab("late-returns", "lateReturns.open"),
      tab("interfaces", "interfaces.open"),
      tab("site-decisions", "siteDecisions.open"),
    ],
  },
  {
    id: "tender",
    label: "tender.open",
    tender: true,
    tabs: [
      tab("tender", "nav.tabs.tender"),
      tab("tender-register", "tender.register.open"),
      tab("tender-assumptions", "tender.items.open"),
      tab("tender-quotes", "tender.quotes.open"),
      tab("tender-handover", "tender.handover.open"),
      tab("tender-audit", "tender.audit.open"),
    ],
  },
  {
    id: "settings",
    label: "nav.projectSettings",
    tabs: [
      tab("settings", "nav.tabs.members"),
      tab("parties", "parties.open"),
      tab("reviewers", "reviewers.open"),
      tab("feedback", "feedbackAdmin.open"),
      tab("audit", "sampledAudit.open"),
    ],
  },
];

/** The path segment after the project id: "" on the project page itself, null elsewhere. */
export const segmentOf = (pathname: string) =>
  pathname.match(/^\/projects\/[0-9a-f-]{36}\/?([^/]*)/)?.[1] ?? null;

/** The section holding the screen at this path, if any. */
export const sectionOf = (pathname: string) => {
  const segment = segmentOf(pathname);
  return segment === null
    ? undefined
    : SECTIONS.find((s) => s.tabs.some((t) => t.segment === segment));
};

/**
 * The tabs this account sees: a trade's screens only when it sees a work package of that trade
 * (all of them while the project has none yet).
 */
export const shownTabs = (section: Section, trades: readonly Trade[] | null) =>
  section.tabs.filter(
    (t) => !t.trades || trades === null || t.trades.some((x) => trades.includes(x)),
  );
