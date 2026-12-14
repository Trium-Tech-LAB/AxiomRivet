// R79 to R85: the server functions of the contract baseline review screen.

import { createServerFn } from "@tanstack/react-start";
import { getCookie, getRequestHeader } from "@tanstack/react-start/server";
import { z } from "zod";
import { LOCALE_COOKIE, negotiateLocale } from "@/i18n";
import { INTERFACE_PROMPT_VERSION } from "../interfaces/prompt";
import { NoProviderError } from "../llm";
import { resolveModel } from "../model-settings/settings.server";
import { REQUIREMENT_PROMPT_VERSION } from "../requirements/prompt";
import { serviceClient } from "../service.server";
import { requireUser } from "../supabase.server";
import { all, allIn } from "../tags/tags.server";
import { exportQuestions } from "./export.server";
import { type Piece, proposeLines, proposeMatch } from "./piece-list";
import { quoteFor } from "./quote";
import { pieceReferences } from "./references.server";
import {
  DISMISS_REASONS,
  PASS_ORDER,
  type PieceKind,
  type ReviewPass,
  TRIAGE_STATUSES,
} from "./review";
import { advanceReview, modelScope, remainingCalls } from "./run.server";
import { listRuns, readPieceList, readRun } from "./view.server";

const ISO_DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const PASSES = z.array(z.enum(PASS_ORDER as unknown as [ReviewPass, ...ReviewPass[]])).max(9);

/** Who may do what on the screen: a run reads the whole baseline, so full access only. */
async function accessOf(
  supabase: Awaited<ReturnType<typeof requireUser>>["supabase"],
  projectId: string,
) {
  const [level, roles] = await Promise.all([
    supabase.rpc("access_level", { p_project_id: projectId }),
    supabase.rpc("my_roles", { p_project_id: projectId }),
  ]);
  if (level.error) throw new Error(level.error.message);
  if (roles.error) throw new Error(roles.error.message);
  const mine = roles.data ?? [];
  return {
    readable: level.data === "full",
    proposesRequirements: mine.some((r) =>
      ["change_manager", "approver", "compliance_officer"].includes(r),
    ),
    proposesInterfaces: mine.some((r) => ["change_manager", "approver"].includes(r)),
  };
}

async function piecesInForce(
  supabase: Awaited<ReturnType<typeof requireUser>>["supabase"],
  projectId: string,
  effectiveOn: string,
) {
  const rows = await all((from, to) =>
    supabase
      .rpc("baseline_in_force", { p_project_id: projectId, p_effective_on: effectiveOn })
      .order("document_id")
      .order("entry_id")
      .range(from, to),
  );
  const ids = [...new Set(rows.map((r) => r.document_id))];
  const docs = await allIn(ids, (chunk, from, to) =>
    supabase
      .from("document")
      .select("id, file_name, piece_kind, index_label, phase")
      .in("id", chunk)
      .order("id")
      .range(from, to),
  );
  const refs = await pieceReferences(supabase, ids);
  // The contract pieces and the change orders in force at the date (R79, R84).
  return docs
    .filter((d) => d.phase === "contract" || d.phase === "change_order")
    .map((d) => ({
      document_id: d.id,
      file_name: d.file_name,
      piece_kind: d.piece_kind as PieceKind,
      index_label: refs.get(d.id)?.index ?? d.index_label,
    }));
}

/** The screen: the runs, the one shown, the piece list and what the caller may start. */
export const getBaselineReview = createServerFn({ method: "GET" })
  .validator(z.object({ projectId: z.uuid(), reviewId: z.uuid().optional() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const access = await accessOf(supabase, data.projectId);
    if (!access.readable) return { readable: false as const };
    const [runs, pieceList, packages] = await Promise.all([
      listRuns(supabase, data.projectId),
      readPieceList(supabase, data.projectId),
      supabase
        .from("work_package")
        .select("id, code, name")
        .eq("project_id", data.projectId)
        .order("code"),
    ]);
    if (packages.error) throw new Error(packages.error.message);
    const shown = data.reviewId ?? runs[0]?.id;
    const run = shown ? await readRun(supabase, shown) : null;
    return {
      readable: true as const,
      access,
      runs,
      run,
      pieceList,
      workPackages: packages.data ?? [],
    };
  });

/**
 * R81's quote, before any call: the calls the model passes would make at most, a token range from
 * the prompts' length, and a cost only where a deployment administrator recorded the model's price.
 */
export const quoteBaselineReview = createServerFn({ method: "GET" })
  .validator(
    z.object({
      projectId: z.uuid(),
      effectiveOn: ISO_DATE,
      passes: PASSES,
      workPackageIds: z.array(z.uuid()).max(200),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const access = await accessOf(supabase, data.projectId);
    if (!access.readable) return { ok: false as const, error: "forbidden" as const };
    const pieces = await piecesInForce(supabase, data.projectId, data.effectiveOn);
    const fragments = await modelScope(supabase, pieces, data.workPackageIds);
    const ids = new Set(fragments.map((f) => f.id));
    const kinds = new Map(pieces.map((p) => [p.document_id, p.piece_kind]));
    const documentIds = new Set(pieces.map((p) => p.document_id));
    const lines = [];
    for (const pass of ["requirements", "interfaces"] as const) {
      if (!data.passes.includes(pass)) continue;
      const allowed =
        pass === "requirements" ? access.proposesRequirements : access.proposesInterfaces;
      if (!allowed) {
        lines.push({ pass, allowed: false as const });
        continue;
      }
      const calls =
        data.workPackageIds.length === 0
          ? 0
          : await remainingCalls(supabase, data.projectId, pass, ids, documentIds);
      let model: string | null = null;
      try {
        model = (
          await resolveModel(
            pass === "requirements" ? "requirement_extraction" : "interface_proposal",
          )
        ).model;
      } catch (error) {
        if (!(error instanceof NoProviderError)) throw error;
      }
      const price = model
        ? await supabase
            .from("model_price")
            .select("input_price_per_million, output_price_per_million, currency")
            .eq("model", model)
            .order("seq", { ascending: false })
            .limit(1)
            .maybeSingle()
        : null;
      if (price?.error) throw new Error(price.error.message);
      lines.push({
        pass,
        allowed: true as const,
        model,
        ...quoteFor(
          pass,
          calls,
          fragments.map((f) => ({ ...f, pieceKind: kinds.get(f.document_id) ?? null })),
          price?.data ?? null,
        ),
      });
    }
    return {
      ok: true as const,
      pieces: pieces.length,
      byKind: Object.fromEntries(
        [...new Set(pieces.map((p) => p.piece_kind))].map((k) => [
          k,
          pieces.filter((p) => p.piece_kind === k).length,
        ]),
      ),
      fragments: fragments.length,
      lines,
    };
  });

export type ReviewError = "forbidden" | "open" | "closed" | "busy" | "invalid" | "over_quote";

const failure = (code: string | undefined): ReviewError =>
  code === "42501"
    ? "forbidden"
    : code === "AR090"
      ? "open"
      : code === "AR092"
        ? "closed"
        : code === "AR091"
          ? "busy"
          : "invalid";

export const startBaselineReview = createServerFn({ method: "POST" })
  .validator(
    z.object({
      projectId: z.uuid(),
      effectiveOn: ISO_DATE,
      passes: PASSES.min(1),
      workPackageIds: z.array(z.uuid()).max(200),
      callCap: z.number().int().min(0).max(100000),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    // No call beyond the quote (R81): the quote is made again here, from what the caller may
    // read, and the cap may not exceed it; adding calls later is a person's own decision.
    let quoted = 0;
    const modelPasses = (["requirements", "interfaces"] as const).filter((p) =>
      data.passes.includes(p),
    );
    if (data.callCap > 0) {
      if (modelPasses.length === 0 || data.workPackageIds.length === 0)
        return { ok: false as const, error: "over_quote" as const };
      const access = await accessOf(supabase, data.projectId);
      if (!access.readable) return { ok: false as const, error: "forbidden" as const };
      const pieces = await piecesInForce(supabase, data.projectId, data.effectiveOn);
      const ids = new Set(
        (await modelScope(supabase, pieces, data.workPackageIds)).map((f) => f.id),
      );
      for (const pass of modelPasses)
        if (pass === "requirements" ? access.proposesRequirements : access.proposesInterfaces)
          quoted += await remainingCalls(
            supabase,
            data.projectId,
            pass,
            ids,
            new Set(pieces.map((p) => p.document_id)),
          );
      if (data.callCap > quoted) return { ok: false as const, error: "over_quote" as const };
    }
    const { error, data: id } = await supabase.rpc("start_baseline_review", {
      p_project_id: data.projectId,
      p_effective_on: data.effectiveOn,
      p_passes: data.passes,
      p_work_package_ids: data.workPackageIds,
      p_call_cap: data.callCap,
      // What the run ran with (R79): the application, the prompts, the rules, the quote.
      p_versions: {
        app: process.env.npm_package_version ?? "dev",
        prompts: {
          requirements: REQUIREMENT_PROMPT_VERSION,
          interfaces: INTERFACE_PROMPT_VERSION,
        },
        rules: { sum_balance: 1, stated_duct_velocity: 1 },
        quotedCalls: quoted,
      },
    });
    if (error) return { ok: false as const, error: failure(error.code) };
    return { ok: true as const, reviewId: id };
  });

/** One bounded unit of the run; the screen calls it again while it stays open. */
export const advanceBaselineReview = createServerFn({ method: "POST" })
  .validator(z.object({ reviewId: z.uuid(), skip: z.boolean().optional() }))
  .handler(async ({ data }) => {
    const { supabase, user } = await requireUser();
    return advanceReview(
      supabase,
      serviceClient(),
      user.id,
      data.reviewId,
      (task) => resolveModel(task),
      { skip: data.skip === true },
    );
  });

export const cancelBaselineReview = createServerFn({ method: "POST" })
  .validator(z.object({ reviewId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("cancel_baseline_review", { p_review_id: data.reviewId });
    return error ? { ok: false as const, error: failure(error.code) } : { ok: true as const };
  });

export const extendBaselineReview = createServerFn({ method: "POST" })
  .validator(z.object({ reviewId: z.uuid(), calls: z.number().int().min(1).max(100000) }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("extend_baseline_review", {
      p_review_id: data.reviewId,
      p_calls: data.calls,
    });
    return error ? { ok: false as const, error: failure(error.code) } : { ok: true as const };
  });

const LIST_CLAUSE =
  /pi[èe]ces?\s+(?:constitutives|contractuelles|du\s+march[ée])|contract\s+(?:documents|pieces)/iu;

/** The clauses of the CCAP in force that may state the list of pieces, and the pieces in force. */
export const getPieceListSources = createServerFn({ method: "GET" })
  .validator(z.object({ projectId: z.uuid(), effectiveOn: ISO_DATE }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const access = await accessOf(supabase, data.projectId);
    if (!access.readable) return { readable: false as const };
    const pieces = await piecesInForce(supabase, data.projectId, data.effectiveOn);
    const ccap = pieces.filter((p) => p.piece_kind === "ccap").map((p) => p.document_id);
    const fragments = await allIn(ccap, (chunk, from, to) =>
      supabase
        .from("live_fragment")
        .select("id, document_id, article, text, ordinal")
        .in("document_id", chunk)
        .order("document_id")
        .order("ordinal")
        .order("part")
        .range(from, to),
    );
    const names = new Map(pieces.map((p) => [p.document_id, p.file_name]));
    const asPieces: Piece[] = pieces.map((p) => ({
      documentId: p.document_id,
      fileName: p.file_name,
      pieceKind: p.piece_kind,
      indexLabel: p.index_label,
    }));
    return {
      readable: true as const,
      clauses: fragments
        .filter((f) => LIST_CLAUSE.test(f.text))
        .slice(0, 50)
        .map((f) => ({
          fragmentId: f.id,
          fileName: names.get(f.document_id) ?? "",
          article: f.article,
          text: f.text,
          // The piece the tool would propose for each line: a person confirms or changes it.
          lines: proposeLines(f.text).map((l) => ({ ...l, match: proposeMatch(l, asPieces) })),
        })),
      pieces: pieces.map((p) => ({
        documentId: p.document_id,
        fileName: p.file_name,
        pieceKind: p.piece_kind,
        indexLabel: p.index_label,
      })),
    };
  });

const PIECE_KIND = z.enum([
  "cctp",
  "ccap",
  "dpgf",
  "drawing",
  "schedule",
  "equipment_schedule",
  "technical_note",
  "meeting_minutes",
  "change_order",
  "document_list",
  "other",
] as const);

/** The list as a person recorded it, then each match the person chose (null: not received). */
export const recordPieceList = createServerFn({ method: "POST" })
  .validator(
    z.object({
      projectId: z.uuid(),
      citation: z.object({ fragmentId: z.uuid(), passage: z.string().min(1).max(4000) }).nullable(),
      lines: z
        .array(
          z.object({
            title: z.string().trim().min(1).max(300),
            pieceKind: PIECE_KIND,
            indexLabel: z.string().trim().max(50).nullable(),
            datedOn: ISO_DATE.nullable(),
            match: z.uuid().nullable().optional(),
          }),
        )
        .min(1)
        .max(500),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const list = await supabase.rpc("record_piece_list", {
      p_project_id: data.projectId,
      p_citation_fragment_id: (data.citation?.fragmentId ?? null) as string,
      p_citation_passage: (data.citation?.passage ?? null) as string,
      p_lines: data.lines.map((l) => ({
        title: l.title,
        piece_kind: l.pieceKind,
        index_label: l.indexLabel ?? "",
        dated_on: l.datedOn ?? "",
      })),
    });
    if (list.error) return { ok: false as const, error: failure(list.error.code) };
    for (const [i, l] of data.lines.entries()) {
      if (l.match === undefined) continue;
      const { error } = await supabase.rpc("match_piece_list_line", {
        p_list_id: list.data,
        p_rank: i + 1,
        p_document_id: l.match as string,
      });
      if (error) return { ok: false as const, error: failure(error.code) };
    }
    return { ok: true as const, listId: list.data };
  });

export const matchPieceListLine = createServerFn({ method: "POST" })
  .validator(
    z.object({
      listId: z.uuid(),
      rank: z.number().int().min(1).max(500),
      documentId: z.uuid().nullable(),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("match_piece_list_line", {
      p_list_id: data.listId,
      p_rank: data.rank,
      p_document_id: data.documentId as string,
    });
    return error ? { ok: false as const, error: failure(error.code) } : { ok: true as const };
  });

/** R83: a person's triage; a decision cites a requirement version the person validated. */
export const triageBaselineFinding = createServerFn({ method: "POST" })
  .validator(
    z.object({
      findingId: z.uuid(),
      status: z.enum(TRIAGE_STATUSES),
      reason: z.enum(DISMISS_REASONS).nullable(),
      comment: z.string().trim().max(2000).nullable(),
      requirementVersionId: z.uuid().nullable(),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("triage_baseline_finding", {
      p_finding_id: data.findingId,
      p_status: data.status,
      p_reason: (data.reason ?? null) as "other",
      p_comment: (data.comment || null) as string,
      p_requirement_version_id: (data.requirementVersionId ?? null) as string,
    });
    return error ? { ok: false as const, error: failure(error.code) } : { ok: true as const };
  });

/**
 * The requirement versions a decision may cite: validated by the caller, current, on a fragment
 * the finding cites (the database checks the same again).
 */
export const decisionCandidates = createServerFn({ method: "GET" })
  .validator(z.object({ findingId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase, user } = await requireUser();
    const sources = await supabase
      .from("baseline_finding_source")
      .select("fragment_id")
      .eq("finding_id", data.findingId)
      .not("fragment_id", "is", null);
    if (sources.error) throw new Error(sources.error.message);
    const fragmentIds = [...new Set((sources.data ?? []).map((s) => s.fragment_id as string))];
    if (fragmentIds.length === 0) return { candidates: [], fragmentIds };
    // A requirement by its original fragment, or by an amendment's (a change order's fragment):
    // the current version's citation decides below.
    const [requirements, amended] = await Promise.all([
      allIn(fragmentIds, (chunk, from, to) =>
        supabase
          .from("requirement")
          .select("id, fragment_id")
          .in("fragment_id", chunk)
          .order("id")
          .range(from, to),
      ),
      allIn(fragmentIds, (chunk, from, to) =>
        supabase
          .from("requirement_version")
          .select("requirement_id")
          .in("fragment_id", chunk)
          .order("id")
          .range(from, to),
      ),
    ]);
    const requirementIds = [
      ...new Set([...requirements.map((r) => r.id), ...amended.map((v) => v.requirement_id)]),
    ];
    const originals = await allIn(requirementIds, (chunk, from, to) =>
      supabase
        .from("requirement")
        .select("id, fragment_id")
        .in("id", chunk)
        .order("id")
        .range(from, to),
    );
    const versions = await allIn(requirementIds, (chunk, from, to) =>
      supabase
        .from("requirement_version")
        .select("id, requirement_id, seq, status, author_id, text, fragment_id")
        .in("requirement_id", chunk)
        .order("seq")
        .range(from, to),
    );
    const latest = new Map<string, (typeof versions)[number]>();
    for (const v of versions) latest.set(v.requirement_id, v);
    const fragmentOf = new Map(originals.map((r) => [r.id, r.fragment_id]));
    return {
      fragmentIds,
      candidates: [...latest.values()]
        .filter(
          (v) =>
            v.status === "validated" &&
            v.author_id === user.id &&
            fragmentIds.includes(v.fragment_id ?? fragmentOf.get(v.requirement_id) ?? ""),
        )
        .map((v) => ({ versionId: v.id, text: v.text })),
    };
  });

const CHECK_REFUSALS = {
  "42501": "forbidden",
  "23514": "ruleDoesNotApply",
  "23505": "already",
  AR001: "notValidated",
  AR040: "noWorkPackage",
  AR119: "notDecided",
  AR120: "passages",
} as const;
export type FindingCheckError = (typeof CHECK_REFUSALS)[keyof typeof CHECK_REFUSALS] | "invalid";

/** The deliverables a check created from a finding can go to: those of the project. */
export const findingCheckDeliverables = createServerFn({ method: "GET" })
  .validator(z.object({ projectId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    return all((from, to) =>
      supabase
        .from("deliverable")
        .select("id, title")
        .eq("project_id", data.projectId)
        .order("created_at")
        .range(from, to),
    );
  });

/**
 * Audit lot 5 (R82's last link): the check of a table finding a person decided on a requirement
 * that person validated, created through the existing path. Each value the finding computed on
 * becomes a proposed input citing its passage: the check has no result until a person validates
 * them.
 */
export const createCheckFromFinding = createServerFn({ method: "POST" })
  .validator(z.object({ findingId: z.uuid(), deliverableId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { data: checkId, error } = await supabase.rpc("create_check_from_finding", {
      p_finding_id: data.findingId,
      p_deliverable_id: data.deliverableId,
    });
    return error
      ? {
          ok: false as const,
          error: (CHECK_REFUSALS[error.code as keyof typeof CHECK_REFUSALS] ??
            "invalid") as FindingCheckError,
        }
      : { ok: true as const, checkId };
  });

/** The findings sorted as questions to the project manager, one sheet, in the active locale. */
export const exportReviewQuestions = createServerFn({ method: "POST" })
  .validator(z.object({ reviewId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const locale = negotiateLocale(getCookie(LOCALE_COOKIE), getRequestHeader("accept-language"));
    const run = await readRun(supabase, data.reviewId);
    if (!run) return { ok: false as const, error: "forbidden" as const };
    const file = await exportQuestions(run, locale);
    return { ok: true as const, ...file };
  });
