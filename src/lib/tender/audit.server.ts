// R89b: the sampled audit of the tender file's findings (R5b, evals/AUDIT.md), read and written
// under the caller's own session. Its campaigns live in tables of the tender file: the audit of
// R5b never holds one of these findings, and the server's own key reads none of this.
import type { Database } from "../database.types";
import { estimateBySubject, type ReportRow } from "../sampled-audit/estimate";
import { validatedFeatures } from "../validation/features";
import { allIn, type Client } from "./reading.server";
import type { Detail } from "./register";
import { withSources } from "./register.server";

export type TenderAuditVerdict = Database["public"]["Enums"]["audit_verdict"];

const refusal = (error: { code?: string }) => ({
  ok: false as const,
  error: error.code === "42501" ? ("forbidden" as const) : ("invalid" as const),
});

const fail = (what: string, error: { code?: string } | null) => {
  if (error) throw new Error(`${what}: ${error.code ?? "read"}`);
};

/**
 * Draws a campaign. The database draws the seed and nobody gives one. A missing start is the end
 * of the project's previous campaign of the tender file.
 */
export async function createTenderAudit(
  supabase: Client,
  input: { projectId: string; periodStart?: string; periodEnd?: string },
) {
  const { data, error } = await supabase.rpc("create_tender_sampled_audit", {
    p_project_id: input.projectId,
    ...(input.periodStart && { p_period_start: input.periodStart }),
    ...(input.periodEnd && { p_period_end: input.periodEnd }),
  });
  return error ? refusal(error) : { ok: true as const, id: data };
}

export async function recordTenderVerdict(
  supabase: Client,
  itemId: string,
  verdict: TenderAuditVerdict,
) {
  const { error } = await supabase.rpc("record_tender_sampled_audit_verdict", {
    p_item_id: itemId,
    p_verdict: verdict,
  });
  return error ? refusal(error) : { ok: true as const };
}

/**
 * The reviewer's screen: the campaigns of the tender file and, for the chosen one (the latest by
 * default), each drawn finding as the register shows it, with both sides, its latest verdict,
 * and the counts per pass and stratum.
 */
export async function readTenderAudits(supabase: Client, projectId: string, auditId?: string) {
  const allowed = await supabase.rpc("audits_tender", { p_project_id: projectId });
  if (allowed.error || allowed.data !== true) return { allowed: false as const };
  const audits = await supabase
    .from("tender_sampled_audit")
    .select("id, period_start, period_end, seed, created_at")
    .eq("project_id", projectId)
    .order("seq", { ascending: false });
  fail("tender_sampled_audit", audits.error);
  const campaigns = audits.data ?? [];
  const audit = campaigns.find((a) => a.id === auditId) ?? campaigns[0];
  if (!audit) return { allowed: true as const, audits: campaigns, audit: null };

  const drawn = await supabase
    .from("tender_sampled_audit_item")
    .select("id, finding_id, subject_key, subject_version, stratum, drawn_order")
    .eq("audit_id", audit.id)
    .order("drawn_order");
  fail("tender_sampled_audit_item", drawn.error);
  const items = drawn.data ?? [];
  const [verdicts, report, findings, validated] = await Promise.all([
    allIn(
      items.map((i) => i.id),
      (chunk, from, to) =>
        supabase
          .from("tender_sampled_audit_verdict")
          .select("item_id, verdict, seq")
          .in("item_id", chunk)
          .order("seq")
          .range(from, to),
    ),
    supabase.rpc("tender_sampled_audit_report", { p_audit_id: audit.id }),
    allIn(
      items.map((i) => i.finding_id),
      (chunk, from, to) =>
        supabase
          .from("tender_finding")
          .select("id, pass, kind, informative, detail")
          .in("id", chunk)
          .order("id")
          .range(from, to),
    ),
    validatedFeatures(supabase),
  ]);
  fail("tender_sampled_audit_report", report.error);
  // Rows come in order: the last verdict of an item is its verdict.
  const verdictOf = new Map(verdicts.map((v) => [v.item_id, v.verdict]));
  const finding = new Map(
    (
      await withSources(
        supabase,
        projectId,
        findings.map((f) => ({ ...f, detail: (f.detail ?? {}) as Detail })),
      )
    ).map((f) => [f.id, f]),
  );
  return {
    allowed: true as const,
    audits: campaigns,
    audit: {
      ...audit,
      subjects: estimateBySubject((report.data ?? []) as ReportRow[]),
      items: items.flatMap((i) => {
        const f = finding.get(i.finding_id);
        if (!f) return [];
        return [
          {
            id: i.id,
            order: i.drawn_order,
            subjectKey: i.subject_key,
            subjectVersion: i.subject_version,
            stratum: i.stratum,
            // "Not validated, indicative result" until a person validates the pass (R5a).
            indicative: !validated.has(`${i.subject_key}/${i.subject_version}`),
            verdict: verdictOf.get(i.id) ?? null,
            finding: f,
          },
        ];
      }),
    },
  };
}
