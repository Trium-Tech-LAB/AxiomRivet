import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { latestAgain } from "../intake/reproposal";
import { DOCUMENT_LANGUAGES } from "../specification/language";
import { requireUser } from "../supabase.server";
import { all } from "../tags/tags.server";
import { CONTRACT_PHASES, PIECE_KINDS } from "./kinds";
import { latestPrecedence } from "./precedence";

export const TRADES = [
  "hvac",
  "smoke_control",
  "electrical_power",
  "low_current",
  "sprinkler",
  "piping",
  "other",
] as const;
export type Trade = (typeof TRADES)[number];

export { PIECE_KINDS, type PieceKind } from "./kinds";

const day = z.iso.date();
// Every effective date, as recorded now: the latest row of each piece.
const ALL_DATES = "9999-12-31";

const outcome = (error: { code?: string } | null) =>
  !error
    ? { ok: true as const }
    : {
        ok: false as const,
        error:
          error.code === "42501"
            ? ("forbidden" as const)
            : error.code === "23505"
              ? ("duplicate" as const)
              : ("invalid" as const),
      };

/**
 * Work packages and the contract pieces with the change orders (R35), each with its effective
 * date and whether it is in force at the effective date `on` (valid time X), as recorded at
 * `recordedAt` (transaction time T, now by default). A piece imported after T is not listed.
 */
export const getContract = createServerFn({ method: "GET" })
  .validator(
    z.object({
      projectId: z.uuid(),
      on: day,
      recordedAt: z.iso.datetime({ offset: true }).optional(),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const at = data.recordedAt ? { p_recorded_at: data.recordedAt } : {};
    let pieceQuery = supabase
      .from("document")
      .select(
        "id, file_name, piece_kind, piece_kind_label, language, phase, imported_at, document_work_package(work_package_id)",
      )
      .eq("project_id", data.projectId)
      .in("phase", CONTRACT_PHASES)
      .order("imported_at");
    if (data.recordedAt) pieceQuery = pieceQuery.lte("imported_at", data.recordedAt);
    const [roles, workPackages, pieces, current, atDate, precedence, references, external, rows] =
      await Promise.all([
        supabase.rpc("my_roles", { p_project_id: data.projectId }),
        supabase
          .from("work_package")
          .select("id, code, name, trade")
          .eq("project_id", data.projectId)
          .order("code"),
        pieceQuery,
        supabase.rpc("baseline_in_force", {
          p_project_id: data.projectId,
          p_effective_on: ALL_DATES,
          ...at,
        }),
        supabase.rpc("baseline_in_force", {
          p_project_id: data.projectId,
          p_effective_on: data.on,
          ...at,
        }),
        latestPrecedence(supabase, data.projectId),
        // The number and index printed on each piece, as a person recorded them (R43).
        all((from, to) =>
          supabase
            .from("piece_reference")
            .select("document_id, number, index_label, recorded_at")
            .eq("project_id", data.projectId)
            .lte("recorded_at", data.recordedAt ?? new Date().toISOString())
            .order("seq", { ascending: false })
            .range(from, to),
        ),
        supabase.rpc("is_external_account"),
        // Every baseline row, latest first: the latest one of a piece says why it is out.
        all((from, to) =>
          supabase
            .from("baseline_entry")
            .select("document_id, in_baseline, reason, superseded_by_document_id")
            .eq("project_id", data.projectId)
            .lte("recorded_at", data.recordedAt ?? new Date().toISOString())
            .order("seq", { ascending: false })
            .range(from, to),
        ),
      ]);
    const latestRow = new Map<string, (typeof rows)[number]>();
    for (const r of rows) if (!latestRow.has(r.document_id)) latestRow.set(r.document_id, r);
    const fileName = new Map((pieces.data ?? []).map((d) => [d.id, d.file_name]));
    const referenceOf = new Map<string, { number: string; index: string | null }>();
    for (const r of references)
      if (!referenceOf.has(r.document_id))
        referenceOf.set(r.document_id, { number: r.number, index: r.index_label });
    for (const r of [roles, workPackages, pieces, current, atDate, external])
      if (r.error) throw new Error(r.error.message);
    const effective = new Map((current.data ?? []).map((r) => [r.document_id, r.effective_on]));
    // R134: the latest proposal made again for a piece confirmed as `other`.
    const again = await latestAgain(
      supabase,
      "document_id",
      (pieces.data ?? []).filter((d) => d.piece_kind === "other").map((d) => d.id),
    );
    const inForce = new Set((atDate.data ?? []).map((r) => r.document_id));
    return {
      canEdit: (roles.data ?? []).some((r) => r === "administrator" || r === "change_manager"),
      // D5: a design office reads the baseline as it stands, never at a date.
      datesWithheld: external.data === true,
      workPackages: workPackages.data ?? [],
      precedence,
      pieces: (pieces.data ?? []).map((d) => ({
        id: d.id,
        fileName: d.file_name,
        kind: d.piece_kind,
        kindLabel: d.piece_kind_label,
        again: d.piece_kind === "other" ? (again.get(d.id) ?? null) : null,
        language: d.language,
        // A change order's effective date comes from its acceptance, not from the baseline.
        changeOrder: d.phase === "change_order",
        effectiveOn: effective.get(d.id) ?? null,
        inForce: inForce.has(d.id),
        workPackageIds: d.document_work_package.map((l) => l.work_package_id),
        reference: referenceOf.get(d.id) ?? null,
        // Out of the baseline: the reason a person gave, or the piece that replaced it. Not told
        // to a design office, which reads the baseline as it stands.
        withdrawn: ((row) =>
          row && !row.in_baseline && external.data !== true
            ? {
                reason: row.reason,
                replacedBy: row.superseded_by_document_id
                  ? (fileName.get(row.superseded_by_document_id) ?? null)
                  : null,
                replaced: row.superseded_by_document_id !== null,
              }
            : null)(latestRow.get(d.id)),
      })),
    };
  });

export const createWorkPackageFn = createServerFn({ method: "POST" })
  .validator(
    z.object({
      projectId: z.uuid(),
      code: z.string().trim().min(1).max(50),
      name: z.string().trim().min(1).max(200),
      trade: z.enum(TRADES),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("create_work_package", {
      p_project_id: data.projectId,
      p_code: data.code,
      p_name: data.name,
      p_trade: data.trade,
    });
    return outcome(error);
  });

/** Renames a work package (administrators and change managers); its code stays. */
export const renameWorkPackageFn = createServerFn({ method: "POST" })
  .validator(z.object({ workPackageId: z.uuid(), name: z.string().trim().min(1).max(200) }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("rename_work_package", {
      p_work_package_id: data.workPackageId,
      p_name: data.name,
    });
    return outcome(error);
  });

/**
 * Links a piece to a work package. When an external party holds that package and would read the
 * piece, the parties are returned first and the link waits for `confirmExternal` (R11).
 */
export const linkWorkPackageFn = createServerFn({ method: "POST" })
  .validator(
    z.object({
      documentId: z.uuid(),
      workPackageId: z.uuid(),
      confirmExternal: z.boolean().default(false),
      /** The parties the person was shown and confirmed: the link holds only for exactly them. */
      confirmedParties: z.array(z.uuid()).max(100).default([]),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const exposed = async () => {
      const exposure = await supabase.rpc("link_exposure", {
        p_document_id: data.documentId,
        p_work_package_id: data.workPackageId,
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
    const { error } = await supabase.rpc("link_document_work_package", {
      p_document_id: data.documentId,
      p_work_package_id: data.workPackageId,
      p_confirm_external: data.confirmExternal,
      p_confirmed_parties: data.confirmExternal ? data.confirmedParties : undefined,
    });
    // The parties changed since they were shown: shown again, to confirm again.
    if (error?.code === "AR032" && data.confirmExternal) {
      const shown = await exposed();
      if (shown.ok && "readers" in shown && shown.readers.length > 0) return shown;
    }
    return outcome(error);
  });

/** A corrected effective date: a new baseline row, never an update. */
export const setEffectiveDateFn = createServerFn({ method: "POST" })
  .validator(z.object({ documentId: z.uuid(), effectiveOn: day }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("record_baseline_entry", {
      p_document_id: data.documentId,
      p_in_baseline: true,
      p_effective_on: data.effectiveOn,
    });
    return outcome(error);
  });

/** A person corrects the detected language of a piece's text; the change is audited. */
export const setDocumentLanguageFn = createServerFn({ method: "POST" })
  .validator(z.object({ documentId: z.uuid(), language: z.enum(DOCUMENT_LANGUAGES) }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("set_document_language", {
      p_document_id: data.documentId,
      p_language: data.language,
    });
    return outcome(error);
  });

/** The number and index printed on a contract piece, recorded by a person (R43): a new row. */
export const recordPieceReferenceFn = createServerFn({ method: "POST" })
  .validator(
    z.object({
      documentId: z.uuid(),
      number: z.string().trim().min(1).max(100),
      index: z.string().trim().max(50).nullable(),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("record_piece_reference", {
      p_document_id: data.documentId,
      p_number: data.number,
      p_index_label: data.index || undefined,
    });
    return outcome(error);
  });

/** A new order of precedence between piece kinds, most binding first: a new row, never an update. */
export const recordPrecedenceFn = createServerFn({ method: "POST" })
  .validator(z.object({ projectId: z.uuid(), kinds: z.array(z.enum(PIECE_KINDS)).min(1).max(20) }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("record_precedence_order", {
      p_project_id: data.projectId,
      p_ranks: data.kinds.map((kind) => ({ piece_kind: kind })),
    });
    return outcome(error);
  });

/**
 * The links imports left waiting for a person's confirmation (an external party would read the
 * piece), with the parties that would read it now. Only an administrator or change manager
 * decides them (and sees who would read the piece); other accounts of ours see them listed.
 */
export const listPendingLinks = createServerFn({ method: "GET" })
  .validator(z.object({ projectId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const [rows, decides] = await Promise.all([
      supabase.rpc("pending_links", { p_project_id: data.projectId }),
      supabase.rpc("has_role", {
        p_project_id: data.projectId,
        p_roles: ["administrator", "change_manager"],
      }),
    ]);
    if (rows.error) throw new Error(rows.error.message);
    if (decides.error) throw new Error(decides.error.message);
    const canDecide = decides.data === true;
    const pieces = new Map<
      string,
      {
        documentId: string;
        fileName: string;
        canDecide: boolean;
        pendingLinks: {
          workPackageId: string;
          readers: { id: string; name: string }[] | null;
        }[];
      }
    >();
    // The parties that would read each piece now; null when this account cannot tell (the
    // confirmation reads them again before linking). link_exposure answers only an administrator
    // or change manager: for any other role its empty answer is withheld, never "no reader".
    const readers = await Promise.all(
      rows.data.map(async (r) => {
        if (!canDecide) return null;
        const exposure = await supabase.rpc("link_exposure", {
          p_document_id: r.document_id,
          p_work_package_id: r.work_package_id,
        });
        return exposure.error ? null : exposure.data.map((p) => ({ id: p.party_id, name: p.name }));
      }),
    );
    rows.data.forEach((r, i) => {
      const piece = pieces.get(r.document_id) ?? {
        documentId: r.document_id,
        fileName: r.file_name,
        canDecide,
        pendingLinks: [],
      };
      piece.pendingLinks.push({ workPackageId: r.work_package_id, readers: readers[i] ?? null });
      pieces.set(r.document_id, piece);
    });
    return [...pieces.values()];
  });

/** A person leaves a pending piece unlinked from that work package: it is asked no more. */
export const leaveUnlinkedFn = createServerFn({ method: "POST" })
  .validator(z.object({ documentId: z.uuid(), workPackageId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("record_link_request", {
      p_document_id: data.documentId,
      p_work_package_id: data.workPackageId,
      p_action: "left_unlinked",
    });
    return outcome(error);
  });

/** The work packages a piece may be linked to at import. */
export const listWorkPackages = createServerFn({ method: "GET" })
  .validator(z.object({ projectId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const result = await supabase
      .from("work_package")
      .select("id, code")
      .eq("project_id", data.projectId)
      .order("code");
    if (result.error) throw new Error(result.error.message);
    return result.data;
  });
