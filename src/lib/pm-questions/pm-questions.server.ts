// R94: the questions to the project manager a caller reads, with the caller's own session (the
// policies decide: our accounts with a role, within their work packages; a design office none).
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../database.types";
import { must } from "../orders/orders.server";
import { parisToday } from "../register/rank";
import { all, allIn } from "../tags/tags.server";
import {
  dueOf,
  isOverdue,
  lastOf,
  latestStatus,
  type PmEvent,
  type PmSource,
  type PmStatus,
} from "./state";

type Client = SupabaseClient<Database>;

export type PmQuestionSource =
  | { kind: "passage"; fragmentId: string; fileName: string; passage: string }
  | { kind: "remark"; commentId: string; fileName: string; ordinal: number; text: string }
  | { kind: "entry"; entryId: string; code: string; title: string }
  | { kind: "finding"; findingId: string; findingKind: string }
  | { kind: "relay"; questionId: string; partyName: string; body: string };

export type PmQuestion = {
  id: string;
  number: number;
  source: PmQuestionSource;
  body: string;
  at: string;
  workPackageIds: string[];
  workPackages: string[];
  events: (PmEvent & { at: string })[];
  status: PmStatus;
  dueOn: string | null;
  overdue: boolean;
  sentOn: string | null;
  answer: {
    body: string;
    on: string;
    passage: { fragmentId: string; fileName: string; passage: string } | null;
  } | null;
  /** The person's mark on the latest answer; null when none was made. */
  changesContract: boolean | null;
  hasChangeOrder: boolean;
  /** The change orders linked now that the caller reads. */
  changeOrders: { id: string; number: string }[];
};

/**
 * The questions the caller reads on a project, oldest first, each with its number in the project
 * (Q-1, Q-2...): the reference the project's own question sheet finds its row by.
 */
export async function readPmQuestions(
  supabase: Client,
  projectId: string,
  today = parisToday(),
): Promise<PmQuestion[]> {
  const [questions, packages, events, sources, marks, links, workPackages] = await Promise.all([
    all((from, to) =>
      supabase
        .from("pm_question")
        .select(
          "id, number, source, body, created_at, fragment_id, passage, comment_id, entry_id, finding_id, relayed_question_id",
        )
        .eq("project_id", projectId)
        .order("seq")
        .range(from, to),
    ),
    all((from, to) =>
      supabase
        .from("pm_question_package")
        .select("question_id, work_package_id")
        .eq("project_id", projectId)
        .order("question_id")
        .order("work_package_id")
        .range(from, to),
    ),
    all((from, to) =>
      supabase
        .from("pm_question_event")
        .select("id, question_id, status, stated_on, due_on, body, created_at")
        .eq("project_id", projectId)
        .order("seq")
        .range(from, to),
    ),
    all((from, to) =>
      supabase
        .from("pm_answer_source")
        .select("event_id, fragment_id, passage")
        .eq("project_id", projectId)
        .order("event_id")
        .range(from, to),
    ),
    all((from, to) =>
      supabase
        .from("pm_answer_contract")
        .select("question_id, event_id, changes_contract, seq")
        .eq("project_id", projectId)
        .order("seq")
        .range(from, to),
    ),
    all((from, to) =>
      supabase
        .from("pm_question_change_order")
        .select("question_id, document_id, linked, seq, change_order(number)")
        .eq("project_id", projectId)
        .order("seq")
        .range(from, to),
    ),
    supabase.from("work_package").select("id, code").eq("project_id", projectId),
  ]);
  const ids = <K extends "fragment_id" | "comment_id" | "entry_id" | "finding_id">(key: K) => [
    ...new Set(questions.flatMap((q) => (q[key] ? [q[key] as string] : []))),
  ];
  const answerFragments = [...new Set(sources.map((s) => s.fragment_id))];
  const relayed = [...new Set(questions.flatMap((q) => q.relayed_question_id ?? []))];
  const [fragments, comments, entries, findings, relays] = await Promise.all([
    allIn([...new Set([...ids("fragment_id"), ...answerFragments])], (chunk, from, to) =>
      supabase
        .from("fragment")
        .select("id, document(file_name)")
        .in("id", chunk)
        .order("id")
        .range(from, to),
    ),
    allIn(ids("comment_id"), (chunk, from, to) =>
      supabase
        .from("comment")
        .select("id, ordinal, original_text, document(file_name)")
        .in("id", chunk)
        .order("id")
        .range(from, to),
    ),
    allIn(ids("entry_id"), (chunk, from, to) =>
      supabase
        .from("register_entry")
        .select("id, code, title")
        .in("id", chunk)
        .order("id")
        .range(from, to),
    ),
    allIn(ids("finding_id"), (chunk, from, to) =>
      supabase
        .from("baseline_finding")
        .select("id, kind")
        .in("id", chunk)
        .order("id")
        .range(from, to),
    ),
    allIn(relayed, (chunk, from, to) =>
      supabase
        .from("question")
        .select("id, body, party(name)")
        .in("id", chunk)
        .order("id")
        .range(from, to),
    ),
  ]);
  const fileOf = new Map(fragments.map((f) => [f.id, f.document?.file_name ?? ""]));
  const commentOf = new Map(comments.map((c) => [c.id, c]));
  const entryOf = new Map(entries.map((e) => [e.id, e]));
  const findingOf = new Map(findings.map((f) => [f.id, f]));
  const relayOf = new Map(relays.map((r) => [r.id, r]));
  const codeOf = new Map(must(workPackages).map((w) => [w.id, w.code]));
  const sourceOf = new Map(sources.map((s) => [s.event_id, s]));

  // The latest row of each (question, change order) pair is the current link.
  const linkOf = new Map<string, { linked: boolean; number: string; question: string }>();
  for (const l of links)
    linkOf.set(`${l.question_id}:${l.document_id}`, {
      linked: l.linked,
      number: l.change_order?.number ?? "",
      question: l.question_id,
    });

  const readers = await Promise.all(
    questions.map(async (q) => {
      const own = events.filter((e) => e.question_id === q.id);
      const lastAnswer = lastOf(own, (e) => e.status === "answered");
      const mark = lastAnswer
        ? lastOf(marks, (m) => m.question_id === q.id && m.event_id === lastAnswer.id)
        : undefined;
      // Whether a change order is linked now, also one the caller does not read (one count for
      // every reader of the question).
      const hasChangeOrder =
        mark?.changes_contract === true
          ? must(await supabase.rpc("pm_question_has_change_order", { p_question_id: q.id }))
          : false;
      return { q, own, lastAnswer, mark, hasChangeOrder };
    }),
  );

  return readers.map(({ q, own, lastAnswer, mark, hasChangeOrder }) => {
    const pmEvents = own.map((e) => ({
      status: e.status as PmStatus,
      statedOn: e.stated_on,
      dueOn: e.due_on,
      body: e.body,
      at: e.created_at,
    }));
    const status = latestStatus(pmEvents);
    const dueOn = dueOf(pmEvents);
    const source = sourceOfQuestion(q.source as PmSource, q, {
      fileOf,
      commentOf,
      entryOf,
      findingOf,
      relayOf,
    });
    const answerSource = lastAnswer ? sourceOf.get(lastAnswer.id) : undefined;
    const packageIds = packages.filter((p) => p.question_id === q.id).map((p) => p.work_package_id);
    return {
      id: q.id,
      number: q.number,
      source,
      body: q.body,
      at: q.created_at,
      workPackageIds: packageIds,
      workPackages: packageIds.map((w) => codeOf.get(w) ?? "").sort(),
      events: pmEvents,
      status,
      dueOn,
      overdue: isOverdue(status, dueOn, today),
      // Sent in the current round only: a reopened question has not been sent again yet.
      sentOn:
        lastOf(
          own.slice(own.map((e) => e.status).lastIndexOf("open") + 1),
          (e) => e.status === "sent",
        )?.stated_on ?? null,
      answer: lastAnswer
        ? {
            body: lastAnswer.body ?? "",
            on: lastAnswer.stated_on ?? "",
            passage: answerSource
              ? {
                  fragmentId: answerSource.fragment_id,
                  fileName: fileOf.get(answerSource.fragment_id) ?? "",
                  passage: answerSource.passage,
                }
              : null,
          }
        : null,
      changesContract: mark ? mark.changes_contract : null,
      hasChangeOrder,
      changeOrders: [...linkOf.entries()]
        .filter(([, l]) => l.question === q.id && l.linked)
        .map(([key, l]) => ({ id: key.split(":")[1] as string, number: l.number })),
    };
  });
}

type Lookups = {
  fileOf: Map<string, string>;
  commentOf: Map<
    string,
    { ordinal: number; original_text: string; document: { file_name: string } | null }
  >;
  entryOf: Map<string, { code: string; title: string }>;
  findingOf: Map<string, { kind: string }>;
  relayOf: Map<string, { body: string; party: { name: string | null } | null }>;
};

function sourceOfQuestion(
  kind: PmSource,
  q: {
    fragment_id: string | null;
    passage: string | null;
    comment_id: string | null;
    entry_id: string | null;
    finding_id: string | null;
    relayed_question_id: string | null;
  },
  l: Lookups,
): PmQuestionSource {
  switch (kind) {
    case "passage":
      return {
        kind,
        fragmentId: q.fragment_id ?? "",
        fileName: l.fileOf.get(q.fragment_id ?? "") ?? "",
        passage: q.passage ?? "",
      };
    case "remark": {
      const c = l.commentOf.get(q.comment_id ?? "");
      return {
        kind,
        commentId: q.comment_id ?? "",
        fileName: c?.document?.file_name ?? "",
        ordinal: c?.ordinal ?? 0,
        text: c?.original_text ?? "",
      };
    }
    case "entry": {
      const e = l.entryOf.get(q.entry_id ?? "");
      return { kind, entryId: q.entry_id ?? "", code: e?.code ?? "", title: e?.title ?? "" };
    }
    case "finding":
      return {
        kind,
        findingId: q.finding_id ?? "",
        findingKind: l.findingOf.get(q.finding_id ?? "")?.kind ?? "",
      };
    default: {
      const r = l.relayOf.get(q.relayed_question_id ?? "");
      return {
        kind: "relay",
        questionId: q.relayed_question_id ?? "",
        partyName: r?.party?.name ?? "",
        body: r?.body ?? "",
      };
    }
  }
}

/** The relay states a design office reads of its questions: two dates, nothing else. */
export async function readRelayStates(supabase: Client, projectId: string) {
  const rows = must(await supabase.rpc("pm_relay_states", { p_project_id: projectId }));
  return new Map(
    rows.map((r) => [
      r.question_id,
      { relayedOn: r.relayed_on, answerReceivedOn: r.answer_received_on as string | null },
    ]),
  );
}

/** The register entries waiting for an answer of the project manager, as the caller reads them. */
export async function readWaitingEntries(supabase: Client, projectId: string) {
  const { data, error } = await supabase.rpc("pm_waiting_entries", { p_project_id: projectId });
  // An account that is not one of ours reads none.
  if (error) return new Set<string>();
  return new Set((data ?? []) as string[]);
}
