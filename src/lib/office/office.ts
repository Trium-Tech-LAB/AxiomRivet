import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { FormCheck } from "../deposit-check/deposit-check.server";
import { readDepositFile } from "../execution/import.server";
import { hoursOffered, readOrders } from "../orders/orders.server";
import { CAUSES } from "../refusals/list";
import { nextIndexName } from "../register/rank";
import { serviceClient } from "../service.server";
import { isExternalAccount as isExternal } from "../shell.server";
import { readUpload, sha256 } from "../specification/import.server";
import { requireUser } from "../supabase.server";
import { all } from "../tags/tags.server";
import { cleanText } from "../text";
import { outcome } from "../workflow/workflow";
import type {
  AnalysisKind,
  AnalysisState,
  Difference,
  OfficeAnalysis,
  ProposedItem,
  TableGap,
} from "./analyses";
import { readDepositOnArrival, recordOurDepositReading } from "./arrival.server";
import { advanceArrivalsSoon } from "./arrival-queue.server";
import { depositContentType } from "./content-type";
import { depositSent, depositsWaiting } from "./deposit-sent.server";
import { noExchange, officePackages, readExchanges } from "./office.server";

/** An account of an external design office, on every project of the deployment (R11, D9). */
export const isExternalAccount = createServerFn({ method: "GET" }).handler(async () => {
  const { supabase } = await requireUser();
  return isExternal(supabase);
});

/**
 * The design office's own view: its orders (R13), its entries, the one action due, our returns,
 * the rework, and whether a deposit states its hours (the entry's order carries the accepted
 * clause).
 */
export const getOfficeWork = createServerFn({ method: "GET" })
  .validator(z.object({ projectId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const work = await supabase.rpc("design_office_work", { p_project_id: data.projectId });
    if (work.error) throw new Error(work.error.message);
    const ids = work.data.map((w) => w.entry_id);
    // The analyses queued on deposits go on while the office looks (and after a restart).
    advanceArrivalsSoon();
    const [entries, deposited, exchanges, orders, sent, readings, additions, packages, analyses] =
      await Promise.all([
        supabase.from("register_entry").select("id, code, title, kind").in("id", ids),
        supabase
          .from("register_index_event")
          .select("entry_id, index_label")
          .in("entry_id", ids)
          .eq("kind", "deposited"),
        readExchanges(supabase, ids, false),
        readOrders(supabase, data.projectId),
        // R138: the files the person sent through the API for its deposits, waiting here.
        depositsWaiting(supabase, data.projectId),
        // R143: the server's reading of each deposit, the entries the office added, and the work
        // packages it may add an entry on.
        // Every page: the API returns 1,000 rows at most, and each function orders its rows fully.
        all((from, to) =>
          supabase.rpc("design_office_readings", { p_project_id: data.projectId }).range(from, to),
        ),
        all((from, to) =>
          supabase.rpc("design_office_additions", { p_project_id: data.projectId }).range(from, to),
        ),
        officePackages(supabase, data.projectId),
        // Every automatic finding on its own indices (R143), never a decision of ours.
        all((from, to) =>
          supabase.rpc("design_office_findings", { p_project_id: data.projectId }).range(from, to),
        ),
      ]);
    const hours = hoursOffered(orders);
    for (const r of [entries, deposited]) if (r.error) throw new Error(r.error.message);
    const entriesOf = work.data.map((w) => {
      const entry = entries.data?.find((e) => e.id === w.entry_id);
      return {
        entryId: w.entry_id,
        code: entry?.code ?? "",
        title: entry?.title ?? "",
        index: w.index_label,
        holder: w.holder as "us" | "design_office" | "project_manager" | null,
        due: w.due,
        // After a return of ours the same index is drafted again; once deposited, the next one.
        suggested:
          w.index_label &&
          !deposited.data?.some((d) => d.entry_id === w.entry_id && d.index_label === w.index_label)
            ? w.index_label
            : nextIndexName(w.index_label),
        exchange: exchanges.get(w.entry_id) ?? noExchange(),
        hours: hours.has(w.entry_id),
        readings: readings
          .filter((r) => r.entry_id === w.entry_id)
          .map((r) => ({
            index: r.index_label,
            outcome: r.outcome as "read" | "not_read" | "waiting",
            reason: r.reason,
            notRead: r.not_read_count,
            formCheck: r.form_check as FormCheck | null,
            at: r.read_at,
            order: Number(r.deposit_seq),
          })),
        added: addedState(additions, w.entry_id),
        analyses: analyses
          .filter((a) => a.entry_id === w.entry_id && a.state !== "superseded")
          .map(
            (a): OfficeAnalysis => ({
              id: a.analysis_id,
              index: a.index_label,
              kind: a.kind as AnalysisKind,
              state: a.state as AnalysisState,
              checks: (a.counts as { checks?: number }).checks ?? null,
              notRun: (a.counts as { notRun?: number }).notRun ?? 0,
              gaps: a.findings as unknown as TableGap[],
              items: a.items as unknown as ProposedItem[],
              occurrences: a.occurrences,
              differences: a.differences as unknown as Difference[],
              at: a.at,
            }),
          ),
        sent: sent
          .filter((f) => f.entry_id === w.entry_id)
          .map((f) => ({
            batchId: f.batch_id,
            ordinal: f.ordinal,
            path: f.path,
            index: f.index_label,
            hours: f.declared_hours === null ? null : Number(f.declared_hours),
            tokenName: f.token_name,
            expiresAt: f.expires_at,
          })),
      };
    });
    // An entry we refused leaves the office's work; it reads the refusal and its reason here.
    const refused = additions
      .filter((a) => a.decision === "refused")
      .map((a) => ({ entryId: a.entry_id, code: a.code, title: a.title, reason: a.reason ?? "" }));
    return { orders, entries: entriesOf, refused, packages };
  });

/**
 * The file of a new index of the office's entry. The bytes are stored by the server, at their
 * digest, once the office's own session shows the index is due; the database then checks the
 * deposit again under its lock.
 */
export const depositIndex = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    if (!(data instanceof FormData)) throw new Error("Expected form data");
    return data;
  })
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const entryId = z.uuid().parse(data.get("entryId"));
    const index = z.string().trim().min(1).max(50).parse(data.get("index"));
    // Offered only under the order's accepted clause; the database checks it again.
    const hours = z.coerce
      .number()
      .min(0)
      .max(10000)
      .optional()
      .parse(data.get("hours") || undefined);
    const upload = await readUpload(data);
    if (upload.error !== null) return { ok: false as const, error: upload.error };
    const work = await supabase.rpc("design_office_work", { p_project_id: upload.projectId });
    if (work.error) throw new Error(work.error.message);
    if (!work.data.some((w) => w.entry_id === entryId && w.due))
      return { ok: false as const, error: "wrongStage" as const };
    const digest = sha256(upload.bytes);
    // The service role writes the bytes only: the office has no Storage write of its own, and the
    // path is the digest the server computed, so no object can be planted under another name.
    const stored = await serviceClient()
      .storage.from("documents")
      .upload(`${upload.projectId}/${digest}`, upload.bytes, {
        contentType: depositContentType(upload.file.name),
      });
    if (stored.error && !/exists/i.test(stored.error.message))
      throw new Error(stored.error.message);
    const { error } = await supabase.rpc("deposit_index_file", {
      p_entry_id: entryId,
      p_index: index.normalize("NFC"),
      p_file_name: cleanText(upload.file.name).trim().slice(0, 255) || "index",
      p_sha256: digest,
      p_byte_size: upload.bytes.length,
      p_declared_hours: hours,
    });
    // R143: the server reads the deposit on arrival; the design office sees the outcome.
    if (!error) await readDepositOnArrival(entryId, index.normalize("NFC"));
    return outcome(error);
  });

/** R143: an entry the office added: awaiting our confirmation, confirmed, or refused. */
function addedState(
  additions: { entry_id: string; decision: string | null }[],
  entryId: string,
): "pending" | "confirmed" | "refused" | null {
  const added = additions.find((a) => a.entry_id === entryId);
  if (!added) return null;
  return added.decision === "confirmed" || added.decision === "refused"
    ? added.decision
    : "pending";
}

/** R138: deposits a file the person sent through the API (deposit-sent.server.ts). */
export const depositSentFile = createServerFn({ method: "POST" })
  .validator(z.object({ projectId: z.uuid(), batchId: z.uuid(), ordinal: z.number().int().min(0) }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    return depositSent(supabase, data.projectId, data.batchId, data.ordinal);
  });

export const replyRemark = createServerFn({ method: "POST" })
  .validator(z.object({ remarkId: z.uuid(), body: z.string().trim().min(1).max(4000) }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("reply_index_remark", {
      p_remark_id: data.remarkId,
      p_body: data.body,
    });
    return outcome(error);
  });

/** Our return of an index at verification or approval: its cause (R12b), reason and remarks. */
export const returnIndex = createServerFn({ method: "POST" })
  .validator(
    z.object({
      entryId: z.uuid(),
      kind: z.enum(["verification_returned", "approval_returned"]),
      cause: z.enum(CAUSES.index_returned),
      reason: z.string().trim().min(1).max(2000),
      remarks: z.array(z.string().trim().min(1).max(4000)).max(200),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("return_index", {
      p_entry_id: data.entryId,
      p_kind: data.kind,
      p_reason: data.reason,
      p_remarks: data.remarks,
      p_cause: data.cause,
    });
    return outcome(error);
  });

export const sendRework = createServerFn({ method: "POST" })
  .validator(z.object({ entryId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("send_rework_package", { p_entry_id: data.entryId });
    return outcome(error);
  });

export const decideRemarkLink = createServerFn({ method: "POST" })
  .validator(
    z.object({
      fromId: z.uuid(),
      toId: z.uuid(),
      decision: z.enum(["confirmed", "rejected"]),
      score: z.number().min(0).max(1),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("decide_index_remark_link", {
      p_from_remark_id: data.fromId,
      p_to_remark_id: data.toId,
      p_decision: data.decision,
      p_score: data.score,
    });
    return outcome(error);
  });

/** Our side reads a deposited file: imported as the execution document of its index (R15). */
export const readDepositFn = createServerFn({ method: "POST" })
  .validator(z.object({ fileId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const result = await readDepositFile(supabase, data.fileId);
    if (result.ok) {
      // A design office's deposit whose reading on arrival failed: its reading and analyses go on.
      await recordOurDepositReading(data.fileId);
      return { ok: true as const };
    }
    return {
      ok: false as const,
      error: result.error === "unknownEntry" ? ("wrongStage" as const) : result.error,
    };
  });
