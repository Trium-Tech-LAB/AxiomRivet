// R14: the questions a caller reads, with the caller's own session (the policies decide).
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../database.types";
import { must } from "../orders/orders.server";
import { parisToday } from "../register/rank";
import { isOverdue, type QuestionSide, type QuestionStatus, statusOf } from "./state";

type Client = SupabaseClient<Database>;

export type QuestionLink =
  | { kind: "order"; number: number | null }
  | { kind: "entry"; code: string; title: string }
  | { kind: "passage"; fragmentId: string; fileName: string; passage: string };

export type Question = {
  id: string;
  number: number;
  partyId: string;
  partyName: string;
  askedBy: QuestionSide;
  body: string;
  at: string;
  dueOn: string;
  dueSource: "manual";
  link: QuestionLink;
  status: QuestionStatus;
  overdue: boolean;
  answer: { body: string; at: string } | null;
  closedAt: string | null;
};

/**
 * The questions the caller reads on a project, oldest first, numbered in that order. Orders are
 * numbered as the caller's orders screen numbers them (the orders it reads, oldest first).
 */
export async function readQuestions(
  supabase: Client,
  projectId: string,
  today = parisToday(),
): Promise<Question[]> {
  const [questions, events, parties, orders] = await Promise.all([
    supabase
      .from("question")
      .select(
        "id, party_id, asked_by, body, created_at, due_on, due_source, order_id, entry_id, fragment_id, passage",
      )
      .eq("project_id", projectId)
      .order("seq"),
    supabase
      .from("question_event")
      .select("question_id, status, body, created_at")
      .eq("project_id", projectId)
      .order("seq"),
    supabase.from("party").select("id, name").eq("project_id", projectId),
    supabase.from("party_order").select("id").eq("project_id", projectId).order("seq"),
  ]);
  const rows = must(questions);
  const ids = (key: "entry_id" | "fragment_id") => [
    ...new Set(rows.flatMap((q) => (q[key] ? [q[key]] : []))),
  ];
  const [entries, fragments] = await Promise.all([
    ids("entry_id").length
      ? supabase.from("register_entry").select("id, code, title").in("id", ids("entry_id"))
      : { data: [], error: null },
    ids("fragment_id").length
      ? supabase.from("fragment").select("id, document(file_name)").in("id", ids("fragment_id"))
      : { data: [], error: null },
  ]);
  const orderNumber = new Map(must(orders).map((o, i) => [o.id, i + 1]));
  const entryOf = new Map(must(entries).map((e) => [e.id, e]));
  const fileOf = new Map(must(fragments).map((f) => [f.id, f.document?.file_name ?? ""]));
  const nameOf = new Map(must(parties).map((p) => [p.id, p.name ?? ""]));
  return rows.map((q, i) => {
    const mine = must(events).filter((e) => e.question_id === q.id);
    const status = statusOf(mine);
    const answer = mine.find((e) => e.status === "answered");
    const link: QuestionLink = q.order_id
      ? { kind: "order", number: orderNumber.get(q.order_id) ?? null }
      : q.entry_id
        ? {
            kind: "entry",
            code: entryOf.get(q.entry_id)?.code ?? "",
            title: entryOf.get(q.entry_id)?.title ?? "",
          }
        : {
            kind: "passage",
            fragmentId: q.fragment_id ?? "",
            fileName: fileOf.get(q.fragment_id ?? "") ?? "",
            passage: q.passage ?? "",
          };
    return {
      id: q.id,
      number: i + 1,
      partyId: q.party_id,
      partyName: nameOf.get(q.party_id) ?? "",
      askedBy: q.asked_by,
      body: q.body,
      at: q.created_at,
      dueOn: q.due_on,
      dueSource: q.due_source,
      link,
      status,
      overdue: isOverdue(status, q.due_on, today),
      answer: answer ? { body: answer.body ?? "", at: answer.created_at } : null,
      closedAt: mine.find((e) => e.status === "closed")?.created_at ?? null,
    };
  });
}
