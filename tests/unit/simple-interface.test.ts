import { describe, expect, it } from "vitest";
import { pmGroupOf } from "@/lib/pm-questions/state";
import type { RegisterRow } from "@/lib/register/rank";
import { teamAlone } from "@/lib/simple/queues";
import { pendingUpdate, type ServerAdminHome, serverActions } from "@/lib/simple/server-admin";
import { mayAct, todayCards, todayCount } from "@/lib/simple/today";
import { defaultUiMode, resolveUiMode } from "@/lib/ui-mode";

// The simple interface (docs/UI-SIMPLE.md): which interface a person gets, and the cards of its
// "To do" screen, from fabricated register rows.

const TODAY = "2026-06-15";
const row = (entryId: string, over: Partial<RegisterRow>) =>
  ({
    entryId,
    code: entryId,
    title: entryId,
    step: "verification",
    holder: "us",
    plannedOn: null,
    recordedStatus: null,
    derivedStatus: "in_progress",
    ...over,
  }) as RegisterRow;

describe("interface mode", () => {
  it("defaults to simple unless the deployment says full", () => {
    expect(defaultUiMode({})).toBe("simple");
    expect(defaultUiMode({ AXR_DEFAULT_INTERFACE: "full" })).toBe("full");
    expect(defaultUiMode({ AXR_DEFAULT_INTERFACE: " full " })).toBe("full");
    expect(defaultUiMode({ AXR_DEFAULT_INTERFACE: "expert" })).toBe("simple");
  });

  it("keeps a person's own choice over the deployment's default", () => {
    expect(resolveUiMode("full", {})).toBe("full");
    expect(resolveUiMode("simple", { AXR_DEFAULT_INTERFACE: "full" })).toBe("simple");
    expect(resolveUiMode(null, { AXR_DEFAULT_INTERFACE: "full" })).toBe("full");
    expect(resolveUiMode("something else", {})).toBe("simple");
  });
});

describe("To do cards", () => {
  it("shows a register step only to the roles that may record its act", () => {
    expect(mayAct("verification", ["checker"])).toBe(true);
    expect(mayAct("verification", ["approver"])).toBe(false);
    expect(mayAct("approval", ["approver"])).toBe(true);
    expect(mayAct("drafting", ["producer"])).toBe(true);
    expect(mayAct("deposit", ["change_manager"])).toBe(true);
    // A reader holds no role: it acts on nothing.
    expect(mayAct("deposit", [])).toBe(false);
    expect(mayAct("sort", ["checker"])).toBe(true);
    expect(mayAct("sort", ["approver"])).toBe(true);
    expect(mayAct("sort", [])).toBe(false);
  });

  it("gives one card per step, only for entries we hold, late entries first", () => {
    const rows = [
      row("a", {}),
      row("b", { plannedOn: "2026-06-01" }),
      row("c", { step: "approval" }),
      row("d", { holder: "design_office" }),
      row("e", { step: "done" }),
    ];
    const cards = todayCards({
      rows,
      today: TODAY,
      roles: ["checker"],
      toSort: 0,
      toRevalidate: 0,
      external: {},
    });
    expect(cards).toHaveLength(1);
    const [card] = cards;
    expect(card?.kind === "step" && card.rows.map((r) => r.entryId)).toEqual(["b", "a"]);
    expect(card?.kind === "step" && card.late).toBe(1);
  });

  it("puts a card holding a late entry first, then remarks and checks", () => {
    const rows = [row("a", { step: "approval" }), row("b", { plannedOn: "2026-06-01" })];
    const cards = todayCards({
      rows,
      today: TODAY,
      roles: ["checker", "approver"],
      toSort: 3,
      toRevalidate: 2,
      external: {},
    });
    expect(cards.map((c) => (c.kind === "step" ? c.step : c.kind))).toEqual([
      "verification",
      "sort",
      "revalidate",
      "approval",
    ]);
    expect(todayCount(cards)).toBe(7);
  });

  it("offers the checks to review only to the roles that compute them", () => {
    const input = { rows: [], today: TODAY, toSort: 0, toRevalidate: 2, external: {} };
    expect(todayCards({ ...input, roles: ["approver"] })).toEqual([]);
    expect(todayCards({ ...input, roles: ["producer"] })).toEqual([
      { kind: "revalidate", count: 2 },
    ]);
  });

  it("gives a producer the in-house drafts, not those an external office produces", () => {
    // The register names the holder of every draft design_office, in-house ones included.
    const rows = [
      row("a", { step: "drafting", holder: "design_office" }),
      row("b", { step: "drafting", holder: "design_office" }),
    ];
    const cards = todayCards({
      rows,
      today: TODAY,
      roles: ["producer"],
      toSort: 0,
      toRevalidate: 0,
      external: { b: { name: "Office", toSend: false } },
    });
    expect(cards).toHaveLength(1);
    const [card] = cards;
    expect(card?.kind === "step" && card.step).toBe("drafting");
    expect(card?.kind === "step" && card.rows.map((r) => r.entryId)).toEqual(["a"]);
  });

  it("leaves out of the approval card the indices this person verified (four-eyes rule)", () => {
    const rows = [
      row("a", { step: "approval", index: "A" }),
      row("b", { step: "approval", index: "A" }),
      row("c", { step: "approval", index: "B" }),
    ];
    const cards = todayCards({
      rows,
      today: TODAY,
      roles: ["checker", "approver"],
      toSort: 0,
      toRevalidate: 0,
      external: {},
      // "c" was verified at an earlier index only: its current index is not this person's.
      verifiedByMe: new Set(["a/A", "c/A"]),
    });
    const approval = cards.find((c) => c.kind === "step" && c.step === "approval");
    expect(approval?.kind === "step" && approval.rows.map((r) => r.entryId)).toEqual(["b", "c"]);
  });

  it("gives a producer who does not check the notes whose values are open", () => {
    const rows = [
      row("a", { index: "A" }),
      row("b", { index: "A" }),
      row("c", { index: "B" }),
      row("d", { index: "A", step: "approval" }),
    ];
    const input = {
      rows,
      today: TODAY,
      toSort: 0,
      toRevalidate: 0,
      external: {},
      notesOpen: new Set(["a/A", "c/A", "d/A"]),
    };
    const producer = todayCards({ ...input, roles: ["producer"] });
    const compute = producer.find((c) => c.kind === "compute");
    expect(compute?.kind === "compute" && compute.rows.map((r) => r.entryId)).toEqual(["a"]);
    expect(todayCount(producer)).toBe(1);
    // A checker already has the verification card: no second card for the same notes.
    expect(
      todayCards({ ...input, roles: ["producer", "checker"] }).some((c) => c.kind === "compute"),
    ).toBe(false);
  });

  it("leaves the verification of an index to someone other than the person who drafted it", () => {
    const rows = [row("a", { index: "A" }), row("b", { index: "B" })];
    const input = { rows, today: TODAY, toSort: 0, toRevalidate: 0, external: {} };
    const cards = todayCards({
      ...input,
      roles: ["producer", "checker"],
      draftedByMe: new Set(["a/A"]),
      notesOpen: new Set(["a/A"]),
    });
    const verify = cards.find((c) => c.kind === "step" && c.step === "verification");
    expect(verify?.kind === "step" && verify.rows.map((r) => r.entryId)).toEqual(["b"]);
    // Its open values still reach the person who drafted it, as a card of their own.
    const compute = cards.find((c) => c.kind === "compute");
    expect(compute?.kind === "compute" && compute.rows.map((r) => r.entryId)).toEqual(["a"]);
  });

  it("adds a card per decision outside the register, in the order the work goes", () => {
    const cards = todayCards({
      rows: [],
      today: TODAY,
      roles: ["change_manager"],
      toSort: 0,
      toRevalidate: 0,
      external: {},
      queues: {
        snags: { count: 2, late: 1 },
        requirements: { count: 3, late: 0 },
        findings: { count: 1, late: 0 },
        pmQuestions: { count: 1, late: 0, pmFilter: "contract" },
      },
    });
    expect(cards.map((c) => (c.kind === "queue" ? c.queue : c.kind))).toEqual([
      "snags",
      "findings",
      "requirements",
      "pmQuestions",
    ]);
    expect(todayCount(cards)).toBe(7);
  });

  it("has no card for an account without a role, except what the server counted for it", () => {
    const rows = [row("a", {})];
    expect(
      todayCards({ rows, today: TODAY, roles: [], toSort: 0, toRevalidate: 0, external: {} }),
    ).toEqual([]);
    expect(
      todayCards({ rows, today: TODAY, roles: [], toSort: 2, toRevalidate: 0, external: {} }),
    ).toEqual([{ kind: "sort", count: 2 }]);
  });
});

describe("the server's administrator", () => {
  const quiet: ServerAdminHome = {
    current: "1.14.0",
    update: null,
    patterns: 0,
    model: { configured: true, calls: 3, cap: null },
    mail: { state: "screen" },
    accounts: { count: 4, disabled: 0 },
    api: { enabled: false },
    search: { arms: 1 },
  };

  it("has nothing to do on a server that is set up", () => {
    expect(serverActions(quiet)).toEqual([]);
  });

  it("lists what stops work first and an update last", () => {
    expect(
      serverActions({
        ...quiet,
        update: { latest: "1.15.0", failed: false },
        patterns: 2,
        model: { configured: false, calls: 0, cap: null },
        mail: { state: "problem" },
      }),
    ).toEqual(["model", "mail", "patterns", "update"]);
  });

  it("asks to raise the cap only once the month's calls reach it", () => {
    const capped = (calls: number) =>
      serverActions({ ...quiet, model: { configured: true, calls, cap: 100 } });
    expect(capped(99)).toEqual([]);
    expect(capped(100)).toEqual(["cap"]);
  });

  it("asks for nothing it could not read", () => {
    expect(serverActions({ ...quiet, patterns: null, model: null, mail: null })).toEqual([]);
  });

  it("says the last installation of the newer release failed, matching its tag", () => {
    const check = {
      channel: "on",
      current: "1.14.0",
      latest: "1.15.0",
      available: true,
      notesUrl: null,
    } as const;
    const request = (tag: string, state: "failed" | "refused" | "succeeded", open = false) => ({
      tag,
      requestedAt: "2026-12-17T10:00:00Z",
      open,
      state,
      detail: null,
      recordedAt: "2026-12-17T10:05:00Z",
    });
    expect(pendingUpdate(check, null)).toEqual({ latest: "1.15.0", failed: false });
    expect(pendingUpdate(check, request("v1.15.0", "failed"))).toEqual({
      latest: "1.15.0",
      failed: true,
    });
    expect(pendingUpdate(check, request("v1.15.0", "refused"))?.failed).toBe(true);
    expect(pendingUpdate(check, request("v1.14.0", "failed"))?.failed).toBe(false);
    expect(pendingUpdate(check, request("v1.15.0", "failed", true))).toBeNull();
    expect(pendingUpdate({ ...check, available: false }, null)).toBeNull();
    expect(pendingUpdate({ channel: "off" }, null)).toBeNull();
  });
});

describe("the project's team, orders and questions", () => {
  const member = (revoked = false) => ({ revoked });
  it("asks a lead to invite the team only while nobody else is on the project", () => {
    const internal = { kind: "internal", members: [member()], invitations: [] };
    expect(teamAlone([internal])).toBe(true);
    // A former colleague whose access was removed does not count.
    expect(teamAlone([{ ...internal, members: [member(), member(true)] }])).toBe(true);
    expect(teamAlone([{ ...internal, members: [member(), member()] }])).toBe(false);
    expect(teamAlone([{ ...internal, invitations: [{}] }])).toBe(false);
    const office = { kind: "external_design_office", members: [], invitations: [] };
    expect(teamAlone([internal, office])).toBe(true);
    expect(teamAlone([internal, { ...office, members: [member()] }])).toBe(false);
    expect(teamAlone([internal, { ...office, invitations: [{}] }])).toBe(false);
    expect(teamAlone([internal, { ...office, members: [member(true)] }])).toBe(true);
    expect(teamAlone([office])).toBe(false);
  });

  it("puts each question to the project manager in the first group that holds it", () => {
    const q = (status: "open" | "sent" | "answered" | "closed", contract = false) => ({
      status,
      overdue: false,
      changesContract: contract,
      hasChangeOrder: false,
    });
    expect(pmGroupOf(q("open"))).toBe("toSend");
    expect(pmGroupOf(q("open", true))).toBe("toSend");
    expect(pmGroupOf(q("sent"))).toBe("waiting");
    expect(pmGroupOf(q("answered", true))).toBe("contract");
    expect(pmGroupOf({ ...q("answered", true), hasChangeOrder: true })).toBe("done");
    expect(pmGroupOf(q("answered"))).toBe("done");
    expect(pmGroupOf(q("closed"))).toBe("done");
  });
});
