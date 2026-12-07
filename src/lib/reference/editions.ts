import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { Database } from "../database.types";
import { requireUser } from "../supabase.server";

type PieceKind = Database["public"]["Enums"]["piece_kind"];

/** Why the database proposes an edition, or why it proposes none (R36, step 67). */
export const EDITION_BASES = ["cited_piece_date", "in_force_today", "not_cited", "human"] as const;
export type EditionBasis = (typeof EDITION_BASES)[number];

/**
 * The editions of each reference of a project: what the database proposes and on what basis,
 * what a person recorded, and every edition held, to choose another one. Read by accounts that
 * read every work package (the database returns nothing to others).
 */
export const listEditions = createServerFn({ method: "GET" })
  .validator(z.object({ projectId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const [proposals, documents, recorded] = await Promise.all([
      supabase.rpc("edition_proposal", { p_project_id: data.projectId }),
      supabase
        .from("document")
        .select("id, file_name, phase, piece_kind, piece_kind_label, reference_code, edition_on")
        .eq("project_id", data.projectId)
        .in("phase", ["contract", "change_order", "reference"]),
      supabase
        .from("reference_edition")
        .select("id, basis, reason, decided_at")
        .eq("project_id", data.projectId),
    ]);
    for (const r of [proposals, documents, recorded]) if (r.error) throw new Error(r.error.message);
    const documentOf = new Map((documents.data ?? []).map((d) => [d.id, d]));
    const recordOf = new Map((recorded.data ?? []).map((r) => [r.id, r]));
    const editionOf = (id: string | null) => {
      const d = id ? documentOf.get(id) : undefined;
      return d ? { documentId: d.id, editionOn: d.edition_on, fileName: d.file_name } : null;
    };
    return (proposals.data ?? []).map((p) => {
      const basisPiece = p.basis_document_id ? documentOf.get(p.basis_document_id) : undefined;
      const record = p.recorded_id ? recordOf.get(p.recorded_id) : undefined;
      return {
        reference: p.reference_code,
        kind: p.piece_kind as PieceKind,
        proposed: editionOf(p.proposed_document_id),
        basis: p.basis as EditionBasis,
        basisPiece: basisPiece
          ? {
              kind: basisPiece.piece_kind as PieceKind | null,
              label: basisPiece.piece_kind_label,
              fileName: basisPiece.file_name,
            }
          : null,
        basisOn: p.basis_on,
        recorded: record
          ? {
              ...editionOf(p.recorded_document_id),
              basis: record.basis as EditionBasis,
              reason: record.reason,
              decidedAt: record.decided_at,
              // Recorded from a proposal that no longer holds: a person records it again.
              stale: p.recorded_stale === true,
            }
          : null,
        editions: (documents.data ?? [])
          .filter((d) => d.phase === "reference" && d.reference_code === p.reference_code)
          .map((d) => ({ documentId: d.id, editionOn: d.edition_on, fileName: d.file_name }))
          .sort((a, b) => (b.editionOn ?? "").localeCompare(a.editionOn ?? "")),
      };
    });
  });

/** A person records the edition that applies: the proposal, or another one with a reason. */
export const recordEditionFn = createServerFn({ method: "POST" })
  .validator(
    z.object({
      projectId: z.uuid(),
      reference: z.string().trim().min(1).max(100),
      documentId: z.uuid(),
      reason: z.string().trim().min(1).max(2000).nullable(),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("record_reference_edition", {
      p_project_id: data.projectId,
      p_reference_code: data.reference,
      p_document_id: data.documentId,
      ...(data.reason && { p_reason: data.reason }),
    });
    if (!error) return { ok: true as const };
    if (error.code === "42501") return { ok: false as const, error: "forbidden" as const };
    if (error.code === "23514") return { ok: false as const, error: "reasonNeeded" as const };
    throw new Error(error.message);
  });
