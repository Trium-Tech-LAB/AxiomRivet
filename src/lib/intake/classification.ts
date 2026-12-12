import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { isDeploymentAdmin } from "../model-settings/settings.server";
import { requireUser } from "../supabase.server";
import { agreementRow } from "./agreement";
import {
  learningReportUrl,
  prepareLearningReport,
  sendLearningReport,
} from "./learning-report.server";

/** The kinds a naming pattern may give: those the model answers too. */
export const PATTERN_KINDS = [
  "cctp",
  "ccap",
  "dpgf",
  "drawing",
  "schedule",
  "equipment_schedule",
  "technical_note",
  "meeting_minutes",
  "document_list",
] as const;

/**
 * The classification screen of a deployment administrator (R131 to R134): how the kinds proposed
 * at intake fared against the kinds people confirmed, over every project of the deployment, and
 * the naming patterns the corrections suggest. No file name, path or project.
 */
export const getClassificationSettings = createServerFn({ method: "GET" }).handler(async () => {
  const { supabase } = await requireUser();
  if (!(await isDeploymentAdmin(supabase))) return { ok: false as const };
  const [agreement, proposals, patterns, labels, sent] = await Promise.all([
    supabase.rpc("intake_agreement", {}),
    supabase.rpc("classification_pattern_proposals"),
    supabase.rpc("classification_patterns"),
    supabase.rpc("other_label_groups"),
    supabase.rpc("classification_reports_sent"),
  ]);
  for (const r of [agreement, proposals, patterns, labels, sent])
    if (r.error) throw new Error(r.error.message);
  return {
    ok: true as const,
    agreement: (agreement.data ?? []).map(agreementRow),
    proposals: (proposals.data ?? []).map((p) => ({
      position: p.position,
      token: p.token,
      kind: p.kind,
      corrections: p.corrections,
      agreeing: p.agreeing,
      disagreeing: p.disagreeing,
    })),
    otherLabels: (labels.data ?? []).map((g) => ({
      key: g.label_key,
      label: g.label,
      pieces: g.pieces,
      projects: g.projects,
    })),
    // R136: whether the operator set the report's address, and the reports sent from here.
    reportOn: learningReportUrl() !== null,
    reportsSent: (sent.data ?? []).map((r) => ({
      id: r.id,
      sentAt: r.sent_at,
      state: r.state as "received" | "refused" | "unknown" | null,
    })),
    patterns: (patterns.data ?? []).map((p) => ({
      id: p.id,
      position: p.position,
      token: p.token,
      kind: p.kind,
      inForce: p.in_force,
      operatorName: p.operator_name,
      createdAt: p.created_at,
    })),
  };
});

const failure = (code: string | undefined) => ({
  ok: false as const,
  error: code === "AR257" ? ("exists" as const) : ("forbidden" as const),
});

const pattern = z.object({
  position: z.number().int().min(0).max(2),
  token: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9]{2,12}$/)
    .regex(/[A-Z]/),
  kind: z.enum(PATTERN_KINDS),
  operatorName: z.string().trim().min(1).max(200),
});

/** R133: puts a pattern in force, as proposed or edited, under the administrator's name. */
export const validatePattern = createServerFn({ method: "POST" })
  .validator(pattern)
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("validate_classification_pattern", {
      p_position: data.position,
      p_token: data.token,
      p_kind: data.kind,
      p_operator_name: data.operatorName,
    });
    return error ? failure(error.code) : { ok: true as const };
  });

/** R133: refuses a proposed pattern; it is not proposed again for that kind. */
export const refusePattern = createServerFn({ method: "POST" })
  .validator(pattern)
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("refuse_classification_pattern", {
      p_position: data.position,
      p_token: data.token,
      p_kind: data.kind,
      p_operator_name: data.operatorName,
    });
    return error ? failure(error.code) : { ok: true as const };
  });

/** R133: takes a pattern out of force; the proposals it made stay readable. */
export const withdrawPattern = createServerFn({ method: "POST" })
  .validator(z.object({ patternId: z.uuid(), operatorName: z.string().trim().min(1).max(200) }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("withdraw_classification_pattern", {
      p_pattern_id: data.patternId,
      p_operator_name: data.operatorName,
    });
    return error ? failure(error.code) : { ok: true as const };
  });

/** R136: the report as it would leave now, for the administrator to read before sending it. */
export const prepareReport = createServerFn({ method: "POST" }).handler(async () => {
  const { supabase } = await requireUser();
  return prepareLearningReport(supabase);
});

/** R136: sends the report the administrator read; recorded before it leaves. */
export const sendReport = createServerFn({ method: "POST" })
  .validator((data: { report: unknown }) => data)
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    return sendLearningReport(supabase, data.report);
  });
