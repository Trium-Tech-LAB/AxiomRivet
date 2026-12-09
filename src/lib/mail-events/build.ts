import { type Locale, translate, translatePlural } from "../../i18n";

// R97: the text of an event e-mail. Made only of catalog strings, a kind, a count and links built
// from the public address and identifiers: never a title, a code, a label, a name, a passage or a
// file name (the rule of R42). The function takes nothing else, so it cannot put anything else in.

export const MAIL_EVENT_KINDS = [
  "order_sent",
  "index_returned",
  "rework_sent",
  "question_asked",
  "question_answered",
  "question_closed",
  "index_deposited",
  "order_acknowledged",
  "clause_decided",
  "party_question_asked",
  "party_question_answered",
] as const;

/** The enum `mail_event_kind` of the database, in this order. */
export type MailEventKind = (typeof MAIL_EVENT_KINDS)[number];

/** The kinds an office's member receives, and those our side receives. */
export const OFFICE_KINDS: readonly MailEventKind[] = MAIL_EVENT_KINDS.slice(0, 6);
export const OUR_KINDS: readonly MailEventKind[] = MAIL_EVENT_KINDS.slice(6);

/** The screen an event of a kind is seen on. */
export function screenOf(kind: MailEventKind): "office" | "questions" | "register" | "orders" {
  switch (kind) {
    case "order_sent":
    case "index_returned":
    case "rework_sent":
      return "office";
    case "question_asked":
    case "question_answered":
    case "question_closed":
    case "party_question_asked":
    case "party_question_answered":
      return "questions";
    case "index_deposited":
      return "register";
    case "order_acknowledged":
    case "clause_decided":
      return "orders";
  }
}

/** The events of one project for one person: a count per kind. */
export type MailProject = { projectId: string; counts: Partial<Record<MailEventKind, number>> };

export function renderEventMail(locale: Locale, projects: MailProject[], publicUrl: string) {
  let total = 0;
  for (const p of projects) for (const kind of MAIL_EVENT_KINDS) total += p.counts[kind] ?? 0;
  const sections = projects.map((p, i) => {
    const lines = [translate(locale, "mail.events.project", { n: i + 1, total: projects.length })];
    for (const kind of MAIL_EVENT_KINDS) {
      const count = p.counts[kind] ?? 0;
      if (count === 0) continue;
      lines.push(
        translate(locale, "mail.events.line", {
          label: translate(locale, `mail.events.kinds.${kind}`),
          count,
          link: `${publicUrl}/projects/${p.projectId}/${screenOf(kind)}`,
        }),
      );
    }
    return lines.join("\n");
  });
  return {
    subject: translatePlural(locale, "mail.events.subject", total),
    text: [
      translatePlural(locale, "mail.events.intro", total),
      ...sections,
      translate(locale, "mail.events.footer", { link: `${publicUrl}/settings/notifications` }),
    ].join("\n\n"),
  };
}
