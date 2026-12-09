import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { Database } from "../database.types";
import { heldPassage, readFragments } from "../reference/held";
import { requireUser } from "../supabase.server";

type PieceKind = Database["public"]["Enums"]["piece_kind"];

/** Why the database chose (`rule`), or why it left the choice to a person (R18). */
export const RULE_REASONS = [
  "more_demanding",
  "equal_values",
  "only_applicable",
  "higher_rank",
] as const;
export const HUMAN_REASONS = [
  "none_applicable",
  "no_precedence_order",
  "edition_not_in_force",
  "edition_changed",
  "not_quantified",
  "different_quantity",
  "different_direction",
  "different_unit",
  "different_tolerance",
] as const;
export type PrecedenceReason = (typeof RULE_REASONS)[number] | (typeof HUMAN_REASONS)[number];

type Compared = {
  requirement_id: string;
  version_id: string | null;
  piece_kind: string;
  applicable: boolean;
  citing_fragment_id: string | null;
};

/** Whether a decision was recorded on the members as the database compares them now. */
export function sameMembers(recorded: Compared[], now: Compared[]): boolean {
  const key = (m: Compared) =>
    [m.requirement_id, m.version_id, m.piece_kind, m.applicable, m.citing_fragment_id].join("|");
  const a = recorded.map(key).sort();
  const b = now.map(key).sort();
  return a.length === b.length && a.every((k, i) => k === b[i]);
}

/**
 * The precedence groups of a project: each member's value and source beside the others', whether
 * it applies at all, what the database proposes and the latest decision recorded, with its author
 * and date. Read by accounts that read every work package (the database returns nothing else).
 */
export const listPrecedence = createServerFn({ method: "GET" })
  .validator(z.object({ projectId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const [groups, decisions, requirements, versions, documents, members, editions] =
      await Promise.all([
        supabase
          .from("precedence_group")
          .select("id, subject, created_at, precedence_member(requirement_id)")
          .eq("project_id", data.projectId)
          .order("seq"),
        supabase
          .from("precedence_decision")
          .select("*")
          .eq("project_id", data.projectId)
          .order("seq", { ascending: false }),
        supabase
          .from("requirement")
          .select("id, fragment_id, fragment(document_id), reference_clause(clause, document_id)")
          .eq("project_id", data.projectId),
        // The decision that applies (R35): a change order in force replaces the signed value.
        supabase
          .from("requirement_decision")
          .select(
            "id, requirement_id, status, version, text, passage, fragment_id, quantity_kind, comparator, threshold, unit, tolerance",
          )
          .eq("project_id", data.projectId),
        supabase
          .from("document")
          .select("id, phase, piece_kind, piece_kind_label, reference_code, edition_on")
          .eq("project_id", data.projectId)
          .in("phase", ["contract", "change_order", "reference"]),
        supabase.rpc("project_members", { p_project_id: data.projectId }),
        supabase.rpc("edition_proposal", { p_project_id: data.projectId }),
      ]);
    for (const r of [groups, decisions, requirements, versions, documents, members, editions])
      if (r.error) throw new Error(r.error.message);
    const proposals = new Map(
      await Promise.all(
        (groups.data ?? []).map(async (g) => {
          const p = await supabase.rpc("precedence_proposal", { p_group_id: g.id });
          if (p.error) throw new Error(p.error.message);
          return [g.id, p.data] as const;
        }),
      ),
    );
    const allRequirements = requirements.data ?? [];
    const read = await readFragments(supabase, [
      ...allRequirements.map((r) => r.fragment_id),
      ...(versions.data ?? []).map((v) => v.fragment_id as string | null),
      ...[...proposals.values()].flat().map((p) => p.citing_fragment_id),
    ]);
    const documentOf = new Map((documents.data ?? []).map((d) => [d.id, d]));
    const versionOf = new Map((versions.data ?? []).map((v) => [v.requirement_id as string, v]));
    const emailOf = new Map((members.data ?? []).map((m) => [m.user_id, m.email]));
    // The edition of each reference a person recorded (R36), if any.
    const recordedEdition = new Map(
      (editions.data ?? []).map((e) => [e.reference_code, e.recorded_document_id]),
    );

    /** A requirement as shown: its current version, value and source. */
    const shown = (requirementId: string, documentId: string | null) => {
      const r = allRequirements.find((x) => x.id === requirementId);
      const v = versionOf.get(requirementId);
      const document = documentId ? documentOf.get(documentId) : undefined;
      return {
        requirementId,
        status: (v?.status ?? null) as "proposed" | "validated" | "rejected" | "withdrawn" | null,
        version: v?.version ?? null,
        text: v?.text ?? null,
        quantity:
          v?.quantity_kind && v.comparator && v.threshold && v.unit
            ? {
                kind: v.quantity_kind,
                comparator: v.comparator,
                threshold: v.threshold,
                unit: v.unit,
                tolerance: v.tolerance,
              }
            : null,
        // A passage only where R17 lets this caller read it.
        passage: v ? heldPassage(read, v.fragment_id as string | null, v.passage) : null,
        // The viewer opens it under the same rules (read.server.ts checks R17 again).
        fragmentId: (v?.fragment_id as string | null | undefined) ?? null,
        source: {
          phase: document?.phase ?? null,
          kind: (document?.piece_kind ?? null) as PieceKind | null,
          kindLabel: document?.piece_kind_label ?? null,
          reference: document?.reference_code ?? null,
          editionOn: document?.edition_on ?? null,
          // Whether a person recorded the edition of this reference, and if it is this one.
          edition:
            document?.phase === "reference" && document.reference_code
              ? recordedEdition.get(document.reference_code)
                ? recordedEdition.get(document.reference_code) === document.id
                  ? ("recorded" as const)
                  : ("other" as const)
                : ("notRecorded" as const)
              : null,
          clause: r?.reference_clause?.clause ?? null,
          // The article of the passage that applies: a change order's, once it amended the value.
          article:
            (v?.fragment_id ? read.get(v.fragment_id as string)?.article : null) ??
            (r?.fragment_id ? (read.get(r.fragment_id)?.article ?? null) : null),
        },
      };
    };

    return {
      groups: (groups.data ?? []).map((g) => {
        const proposal = proposals.get(g.id) ?? [];
        const latest = (decisions.data ?? []).find((d) => d.group_id === g.id);
        const ruled = proposal.find((p) => p.applies)?.requirement_id ?? null;
        return {
          id: g.id,
          subject: g.subject,
          createdAt: g.created_at,
          reason: (proposal[0]?.reason_code ?? "none_applicable") as PrecedenceReason,
          ruled,
          members: proposal.map((p) => ({
            ...shown(p.requirement_id, p.document_id),
            applicable: p.applicable,
            applies: p.applies,
            citedBy: p.citing_fragment_id
              ? {
                  kind: (read.get(p.citing_fragment_id)?.pieceKind ?? null) as PieceKind | null,
                  article: read.get(p.citing_fragment_id)?.article ?? null,
                }
              : null,
          })),
          decision: latest
            ? {
                id: latest.id,
                appliesRequirementId: latest.applies_requirement_id,
                basis: latest.basis,
                reasonCode: latest.reason_code as PrecedenceReason,
                reason: latest.reason,
                decidedBy: emailOf.get(latest.decided_by) ?? null,
                decidedAt: latest.decided_at,
                // The members, a citation, the reason or the rule's choice changed since.
                stale:
                  !sameMembers(latest.members as Compared[], proposal) ||
                  latest.reason_code !== (proposal[0]?.reason_code ?? "none_applicable") ||
                  (latest.basis === "rule" && latest.applies_requirement_id !== ruled),
              }
            : null,
        };
      }),
      // What a person may group: the validated requirements of the contract and reference texts.
      candidates: allRequirements
        .filter((r) => versionOf.get(r.id)?.status === "validated")
        .map((r) => {
          // A contract requirement amended by a change order in force is shown from that piece.
          const v = versionOf.get(r.id)?.fragment_id as string | null | undefined;
          const amended = v && v !== r.fragment_id ? read.get(v)?.documentId : undefined;
          return shown(
            r.id,
            amended ?? r.fragment?.document_id ?? r.reference_clause?.document_id ?? null,
          );
        })
        .filter((c) => c.source.kind !== null),
    };
  });

export const createPrecedenceGroup = createServerFn({ method: "POST" })
  .validator(
    z.object({
      projectId: z.uuid(),
      subject: z.string().trim().min(1).max(500),
      requirementIds: z.array(z.uuid()).min(2).max(20),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("create_precedence_group", {
      p_project_id: data.projectId,
      p_subject: data.subject,
      p_requirement_ids: data.requirementIds,
    });
    if (error?.code === "42501") return { ok: false as const, error: "forbidden" as const };
    if (error?.code === "23514" || error?.code === "22023")
      return { ok: false as const, error: "invalidGroup" as const };
    if (error) throw new Error(error.message);
    return { ok: true as const };
  });

export const recordPrecedence = createServerFn({ method: "POST" })
  .validator(
    z.object({
      groupId: z.uuid(),
      // Both null: the rule's choice. Otherwise the person's choice and their reason.
      requirementId: z.uuid().nullable(),
      reason: z.string().trim().min(1).max(2000).nullable(),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("record_precedence", {
      p_group_id: data.groupId,
      ...(data.requirementId && { p_requirement_id: data.requirementId }),
      ...(data.reason && { p_reason: data.reason }),
    });
    if (error?.code === "42501") return { ok: false as const, error: "forbidden" as const };
    if (error?.code === "23514") return { ok: false as const, error: "refused" as const };
    if (error) throw new Error(error.message);
    return { ok: true as const };
  });
