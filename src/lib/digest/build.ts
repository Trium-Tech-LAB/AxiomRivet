// R42 (step 51 item 3 of docs/PLAN-v3.md): the daily digest of one person. Only numbers leave the
// steering view: a project section is built from the lengths of its lists and the number of its
// alerts per kind, so no label, remark, passage, code or file name can reach the e-mail. The text
// is made of catalog strings, numbers, a date and links built from the public URL, uuids and
// enum keys.

import { type Locale, translate, translatePlural } from "../../i18n";
import {
  ALERTS,
  type AlertKind,
  FIGURES,
  type Figure,
  groupOf,
  type SteeringInput,
  steeringAlerts,
  steeringLists,
} from "../steering/build";

export type DigestProject = {
  projectId: string;
  dueSoonDays: number;
  figures: Record<Figure, number>;
  alerts: Record<AlertKind, number>;
};

/** The numbers of one project, as the person's steering view counts them (totals). */
export function digestProject(projectId: string, input: SteeringInput): DigestProject {
  const lists = steeringLists(input);
  const alerts = steeringAlerts(input);
  return {
    projectId,
    dueSoonDays: input.dueSoonDays,
    figures: Object.fromEntries(FIGURES.map((f) => [f, lists[f].length])) as Record<Figure, number>,
    alerts: Object.fromEntries(
      ALERTS.map((k) => [k, alerts.filter((a) => a.alert === k).length]),
    ) as Record<AlertKind, number>,
  };
}

/**
 * A project is in the digest when something needs attention: an alert, a remark due soon, a
 * question to the project manager overdue (R94), a supply to order soon (R98) or an overdue
 * snag of the handover (R104).
 * A project where nothing moves sends nothing, rather than the same figures every morning.
 */
export const needsAttention = (p: DigestProject) =>
  ALERTS.some((k) => p.alerts[k] > 0) ||
  p.figures.remarks_due_soon > 0 ||
  p.figures.pm_questions_overdue > 0 ||
  p.figures.supplies_to_order_soon > 0 ||
  p.figures.snags_overdue > 0;

/** The figures listed under a project: the non-zero ones, in the view's order. */
const shownFigures = (p: DigestProject) => FIGURES.filter((f) => p.figures[f] > 0);

export function renderDigest(
  locale: Locale,
  projects: DigestProject[],
  day: string,
  publicUrl: string,
): { subject: string; text: string } {
  const t = (key: Parameters<typeof translate>[1], vars?: Record<string, string | number>) =>
    translate(locale, key, vars);
  const date = new Intl.DateTimeFormat(locale, { dateStyle: "long", timeZone: "UTC" }).format(
    new Date(`${day}T00:00:00Z`),
  );
  const steering = (p: DigestProject) => `${publicUrl}/projects/${p.projectId}/steering`;
  const label = (p: DigestProject, f: Figure) =>
    f === "remarks_due_soon"
      ? translatePlural(locale, "steering.dueSoon", p.dueSoonDays)
      : f === "supplies_to_order_soon"
        ? translatePlural(locale, "supplies.lists.to_order_soon_days", p.dueSoonDays)
        : t(`steering.figures.${f}` as `steering.figures.${Exclude<Figure, "remarks_due_soon">}`);
  const group = (f: Figure) => t(`steering.groups.${groupOf(f)}`);
  const sections = projects.map((p, i) => {
    const lines = [
      t("mail.digest.project", { n: i + 1, total: projects.length, link: steering(p) }),
    ];
    const alerts = ALERTS.filter((k) => p.alerts[k] > 0);
    if (alerts.length > 0) {
      lines.push("", t("mail.digest.alerts", { link: `${steering(p)}#steering-alerts` }));
      for (const k of alerts)
        lines.push(
          t("mail.digest.line", { label: t(`steering.alerts.kinds.${k}`), count: p.alerts[k] }),
        );
    }
    const figures = shownFigures(p);
    if (figures.length > 0) {
      lines.push("", t("mail.digest.figures"));
      for (const f of figures)
        lines.push(
          t("mail.digest.figure", {
            group: group(f),
            label: label(p, f),
            count: p.figures[f],
            link: `${steering(p)}?figure=${f}&wp=all`,
          }),
        );
    }
    return lines.join("\n");
  });
  return {
    subject: t("mail.digest.subject", { date }),
    text: [
      t("mail.digest.intro", { date }),
      ...sections,
      t("mail.digest.footer", { link: `${publicUrl}/settings/notifications` }),
    ].join("\n\n"),
  };
}
