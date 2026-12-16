import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../database.types";
import { fireSafetyOf, isFireSafety } from "../datasheet/compare.server";
import { emergencyLightingVersion } from "../datasheet/fire-safety";
import { readSources } from "../pairing/read.server";
import { allIn } from "../tags/tags.server";
import { type CampaignFacts, estimateBySubject, type ReportRow } from "./estimate";

type Db = SupabaseClient<Database>;
type Enums = Database["public"]["Enums"];

const refusal = (error: { code?: string }) => ({
  ok: false as const,
  error: error.code === "42501" ? ("forbidden" as const) : ("invalid" as const),
});

/**
 * Draws a campaign. The database draws the seed; only the operator (service role) may give one,
 * and the campaign then records it as given. A missing start is the end of the project's previous
 * campaign, a missing end is now.
 */
export async function createAudit(
  db: Db,
  input: {
    projectId: string;
    periodStart?: string;
    periodEnd?: string;
    seed?: number;
    sizes?: Partial<Record<Enums["audit_stratum"], number>>;
  },
) {
  const { data, error } = await db.rpc("create_sampled_audit", {
    p_project_id: input.projectId,
    ...(input.periodStart && { p_period_start: input.periodStart }),
    ...(input.periodEnd && { p_period_end: input.periodEnd }),
    ...(input.seed !== undefined && { p_seed: input.seed }),
    ...(input.sizes && { p_sizes: input.sizes }),
  });
  return error ? refusal(error) : { ok: true as const, id: data };
}

export async function recordVerdict(db: Db, itemId: string, verdict: Enums["audit_verdict"]) {
  const { error } = await db.rpc("record_sampled_audit_verdict", {
    p_item_id: itemId,
    p_verdict: verdict,
  });
  return error ? refusal(error) : { ok: true as const };
}

/** The counts of a campaign, by subject and stratum (public.sampled_audit_report). */
export async function auditReport(db: Db, auditId: string): Promise<ReportRow[]> {
  const { data, error } = await db.rpc("sampled_audit_report", { p_audit_id: auditId });
  if (error) throw new Error(error.message);
  return data ?? [];
}

/**
 * The report of a campaign restricted to the results of the given trades' work packages (R56):
 * the sample of a trade's measurement (M-CVCD, M-CFO).
 */
export async function auditReportByTrade(
  db: Db,
  auditId: string,
  trades: Database["public"]["Enums"]["trade"][],
): Promise<ReportRow[]> {
  const { data, error } = await db.rpc("sampled_audit_report_by_trade", {
    p_audit_id: auditId,
    p_trades: trades,
  });
  if (error) throw new Error(error.message);
  return data ?? [];
}

const must = <T>(r: { data: T | null; error: { message: string } | null }): T => {
  if (r.error) throw new Error(r.error.message);
  return r.data as T;
};

/**
 * What the report states about the campaign itself: its period, its seed and whether it was
 * given, and the other campaigns of the project whose period overlaps it (the first one counts).
 */
export async function campaignFacts(db: Db, auditId: string): Promise<CampaignFacts> {
  const { data: audit, error } = await db
    .from("sampled_audit")
    .select("seq, project_id, period_start, period_end, seed, seed_given")
    .eq("id", auditId)
    .single();
  if (error) throw new Error(error.message);
  const others = must(
    await db
      .from("sampled_audit")
      .select("seq")
      .eq("project_id", audit.project_id)
      .neq("id", auditId)
      .lt("period_start", audit.period_end)
      .gt("period_end", audit.period_start),
  );
  return {
    periodStart: audit.period_start,
    periodEnd: audit.period_end,
    seed: audit.seed,
    seedGiven: audit.seed_given,
    overlapping: others.length,
    overlappingEarlier: others.filter((o) => o.seq < audit.seq).length,
  };
}

/**
 * The reviewer's screen: the project's campaigns and, for the chosen one (the latest by
 * default), each drawn result as the tool displays it, with its indicative label and latest
 * verdict, and the estimate.
 */
export async function readAudits(db: Db, projectId: string, auditId?: string) {
  const allowed = must(
    await db.rpc("has_role", {
      p_project_id: projectId,
      p_roles: ["administrator", "compliance_officer"],
    }),
  );
  if (!allowed) return { allowed: false as const };
  const audits = must(
    await db
      .from("sampled_audit")
      .select("id, period_start, period_end, seed, created_at")
      .eq("project_id", projectId)
      .order("seq", { ascending: false }),
  );
  const audit = audits.find((a) => a.id === auditId) ?? audits[0];
  if (!audit) return { allowed: true as const, audits, audit: null };

  const items = must(
    await db.from("sampled_audit_item").select("*").eq("audit_id", audit.id).order("drawn_order"),
  );
  const ids = (kind: Enums["result_kind"]) =>
    items.filter((i) => i.result_kind === kind).map((i) => i.result_id);
  const [
    verdicts,
    statuses,
    checks,
    assessments,
    requirements,
    rows,
    intakes,
    datasheetRows,
    interfaces,
    noteItems,
    precedences,
    tagReadings,
    remarkSorts,
    pairings,
    siteDecisions,
  ] = await Promise.all([
    db
      .from("current_sampled_audit_verdict")
      .select("item_id, verdict")
      .in(
        "item_id",
        items.map((i) => i.id),
      ),
    db.from("current_validation").select("kind, key, version, status"),
    db
      .from("displayed_check_result")
      .select("id, check_id, rule, displayed_state, assurance, value_decimal, unit")
      .in("id", ids("check_result")),
    db
      .from("assessment")
      .select("id, comment_id, technical_merit, contract_status, proposed_reply")
      .in("id", ids("assessment")),
    db
      .from("requirement_version")
      .select("id, fragment_id, text, passage, comparator, threshold, unit")
      .in("id", ids("requirement_version")),
    auditReport(db, audit.id),
    db.from("intake_file").select("id, path, kind, kind_label").in("id", ids("intake_file")),
    db
      .from("datasheet_row")
      .select(
        "id, comparison_id, kind, flag, passage, value, unit, requirement_passage, requirement_version(text, passage, quantity_kind, unit)",
      )
      .in("id", ids("datasheet_row")),
    db
      .from("interface_citation")
      .select("version_id, fragment_id, passage, interface_item_version(subject)")
      .in("version_id", ids("interface_item_version")),
    db
      .from("note_item")
      .select("id, quantity, value, unit, passage, fragment_id")
      .in("id", ids("note_item")),
    db
      .from("precedence_decision")
      .select("id, reason_code, applies_version_id, members, precedence_group(subject)")
      .in("id", ids("precedence_decision")),
    db
      .from("tag_reading")
      .select("id, document_id, page_count, occurrence_count, document(file_name)")
      .in("id", ids("tag_reading")),
    db.from("remark_sort").select("id, comment_id, action").in("id", ids("remark_sort")),
    // R142: a passage proposed for a deliverable's passage, read under the auditor's rights.
    db
      .from("pairing_candidate")
      .select("id, fragment_id, source_fragment_id, side, rank")
      .in("id", ids("deliverable_pairing")),
    db
      .from("site_decision_citation")
      .select("version_id, fragment_id, passage, site_decision_version(kind, text)")
      .in("version_id", ids("site_decision_version")),
  ]);
  // A drawn tag reading is reviewed with every tag it recorded, each opening the drawing at its
  // place, so two readings with equal counts are told apart (Codex review of PR 42).
  const occurrences = await allIn(ids("tag_reading"), (chunk, from, to) =>
    db
      .from("tag_occurrence")
      .select("reading_id, tag, page, rect")
      .in("reading_id", chunk)
      .order("page")
      .order("tag")
      .order("id")
      .range(from, to),
  );
  const checkIds = must(checks).map((c) => c.check_id as string);
  const commentIds = [
    ...must(assessments).map((a) => a.comment_id),
    ...must(remarkSorts).map((s) => s.comment_id),
  ];
  // A precedence is reviewed with what it compared (the members as recorded) and what it chose.
  type Member = { version_id: string; applicable: boolean; piece_kind: string };
  const membersOf = (d: { members: unknown }) => (d.members ?? []) as Member[];
  const memberVersions = must(precedences).flatMap((d) => membersOf(d).map((m) => m.version_id));
  const [objects, comments, compared] = await Promise.all([
    db.from("rule_check").select("id, object_label").in("id", checkIds),
    db.from("comment").select("id, original_text").in("id", commentIds),
    db
      .from("requirement_version")
      .select("id, fragment_id, text, passage, comparator, threshold, unit")
      .in("id", memberVersions),
  ]);
  const byId = <T extends { id: string | null }>(list: T[]) =>
    new Map(list.map((x) => [x.id as string, x]));
  const verdictOf = new Map(must(verdicts).map((v) => [v.item_id as string, v.verdict]));
  const validated = new Set(
    must(statuses)
      .filter((s) => s.status === "validated")
      .map((s) => `${s.kind}/${s.key}/${s.version}`),
  );
  const check = byId(must(checks));
  const assessment = byId(must(assessments));
  const requirement = byId(must(requirements));
  const intake = byId(must(intakes));
  const datasheet = byId(must(datasheetRows));
  const proposal = new Map(
    must(interfaces).map((x) => [
      x.version_id,
      {
        subject: x.interface_item_version.subject,
        passage: x.passage,
        fragmentId: x.fragment_id,
      },
    ]),
  );
  // R28: a value within its bound is not shown while not validated, in a fire safety datasheet
  // (a smoke control package, or a fire or smoke damper in any package), as on the screen.
  const comparisons = must(
    await db
      .from("datasheet_comparison")
      .select("id, document_id")
      .in("id", [...new Set(must(datasheetRows).map((d) => d.comparison_id))]),
  );
  const fireSafety = await fireSafetyOf(db, projectId, [
    ...new Set(comparisons.map((c) => c.document_id)),
  ]);
  const smokeComparisons = new Set(
    comparisons.filter((c) => isFireSafety(fireSafety, c.document_id)).map((c) => c.id),
  );
  const object = byId(must(objects));
  const comparedVersion = byId(must(compared));
  const precedence = new Map(
    must(precedences).map((d) => [
      d.id,
      {
        subject: d.precedence_group?.subject ?? null,
        reason: d.reason_code,
        members: membersOf(d).map((m) => {
          const v = comparedVersion.get(m.version_id);
          return {
            applies: m.version_id === d.applies_version_id,
            applicable: m.applicable,
            pieceKind: m.piece_kind,
            // Null when the reviewer does not read that requirement (RLS): the row is still listed.
            text: v?.text ?? null,
            passage: v?.passage ?? null,
            fragmentId: v?.fragment_id ?? null,
            value: v?.comparator && v.threshold ? `${v.threshold} ${v.unit ?? ""}`.trim() : null,
            comparator: v?.comparator ?? null,
          };
        }),
      },
    ]),
  );
  // R19: the item as the model proposed it, its passage opened in the note.
  const noteItem = new Map(
    must(noteItems).map((n) => [
      n.id,
      {
        summary: `${n.quantity}: ${n.value} ${n.unit ?? ""}`.trim(),
        passage: n.passage,
        fragmentId: n.fragment_id,
      },
    ]),
  );
  const comment = byId(must(comments));
  // The model's proposed sort, reviewed with the remark it sorted.
  const remarkSort = new Map(
    must(remarkSorts).map((s) => [
      s.id,
      { comment: comment.get(s.comment_id)?.original_text ?? null, action: s.action },
    ]),
  );
  // R142: the deliverable's passage and the passage proposed for it, each opened at its place.
  const pairingRows = must(pairings);
  const pairingText = await readPassages(db, [...pairingRows.map((p) => p.fragment_id)]);
  const pairingSources = await readSources(
    db,
    pairingRows.map((p) => p.source_fragment_id),
    { changeOrders: "all" },
  );
  const pairing = new Map(
    pairingRows.map((p) => [
      p.id,
      {
        fragmentId: p.fragment_id,
        passage: pairingText.get(p.fragment_id) ?? null,
        side: p.side === "reference" ? ("reference" as const) : ("contract" as const),
        rank: p.rank,
        source: pairingSources.get(p.source_fragment_id) ?? null,
      },
    ]),
  );
  // R141: a site decision as the model proposed it, its passage opened in the minutes.
  const siteDecision = new Map(
    must(siteDecisions).map((x) => [
      x.version_id,
      {
        kind: x.site_decision_version.kind,
        text: x.site_decision_version.text,
        passage: x.passage,
        fragmentId: x.fragment_id,
      },
    ]),
  );
  const tagReading = new Map(
    must(tagReadings).map((r) => [
      r.id,
      {
        documentId: r.document_id,
        fileName: r.document?.file_name ?? null,
        pages: r.page_count,
        occurrences: occurrences
          .filter((o) => o.reading_id === r.id)
          .map((o) => ({ tag: o.tag, page: o.page, rect: o.rect })),
      },
    ]),
  );

  return {
    allowed: true as const,
    audits,
    audit: {
      ...audit,
      subjects: estimateBySubject(rows),
      items: items.map((i) => {
        const c = check.get(i.result_id);
        const a = assessment.get(i.result_id);
        const r = requirement.get(i.result_id);
        const f = intake.get(i.result_id);
        const d = datasheet.get(i.result_id);
        const n = proposal.get(i.result_id);
        return {
          id: i.id,
          order: i.drawn_order,
          kind: i.result_kind,
          subjectKind: i.subject_kind,
          subjectKey: i.subject_key,
          subjectVersion: i.subject_version,
          indicative: !validated.has(`${i.subject_kind}/${i.subject_key}/${i.subject_version}`),
          verdict: verdictOf.get(i.id) ?? null,
          check: c
            ? {
                rule: c.rule as Enums["check_rule"],
                state: c.displayed_state as string,
                assurance: c.assurance,
                value: c.value_decimal ? `${c.value_decimal} ${c.unit ?? ""}`.trim() : null,
                object: object.get(c.check_id as string)?.object_label ?? null,
              }
            : null,
          assessment: a
            ? {
                comment: comment.get(a.comment_id)?.original_text ?? null,
                merit: a.technical_merit,
                status: a.contract_status,
                reply: a.proposed_reply,
              }
            : null,
          requirement: r
            ? {
                text: r.text,
                passage: r.passage,
                fragmentId: r.fragment_id,
                comparator: r.comparator,
                threshold: r.threshold,
                unit: r.unit,
              }
            : null,
          classification: f
            ? { id: f.id, file: f.path, kind: f.kind, kindLabel: f.kind_label }
            : null,
          datasheet: d
            ? {
                flag:
                  d.flag === "within" &&
                  // A fire safety datasheet, or a row paired with an emergency lighting
                  // requirement (maintainer, 2026-12-07), as the datasheet screen reads them.
                  (smokeComparisons.has(d.comparison_id) ||
                    (d.requirement_version !== null &&
                      emergencyLightingVersion(d.requirement_version))) &&
                  // Only the fire safety version of the feature lifts it (review M1).
                  !validated.has(`feature/datasheet_comparison_fire_safety/${i.subject_version}`)
                    ? ("not_shown" as const)
                    : d.flag,
                passage: d.passage,
                value: d.value ? `${d.value} ${d.unit ?? ""}`.trim() : null,
                requirement: d.requirement_passage,
              }
            : null,
          interface: n ?? null,
          noteItem: noteItem.get(i.result_id) ?? null,
          precedence: precedence.get(i.result_id) ?? null,
          tagReading: tagReading.get(i.result_id) ?? null,
          remarkSort: remarkSort.get(i.result_id) ?? null,
          pairing: pairing.get(i.result_id) ?? null,
          siteDecision: siteDecision.get(i.result_id) ?? null,
        };
      }),
    },
  };
}

/** The text of the passages among `ids` the caller reads (a deliverable's, for R142). */
async function readPassages(db: SupabaseClient<Database>, ids: readonly string[]) {
  const text = new Map<string, string>();
  if (ids.length === 0) return text;
  const rows = must(
    await db
      .from("fragment")
      .select("id, text")
      .in("id", [...new Set(ids)]),
  );
  for (const r of rows) text.set(r.id, r.text);
  return text;
}
