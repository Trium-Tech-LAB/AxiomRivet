import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireUser } from "../supabase.server";
import { TRADES } from "./contract";
import type { PIECE_KINDS } from "./kinds";

/** The kinds a correction moves between: pieces read as text (`correctable_kind` in SQL). */
export const CORRECTABLE_KINDS = [
  "cctp",
  "ccap",
  "schedule",
  "equipment_schedule",
  "technical_note",
  "meeting_minutes",
  "document_list",
  "other",
] as const satisfies readonly (typeof PIECE_KINDS)[number][];

const REFUSALS = {
  "42501": "forbidden",
  "23514": "reason",
  "23503": "ranked",
  AR002: "separation",
  AR032: "exposureChanged",
  AR040: "smokeDeliverable",
  AR050: "notReplaceable",
  AR117: "confirmCommon",
  AR118: "inventoryRead",
  AR121: "confirmReaders",
} as const;
export type CorrectionError = (typeof REFUSALS)[keyof typeof REFUSALS] | "invalid";

const outcome = (error: { code?: string } | null) =>
  !error
    ? { ok: true as const }
    : {
        ok: false as const,
        error: (REFUSALS[error.code as keyof typeof REFUSALS] ?? "invalid") as CorrectionError,
      };

const reason = z.string().trim().min(1).max(500);

/**
 * Takes a piece out of the contract baseline, with the reason: a new baseline row, never an
 * update. The piece and what was read from it stay readable.
 */
export const withdrawPieceFn = createServerFn({ method: "POST" })
  .validator(z.object({ documentId: z.uuid(), reason }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("record_baseline_entry", {
      p_document_id: data.documentId,
      p_in_baseline: false,
      // Not kept: a piece out of the baseline has no effective date.
      p_effective_on: new Date().toISOString().slice(0, 10),
      p_reason: data.reason,
    });
    return outcome(error);
  });

/** Puts a withdrawn piece back into the baseline from an effective date, with the reason. */
export const returnPieceFn = createServerFn({ method: "POST" })
  .validator(z.object({ documentId: z.uuid(), effectiveOn: z.iso.date(), reason }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("record_baseline_entry", {
      p_document_id: data.documentId,
      p_in_baseline: true,
      p_effective_on: data.effectiveOn,
      p_reason: data.reason,
    });
    return outcome(error);
  });

/** A later index of the same kind replaces a piece, which leaves the baseline naming it. */
export const replacePieceFn = createServerFn({ method: "POST" })
  .validator(
    z.object({
      documentId: z.uuid(),
      byDocumentId: z.uuid(),
      reason: z.string().trim().max(500).default(""),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("replace_piece", {
      p_document_id: data.documentId,
      p_by_document_id: data.byDocumentId,
      p_reason: data.reason || undefined,
    });
    return outcome(error);
  });

/**
 * Detaches a piece from a work package. Detaching its last one makes the piece common to every
 * internal account of the project: refused as `confirmCommon` until asked with `confirmCommon`.
 */
export const unlinkWorkPackageFn = createServerFn({ method: "POST" })
  .validator(
    z.object({
      documentId: z.uuid(),
      workPackageId: z.uuid(),
      reason,
      confirmCommon: z.boolean().default(false),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("unlink_document_work_package", {
      p_document_id: data.documentId,
      p_work_package_id: data.workPackageId,
      p_reason: data.reason,
      p_confirm_common: data.confirmCommon,
    });
    return outcome(error);
  });

/**
 * Corrects the kind of a piece read as text. When the new kind is one an external party reads by
 * default and such a party holds a work package of the piece, the parties are returned first and
 * the correction waits for `confirmExternal`, as a link does (R11).
 */
export const correctPieceKindFn = createServerFn({ method: "POST" })
  .validator(
    z.object({
      documentId: z.uuid(),
      kind: z.enum(CORRECTABLE_KINDS),
      kindLabel: z.string().trim().max(100).default(""),
      reason,
      confirmExternal: z.boolean().default(false),
      /** The parties the person was shown and confirmed: the correction holds only for them. */
      confirmedParties: z.array(z.uuid()).max(100).default([]),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const exposed = async () => {
      const exposure = await supabase.rpc("kind_exposure", {
        p_document_id: data.documentId,
        p_kind: data.kind,
      });
      if (exposure.error) return outcome(exposure.error);
      return {
        ok: true as const,
        readers: exposure.data.map((p) => ({ id: p.party_id, name: p.name })),
      };
    };
    if (!data.confirmExternal) {
      const shown = await exposed();
      if (!shown.ok || ("readers" in shown && shown.readers.length > 0)) return shown;
    }
    const { error } = await supabase.rpc("correct_piece_kind", {
      p_document_id: data.documentId,
      p_kind: data.kind,
      p_kind_label: data.kindLabel,
      p_reason: data.reason,
      p_confirm_external: data.confirmExternal,
      p_confirmed_parties: data.confirmExternal ? data.confirmedParties : undefined,
    });
    // The parties changed since they were shown: shown again, to confirm again.
    if (error?.code === "AR032") {
      const shown = await exposed();
      if (shown.ok && "readers" in shown && shown.readers.length > 0) return shown;
    }
    return outcome(error);
  });

/**
 * Corrects the trade of a work package, with the reason; the change is kept. Where the new trade
 * gives the work package to accounts limited to its domain, the correction waits for
 * `confirmReaders` (`confirmReaders` error first).
 */
export const correctTradeFn = createServerFn({ method: "POST" })
  .validator(
    z.object({
      workPackageId: z.uuid(),
      trade: z.enum(TRADES),
      reason,
      confirmReaders: z.boolean().default(false),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("correct_work_package_trade", {
      p_work_package_id: data.workPackageId,
      p_trade: data.trade,
      p_reason: data.reason,
      p_confirm_readers: data.confirmReaders,
    });
    return outcome(error);
  });
