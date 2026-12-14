// R86: the tender file's own screen. Every read goes through the caller's session and the row
// policies; an account that does not read the tender file gets `null`, and the screen is absent.
import { createServerFn } from "@tanstack/react-start";
import { getCookie, getRequestHeader } from "@tanstack/react-start/server";
import { z } from "zod";
import { LOCALE_COOKIE, negotiateLocale } from "@/i18n";
import { INTAKE_LIMITS } from "../intake/archive";
import { serviceClient } from "../service.server";
import { requireUser } from "../supabase.server";
import { purgeExpiredUploads } from "../upload/batch.server";
import { createTenderAudit, readTenderAudits, recordTenderVerdict } from "./audit.server";
import { readOfferBeside } from "./beside.server";
import { readTenderComparison, recordTenderPair, runTenderComparison } from "./compare.server";
import { readTenderCoverage, runTenderCoverage } from "./coverage.server";
import {
  examineTenderDrop,
  examineTenderUploads,
  importTenderDrop,
  importTenderUploads,
  readTenderPieceFile,
  TENDER_UPLOADS_AT_ONCE,
  type TenderDecision,
  tenderDecisionSchema,
  tenderUploadsWaiting,
} from "./import.server";
import { TENDER_ITEM_FATES } from "./items";
import {
  advanceOfferRun,
  decideOfferItem,
  quoteOfferItems,
  readOfferItems,
  readTenderModelSetting,
  recordOfferFate,
  recordOfferItem,
  setTenderModelSetting,
  startOfferRun,
  stopOfferRun,
} from "./items.server";
import { TENDER_ITEM_KINDS, TENDER_STANDINGS } from "./kinds";
import {
  readTenderQuotes,
  recordPricedReference,
  recordQuoteDetail,
  runQuoteComparison,
  setQuoteLine,
} from "./quotes.server";
import {
  COMMON,
  TENDER_CHANGES,
  TENDER_DISMISS_REASONS,
  TENDER_PASSES,
  TENDER_TRIAGE,
} from "./register";
import {
  exportTenderHandover,
  exportTenderQuestions,
  readTenderHandover,
  readTenderRegister,
  triageTenderFinding,
} from "./register.server";
import { readTenderFile } from "./view.server";

/** The tender file of a project, or null for an account that does not read it. */
export const getTenderFile = createServerFn({ method: "GET" })
  .validator(z.object({ projectId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    return readTenderFile(supabase, data.projectId);
  });

async function readDrop(data: FormData) {
  const projectId = z.uuid().parse(data.get("projectId"));
  const files = data.getAll("file").filter((f): f is File => f instanceof File);
  const paths = data.getAll("path").map(String);
  if (files.length === 0) return { projectId, error: "missingFile" as const };
  // Refused before anything is read: the request itself is bounded by the drop's limits.
  if (
    files.length > INTAKE_LIMITS.maxFiles ||
    files.reduce((n, f) => n + f.size, 0) > INTAKE_LIMITS.maxTotalBytes
  )
    return { projectId, error: "dropTooLarge" as const };
  const dropped = await Promise.all(
    files.map(async (file, i) => ({
      path: paths[i] || file.name,
      bytes: new Uint8Array(await file.arrayBuffer()),
    })),
  );
  return { projectId, dropped, error: null };
}

const formData = (data: unknown) => {
  if (!(data instanceof FormData)) throw new Error("Expected form data");
  return data;
};

/** What each file of a drop is, by rules only. Nothing is stored. */
export const examineTenderDropFn = createServerFn({ method: "POST" })
  .validator(formData)
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const drop = await readDrop(data);
    if (drop.error) return { ok: false as const, error: drop.error };
    return examineTenderDrop(supabase, drop.projectId, drop.dropped);
  });

/** The same files again, with the person's decision for each one they keep. */
export const importTenderDropFn = createServerFn({ method: "POST" })
  .validator(formData)
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const drop = await readDrop(data);
    if (drop.error) return { ok: false as const, error: drop.error };
    const decisions = z
      .array(tenderDecisionSchema)
      .max(INTAKE_LIMITS.maxFiles)
      .parse(JSON.parse(String(data.get("decisions") ?? "[]"))) as TenderDecision[];
    return importTenderDrop(supabase, drop.projectId, drop.dropped, decisions);
  });

/** R137: the files the caller sent through the API for this tender file, or null. */
export const getTenderUploadsFn = createServerFn({ method: "GET" })
  .validator(z.object({ projectId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    // Price documents nobody confirmed leave the server at their expiry, as an opening purges
    // them; the error's text is not logged.
    await purgeExpiredUploads(serviceClient()).catch(() =>
      console.warn("upload: expired batches not purged"),
    );
    return tenderUploadsWaiting(supabase, data.projectId);
  });

const picked = z
  .array(z.object({ batchId: z.uuid(), ordinal: z.number().int().min(0) }))
  .min(1)
  .max(TENDER_UPLOADS_AT_ONCE);

/** R137: files sent through the API, examined as a drop is: by rules only, nothing stored. */
export const examineTenderUploadsFn = createServerFn({ method: "POST" })
  .validator(z.object({ projectId: z.uuid(), picked }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    return examineTenderUploads(supabase, data.projectId, data.picked);
  });

/** R137: the same files, with the person's decision for each one they keep. */
export const importTenderUploadsFn = createServerFn({ method: "POST" })
  .validator(
    z.object({
      projectId: z.uuid(),
      picked,
      decisions: z.array(tenderDecisionSchema).max(TENDER_UPLOADS_AT_ONCE),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    return importTenderUploads(
      supabase,
      data.projectId,
      data.picked,
      data.decisions as TenderDecision[],
    );
  });

/** `AR120`: the account is not an internal member reading the whole project. */
type ReaderError = "forbidden" | "notFullMember" | "alreadyNamed";

const reader = z.object({ projectId: z.uuid(), userId: z.uuid() });

export const grantTenderReaderFn = createServerFn({ method: "POST" })
  .validator(reader)
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("grant_tender_reader", {
      p_project_id: data.projectId,
      p_user_id: data.userId,
    });
    if (!error) return { ok: true as const };
    const code: ReaderError =
      error.code === "AR120"
        ? "notFullMember"
        : error.code === "23505"
          ? "alreadyNamed"
          : "forbidden";
    return { ok: false as const, error: code };
  });

export const withdrawTenderReaderFn = createServerFn({ method: "POST" })
  .validator(reader)
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("withdraw_tender_reader", {
      p_project_id: data.projectId,
      p_user_id: data.userId,
    });
    if (!error) return { ok: true as const };
    return { ok: false as const, error: "forbidden" as ReaderError };
  });

/** A person corrects whether a piece was kept internal or handed to the client: another row. */
export const recordTenderStandingFn = createServerFn({ method: "POST" })
  .validator(z.object({ pieceId: z.uuid(), standing: z.enum(TENDER_STANDINGS) }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("record_tender_standing", {
      p_piece_id: data.pieceId,
      p_standing: data.standing,
    });
    if (!error) return { ok: true as const };
    return { ok: false as const, error: "forbidden" as const };
  });

/**
 * The stored file of a piece, checked against the caller's session on this very request and
 * returned as bytes: no link to a tender file is ever issued.
 */
export const downloadTenderPieceFn = createServerFn({ method: "POST" })
  .validator(z.object({ pieceId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const file = await readTenderPieceFile(supabase, data.pieceId);
    if (!file) return { ok: false as const, error: "forbidden" as const };
    return {
      ok: true as const,
      fileName: file.fileName,
      base64: Buffer.from(file.bytes).toString("base64"),
    };
  });

const day = z.iso.date();

/**
 * R87: the pairs at a day and the latest reading, or null for an account that does not read the
 * tender file.
 */
export const getTenderComparison = createServerFn({ method: "GET" })
  .validator(z.object({ projectId: z.uuid(), effectiveOn: day.optional() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const reads = await supabase.rpc("reads_tender", { p_project_id: data.projectId });
    if (reads.error || reads.data !== true) return null;
    return readTenderComparison(supabase, data.projectId, data.effectiveOn);
  });

/** A person pairs a tender piece with a signed one, says it has none, or undoes the decision. */
export const recordTenderPairFn = createServerFn({ method: "POST" })
  .validator(
    z.object({
      pieceId: z.uuid(),
      decision: z.enum(["paired", "no_counterpart", "undecided"]),
      documentId: z.uuid().nullish(),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    return recordTenderPair(supabase, data.pieceId, data.decision, data.documentId ?? null);
  });

/** Compares the confirmed pairs at a day and records the reading. */
export const runTenderComparisonFn = createServerFn({ method: "POST" })
  .validator(z.object({ projectId: z.uuid(), effectiveOn: day }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const result = await runTenderComparison(supabase, data.projectId, data.effectiveOn);
    return result.ok ? { ok: true as const } : result;
  });

/**
 * R88: the latest reading of the pricing coverage, or null for an account that does not read
 * the tender file.
 */
export const getTenderCoverage = createServerFn({ method: "GET" })
  .validator(z.object({ projectId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const reads = await supabase.rpc("reads_tender", { p_project_id: data.projectId });
    if (reads.error || reads.data !== true) return null;
    return readTenderCoverage(supabase, data.projectId);
  });

/** Sets the pricing studies and the take-offs against the baseline at a day, and records it. */
export const runTenderCoverageFn = createServerFn({ method: "POST" })
  .validator(z.object({ projectId: z.uuid(), effectiveOn: day }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const result = await runTenderCoverage(supabase, data.projectId, data.effectiveOn);
    return result.ok ? { ok: true as const } : result;
  });

/** What the address of the register may ask for; anything else is read as "all". */
export const registerFilter = z.object({
  status: z.enum(TENDER_TRIAGE).optional(),
  pass: z.enum(TENDER_PASSES).optional(),
  change: z.enum(TENDER_CHANGES).optional(),
  workPackage: z.union([z.uuid(), z.literal(COMMON)]).optional(),
  listed: z.enum(["gaps", "information"]).optional(),
});

/**
 * R89: the tender register, or null for an account that does not read the tender file.
 */
export const getTenderRegister = createServerFn({ method: "GET" })
  .validator(
    z.object({
      projectId: z.uuid(),
      filter: registerFilter.optional(),
      page: z.number().int().min(0).max(100_000).optional(),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const reads = await supabase.rpc("reads_tender", { p_project_id: data.projectId });
    if (reads.error || reads.data !== true) return null;
    return readTenderRegister(supabase, data.projectId, data.filter, data.page);
  });

/** A person gives a status to a finding: another row, the earlier ones stay readable. */
export const triageTenderFindingFn = createServerFn({ method: "POST" })
  .validator(
    z.object({
      findingId: z.uuid(),
      status: z.enum(TENDER_TRIAGE),
      reason: z.enum(TENDER_DISMISS_REASONS).nullable(),
      note: z.string().trim().max(2000).nullable(),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    return triageTenderFinding(supabase, {
      ...data,
      reason: data.status === "dismissed" ? data.reason : null,
      note: data.note || null,
    });
  });

const activeLocale = () =>
  negotiateLocale(getCookie(LOCALE_COOKIE), getRequestHeader("accept-language"));

/** The questions to the project manager, the contract side only, for a reader of the tender file. */
export const exportTenderQuestionsFn = createServerFn({ method: "POST" })
  .validator(z.object({ projectId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const reads = await supabase.rpc("reads_tender", { p_project_id: data.projectId });
    if (reads.error || reads.data !== true) return { ok: false as const, error: "forbidden" };
    const file = await exportTenderQuestions(supabase, data.projectId, activeLocale());
    return { ok: true as const, ...file };
  });

/** R89: the handover sheet, or null for an account that does not read the tender file. */
export const getTenderHandover = createServerFn({ method: "GET" })
  .validator(z.object({ projectId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const reads = await supabase.rpc("reads_tender", { p_project_id: data.projectId });
    if (reads.error || reads.data !== true) return null;
    return readTenderHandover(supabase, data.projectId);
  });

/** The handover sheet as a file, headed as internal, for a reader of the tender file. */
export const exportTenderHandoverFn = createServerFn({ method: "POST" })
  .validator(z.object({ projectId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const reads = await supabase.rpc("reads_tender", { p_project_id: data.projectId });
    if (reads.error || reads.data !== true) return { ok: false as const, error: "forbidden" };
    const file = await exportTenderHandover(supabase, data.projectId, activeLocale());
    return { ok: true as const, ...file };
  });

export const TENDER_AUDIT_VERDICTS = ["agreed", "wrong", "missed"] as const;

/**
 * R89b: the sampled audit of the tender file's findings. Null for an account that does not read
 * the tender file; `allowed: false` for a reader who does not run audits.
 */
export const getTenderAudits = createServerFn({ method: "GET" })
  .validator(z.object({ projectId: z.uuid(), auditId: z.uuid().optional() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const reads = await supabase.rpc("reads_tender", { p_project_id: data.projectId });
    if (reads.error || reads.data !== true) return null;
    return readTenderAudits(supabase, data.projectId, data.auditId);
  });

/** Draws a campaign: neither its period nor its seed is the caller's. */
export const createTenderAuditFn = createServerFn({ method: "POST" })
  .validator(z.object({ projectId: z.uuid() }))
  .handler(async ({ data }) => createTenderAudit((await requireUser()).supabase, data.projectId));

export const recordTenderVerdictFn = createServerFn({ method: "POST" })
  .validator(z.object({ itemId: z.uuid(), verdict: z.enum(TENDER_AUDIT_VERDICTS) }))
  .handler(async ({ data }) =>
    recordTenderVerdict((await requireUser()).supabase, data.itemId, data.verdict),
  );

// --- R90: the offer assumptions register -----------------------------------------------------------

/** The register of a project, or null for an account that does not read the tender file. */
export const getOfferItems = createServerFn({ method: "GET" })
  .validator(z.object({ projectId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    return readOfferItems(supabase, data.projectId);
  });

const itemInput = z.object({
  kind: z.enum(TENDER_ITEM_KINDS),
  text: z.string().trim().min(1).max(1000),
  workPackageIds: z.array(z.uuid()).max(200),
  article: z.string().trim().max(100),
  equipmentTag: z.string().trim().max(100),
});

export const recordOfferItemFn = createServerFn({ method: "POST" })
  .validator(
    itemInput.extend({
      projectId: z.uuid(),
      pieceId: z.uuid().nullable(),
      passage: z.string().max(2000),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    return recordOfferItem(supabase, data.projectId, data);
  });

export const decideOfferItemFn = createServerFn({ method: "POST" })
  .validator(itemInput.extend({ itemId: z.uuid(), status: z.enum(["validated", "rejected"]) }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    return decideOfferItem(supabase, data.itemId, data.status, data);
  });

export const recordOfferFateFn = createServerFn({ method: "POST" })
  .validator(
    z.object({
      itemId: z.uuid(),
      fate: z.enum(TENDER_ITEM_FATES),
      documentId: z.uuid().nullable(),
      passage: z.string().trim().max(2000),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    return recordOfferFate(
      supabase,
      data.itemId,
      data.fate,
      data.documentId && data.passage
        ? { documentId: data.documentId, passage: data.passage }
        : null,
    );
  });

const runPieces = z.object({ projectId: z.uuid(), pieceIds: z.array(z.uuid()).min(1).max(500) });

/** The quote of a run on the chosen pieces: nothing is sent to a model. */
export const quoteOfferItemsFn = createServerFn({ method: "POST" })
  .validator(runPieces)
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    return quoteOfferItems(supabase, data.projectId, data.pieceIds);
  });

export const startOfferRunFn = createServerFn({ method: "POST" })
  .validator(
    runPieces.extend({
      callCap: z.number().int().min(1).max(100000),
      model: z.string().min(1).max(200),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    return startOfferRun(
      supabase,
      data.projectId,
      data.pieceIds,
      data.callCap,
      undefined,
      data.model,
    );
  });

/** A bounded batch of calls of an open run; the screen asks again while it stays open. */
export const advanceOfferRunFn = createServerFn({ method: "POST" })
  .validator(z.object({ runId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    return advanceOfferRun(supabase, data.runId);
  });

export const stopOfferRunFn = createServerFn({ method: "POST" })
  .validator(z.object({ runId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    return { ok: await stopOfferRun(supabase, data.runId) };
  });

// --- R91: the priced equipment ---------------------------------------------------------------------

/** The quotes of a project, or null for an account that does not read the tender file. */
export const getTenderQuotes = createServerFn({ method: "GET" })
  .validator(z.object({ projectId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    return readTenderQuotes(supabase, data.projectId);
  });

const optionalDay = z.iso.date().nullable();

export const recordQuoteDetailFn = createServerFn({ method: "POST" })
  .validator(
    z.object({
      pieceId: z.uuid(),
      supplierReference: z.string().trim().max(100),
      quotedOn: optionalDay,
      validUntil: optionalDay,
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    return recordQuoteDetail(supabase, data);
  });

export const setQuoteLineFn = createServerFn({ method: "POST" })
  .validator(z.object({ pieceId: z.uuid(), equipmentId: z.uuid(), linked: z.boolean() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    return setQuoteLine(supabase, data);
  });

export const recordPricedReferenceFn = createServerFn({ method: "POST" })
  .validator(z.object({ equipmentId: z.uuid(), reference: z.string().trim().max(100) }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    return recordPricedReference(supabase, data);
  });

/** One call for one linked quote, behind the deployment's setting. */
export const runQuoteComparisonFn = createServerFn({ method: "POST" })
  .validator(z.object({ pieceId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    return runQuoteComparison(supabase, data.pieceId);
  });

/** The deployment's setting, for a deployment administrator; null for anyone else. */
export const getTenderModelSetting = createServerFn({ method: "GET" }).handler(async () => {
  const { supabase } = await requireUser();
  return readTenderModelSetting(supabase);
});

export const setTenderModelSettingFn = createServerFn({ method: "POST" })
  .validator(z.object({ enabled: z.boolean(), operatorName: z.string().trim().min(1).max(200) }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    return setTenderModelSetting(supabase, data.enabled, data.operatorName);
  });

// --- R92: the offer beside day-to-day work --------------------------------------------------------

/**
 * What of the offer shares an article number or an equipment tag with the contract fragments a
 * remark's assessment cites, or a change order writes; null for an account that does not read the
 * tender file.
 */
export const getOfferBeside = createServerFn({ method: "GET" })
  .validator(
    z.union([
      z.object({ projectId: z.uuid(), assessmentId: z.uuid() }),
      z.object({ projectId: z.uuid(), changeOrderId: z.uuid() }),
    ]),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    return readOfferBeside(
      supabase,
      data.projectId,
      "assessmentId" in data
        ? { assessmentId: data.assessmentId }
        : { changeOrderId: data.changeOrderId },
    );
  });
