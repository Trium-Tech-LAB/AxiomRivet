import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { DOCUMENT_LANGUAGES } from "../specification/language";
import { requireUser } from "../supabase.server";
import { PIECE_KINDS } from "./kinds";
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
 * Work packages and the contract pieces, each with its effective date and whether it is in force
 * at the effective date `on`, as recorded now. The recording date stays in the audit trail.
 */
export const getContract = createServerFn({ method: "GET" })
  .validator(z.object({ projectId: z.uuid(), on: day }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const [roles, workPackages, pieces, current, atDate, precedence] = await Promise.all([
      supabase.rpc("my_roles", { p_project_id: data.projectId }),
      supabase
        .from("work_package")
        .select("id, code, name, trade")
        .eq("project_id", data.projectId)
        .order("code"),
      supabase
        .from("document")
        .select(
          "id, file_name, piece_kind, piece_kind_label, language, document_work_package(work_package_id)",
        )
        .eq("project_id", data.projectId)
        .eq("phase", "contract")
        .order("imported_at"),
      supabase.rpc("baseline_in_force", {
        p_project_id: data.projectId,
        p_effective_on: ALL_DATES,
      }),
      supabase.rpc("baseline_in_force", { p_project_id: data.projectId, p_effective_on: data.on }),
      latestPrecedence(supabase, data.projectId),
    ]);
    for (const r of [roles, workPackages, pieces, current, atDate])
      if (r.error) throw new Error(r.error.message);
    const effective = new Map((current.data ?? []).map((r) => [r.document_id, r.effective_on]));
    const inForce = new Set((atDate.data ?? []).map((r) => r.document_id));
    return {
      canEdit: (roles.data ?? []).some((r) => r === "administrator" || r === "change_manager"),
      workPackages: workPackages.data ?? [],
      precedence,
      pieces: (pieces.data ?? []).map((d) => ({
        id: d.id,
        fileName: d.file_name,
        kind: d.piece_kind,
        kindLabel: d.piece_kind_label,
        language: d.language,
        effectiveOn: effective.get(d.id) ?? null,
        inForce: inForce.has(d.id),
        workPackageIds: d.document_work_package.map((l) => l.work_package_id),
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
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    if (!data.confirmExternal) {
      const exposure = await supabase.rpc("link_exposure", {
        p_document_id: data.documentId,
        p_work_package_id: data.workPackageId,
      });
      if (exposure.error) return outcome(exposure.error);
      if (exposure.data.length > 0)
        return { ok: true as const, readers: exposure.data.map((p) => p.name) };
    }
    const { error } = await supabase.rpc("link_document_work_package", {
      p_document_id: data.documentId,
      p_work_package_id: data.workPackageId,
      p_confirm_external: data.confirmExternal,
    });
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
