import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { must } from "../orders/orders.server";
import { readRelayStates } from "../pm-questions/pm-questions.server";
import { PM_ACTOR_ROLES } from "../pm-questions/state";
import { requireUser } from "../supabase.server";
import { readQuestions } from "./questions.server";
import { countQuestions, QUESTION_FILTERS, type QuestionSide } from "./state";

// R14: traced questions between us and a design office, asked from either side, linked to an
// order, a deliverable or a passage cited from a piece (raised from the search screen). Read with
// the caller's own session; the database decides who asks, answers and closes.

/** A database refusal, as a code the screen translates. */
export function questionRefusal(code: string | undefined) {
  switch (code) {
    case "42501":
      return "forbidden" as const;
    case "AR030":
      return "partyRule" as const;
    case "AR031":
      return "notRead" as const;
    case "23514":
      return "notSubstring" as const;
    case "AR060":
      return "questionRule" as const;
    default:
      return "invalid" as const;
  }
}
export type QuestionRefusal = ReturnType<typeof questionRefusal>;
const outcome = (error: { code?: string } | null) =>
  error ? { ok: false as const, error: questionRefusal(error.code) } : { ok: true as const };

export const questionsSearch = z.object({
  party: z.uuid().optional(),
  state: z.enum(QUESTION_FILTERS).optional(),
  // A passage raised from the search screen: the fragment it is cited from.
  fragment: z.uuid().optional(),
});

/** The questions, the caller's side, and what a new question may link to, per party. */
export const getQuestions = createServerFn({ method: "GET" })
  .validator(z.object({ projectId: z.uuid(), fragment: z.uuid().optional() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const p = { p_project_id: data.projectId };
    const [questions, level, roles, myParty, parties, orders, assigned, entries, fragment, relays] =
      await Promise.all([
        readQuestions(supabase, data.projectId),
        supabase.rpc("access_level", p),
        supabase.rpc("my_roles", p),
        supabase.rpc("my_party", p),
        supabase
          .from("party")
          .select("id, name")
          .eq("project_id", data.projectId)
          .neq("kind", "internal")
          .order("created_at"),
        supabase
          .from("party_order")
          .select("id, party_id")
          .eq("project_id", data.projectId)
          .order("seq"),
        supabase
          .from("register_entry_party")
          .select("entry_id, party_id")
          .eq("project_id", data.projectId)
          .order("seq"),
        supabase
          .from("register_entry")
          .select("id, code, title")
          .eq("project_id", data.projectId)
          .order("code"),
        data.fragment
          ? supabase
              .from("fragment")
              .select("id, text, document(file_name)")
              .eq("id", data.fragment)
              .maybeSingle()
          : { data: null, error: null },
        // R94: the two dates a relay shows, on both sides; nothing else of it.
        readRelayStates(supabase, data.projectId),
      ]);
    // The database decides; this only hides the forms from those it would refuse.
    const side: QuestionSide | null =
      level.data === "external"
        ? "party"
        : level.data === "full" && must(roles).length > 0
          ? "contractor"
          : null;
    const visible = must(parties).map((y) => ({ id: y.id, name: y.name ?? "" }));
    // The latest assignment of each entry wins; on the party's side, every entry it reads is its.
    const producer = new Map(must(assigned).map((a) => [a.entry_id, a.party_id]));
    return {
      side,
      parties: side === "party" ? visible.filter((y) => y.id === myParty.data) : visible,
      orders: must(orders).map((o, i) => ({ id: o.id, partyId: o.party_id, number: i + 1 })),
      entries: must(entries).flatMap((e) => {
        const partyId = side === "party" ? myParty.data : producer.get(e.id);
        return partyId ? [{ id: e.id, partyId, label: `${e.code} ${e.title}` }] : [];
      }),
      fragment: fragment.data
        ? {
            id: fragment.data.id,
            text: fragment.data.text,
            fileName: fragment.data.document?.file_name ?? "",
          }
        : null,
      questions,
      relays: Object.fromEntries(relays),
      // A relay source is read by full accounts with a role that raises a question (R94).
      canRelay: side === "contractor" && must(roles).some((r) => PM_ACTOR_ROLES.includes(r)),
    };
  });

/**
 * Open and overdue questions per party, as the questions screen lists them; null for an account
 * that reads no question (limited to some work packages), so that no zero is shown in their place.
 */
export const getQuestionCounts = createServerFn({ method: "GET" })
  .validator(z.object({ projectId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const [level, questions] = await Promise.all([
      supabase.rpc("access_level", { p_project_id: data.projectId }),
      readQuestions(supabase, data.projectId),
    ]);
    return level.data === "full" || level.data === "external" ? countQuestions(questions) : null;
  });

export const askQuestionFn = createServerFn({ method: "POST" })
  .validator(
    z.object({
      partyId: z.uuid(),
      body: z.string().trim().min(1).max(8000),
      dueOn: z.iso.date(),
      link: z.discriminatedUnion("kind", [
        z.object({ kind: z.literal("order"), id: z.uuid() }),
        z.object({ kind: z.literal("entry"), id: z.uuid() }),
        z.object({
          kind: z.literal("passage"),
          id: z.uuid(),
          passage: z.string().min(1).max(20000),
        }),
      ]),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { link } = data;
    const { error } = await supabase.rpc("ask_question", {
      p_party_id: data.partyId,
      p_body: data.body,
      p_due_on: data.dueOn,
      p_order_id: link.kind === "order" ? link.id : undefined,
      p_entry_id: link.kind === "entry" ? link.id : undefined,
      p_fragment_id: link.kind === "passage" ? link.id : undefined,
      // Fragments are stored NFC: the cited passage compares byte for byte with them.
      p_passage: link.kind === "passage" ? link.passage.normalize("NFC") : undefined,
    });
    return outcome(error);
  });

export const answerQuestionFn = createServerFn({ method: "POST" })
  .validator(z.object({ questionId: z.uuid(), body: z.string().trim().min(1).max(8000) }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("answer_question", {
      p_question_id: data.questionId,
      p_body: data.body,
    });
    return outcome(error);
  });

export const closeQuestionFn = createServerFn({ method: "POST" })
  .validator(z.object({ questionId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("close_question", { p_question_id: data.questionId });
    return outcome(error);
  });
