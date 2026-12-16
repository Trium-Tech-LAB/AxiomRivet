// R141: the register of site decisions as the caller reads it, read under the caller's policies
// (an external account reads none; a limited account reads the decisions of minutes it reads).
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../database.types";
import { packagesOf } from "../interfaces/propose.server";
import { all, allIn } from "../tags/tags.server";
import { featureIndicative, validatedFeatures } from "../validation/features";
import { proposalBacklog } from "./propose.server";

type Client = SupabaseClient<Database>;

export type SiteDecisionKind = Database["public"]["Enums"]["site_decision_kind"];
export type SiteDecisionReview = Database["public"]["Enums"]["site_decision_review"];
export type SiteDecisionState = Database["public"]["Enums"]["site_decision_state"];

export type SiteDecisionCitation = { id: string; fragmentId: string; passage: string };

export type SiteDecision = {
  id: string;
  versionId: string;
  review: SiteDecisionReview;
  origin: "llm" | "human";
  /** A model's proposal while the feature is not validated: labelled "not validated". */
  indicative: boolean;
  kind: SiteDecisionKind;
  text: string;
  workPackageId: string | null;
  /** The person who recorded this version; null for a model's proposal or a former member. */
  decidedBy: string | null;
  decidedAt: string;
  minutes: {
    id: string;
    fileName: string;
    meetingOn: string;
    meetingNumber: string | null;
  };
  citations: SiteDecisionCitation[];
  due: string | null;
  status: { status: SiteDecisionState; reason: string | null } | null;
};

export async function readSiteDecisions(supabase: Client, projectId: string) {
  const [packages, validated, members, backlog] = await Promise.all([
    packagesOf(supabase, projectId),
    validatedFeatures(supabase),
    supabase.rpc("project_members", { p_project_id: projectId }),
    proposalBacklog(supabase, projectId),
  ]);
  if (members.error) throw new Error(members.error.message);
  const email = new Map((members.data ?? []).map((m) => [m.user_id, m.email]));

  const [versions, items, minutes] = await Promise.all([
    all((from, to) =>
      supabase
        .from("site_decision_current")
        .select("*")
        .eq("project_id", projectId)
        .order("item_id")
        .range(from, to),
    ),
    all((from, to) =>
      supabase
        .from("site_decision")
        .select("id, document_id")
        .eq("project_id", projectId)
        .order("id")
        .range(from, to),
    ),
    // Dated minutes the caller reads: where a decision is recorded by hand.
    all((from, to) =>
      supabase
        .from("document")
        .select("id, file_name, meeting_on, meeting_number")
        .eq("project_id", projectId)
        .eq("type", "site_minutes")
        .not("meeting_on", "is", null)
        .order("meeting_on", { ascending: false })
        .order("id")
        .range(from, to),
    ),
  ]);
  const itemIds = versions.map((v) => v.item_id as string);
  const versionIds = versions.map((v) => v.id as string);
  const [citations, dues, statuses] = await Promise.all([
    allIn(versionIds, (chunk, from, to) =>
      supabase
        .from("site_decision_citation")
        .select("id, version_id, fragment_id, passage")
        .in("version_id", chunk)
        .order("id")
        .range(from, to),
    ),
    allIn(itemIds, (chunk, from, to) =>
      supabase
        .from("site_decision_due_current")
        .select("item_id, due_on")
        .in("item_id", chunk)
        .order("item_id")
        .range(from, to),
    ),
    allIn(itemIds, (chunk, from, to) =>
      supabase
        .from("site_decision_status_current")
        .select("item_id, status, reason")
        .in("item_id", chunk)
        .order("item_id")
        .range(from, to),
    ),
  ]);
  const documentOf = new Map(items.map((i) => [i.id, i.document_id]));
  const minutesOf = new Map(minutes.map((m) => [m.id, m]));
  const citationsOf = new Map<string, SiteDecisionCitation[]>();
  for (const c of citations)
    citationsOf.set(c.version_id, [
      ...(citationsOf.get(c.version_id) ?? []),
      { id: c.id, fragmentId: c.fragment_id, passage: c.passage },
    ]);
  const dueOf = new Map(dues.map((d) => [d.item_id as string, d.due_on]));
  const statusOf = new Map(statuses.map((s) => [s.item_id as string, s]));

  const decisions: SiteDecision[] = versions.flatMap((v) => {
    const doc = minutesOf.get(documentOf.get(v.item_id as string) ?? "");
    // A decision is read with its minutes, or not at all (the policies already say so).
    if (!doc?.meeting_on) return [];
    const status = statusOf.get(v.item_id as string);
    return [
      {
        id: v.item_id as string,
        versionId: v.id as string,
        review: v.review as SiteDecisionReview,
        origin: v.origin as "llm" | "human",
        indicative:
          v.origin === "llm" &&
          featureIndicative(validated, "site_decision_proposal", v.prompt_version as string | null),
        kind: v.kind as SiteDecisionKind,
        text: v.text as string,
        workPackageId: v.work_package_id,
        decidedBy: v.origin === "human" ? (email.get(v.decided_by as string) ?? null) : null,
        decidedAt: v.decided_at as string,
        minutes: {
          id: doc.id,
          fileName: doc.file_name,
          meetingOn: doc.meeting_on,
          meetingNumber: doc.meeting_number,
        },
        citations: citationsOf.get(v.id as string) ?? [],
        due: dueOf.get(v.item_id as string) ?? null,
        status: status
          ? { status: status.status as SiteDecisionState, reason: status.reason }
          : null,
      },
    ];
  });
  // Latest meeting first, then the order the decisions were recorded in.
  decisions.sort(
    (a, b) =>
      b.minutes.meetingOn.localeCompare(a.minutes.meetingOn) ||
      a.decidedAt.localeCompare(b.decidedAt) ||
      a.id.localeCompare(b.id),
  );

  return {
    packages: packages.map(({ id, code, name }) => ({ id, code, name })),
    minutes: minutes.map((m) => ({
      id: m.id,
      fileName: m.file_name,
      meetingOn: m.meeting_on as string,
      meetingNumber: m.meeting_number,
    })),
    decisions,
    backlog,
  };
}

export type SiteDecisionRegister = Awaited<ReturnType<typeof readSiteDecisions>>;
