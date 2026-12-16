// R143: our side's view of the analyses run on the design office's deposits, read under our own
// row-level security, and "Run again" on a run that failed or waited for the monthly cap.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireUser } from "../supabase.server";
import { all, allIn } from "../tags/tags.server";
import type { AnalysisKind, AnalysisState, TableGap } from "./analyses";
import { advanceArrivalsSoon } from "./arrival-queue.server";

const STATE: Record<string, AnalysisState> = {
  started: "running",
  requeued: "running",
  requested: "running",
  done: "done",
  not_applicable: "not_applicable",
  waiting_cap: "waiting",
  failed: "failed",
  superseded: "superseded",
};

export const getArrivalAnalyses = createServerFn({ method: "GET" })
  .validator(z.object({ projectId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    // The queue goes on while we look (and after a restart).
    advanceArrivalsSoon();
    const analyses = await all((from, to) =>
      supabase
        .from("arrival_analysis")
        .select("id, entry_id, file_id, kind, created_at")
        .eq("project_id", data.projectId)
        .order("created_at", { ascending: false })
        .range(from, to),
    );
    const ids = analyses.map((a) => a.id);
    const [attempts, findings, entries, files] = await Promise.all([
      allIn(ids, (chunk, from, to) =>
        supabase
          .from("arrival_attempt")
          .select("analysis_id, seq, outcome, counts")
          .in("analysis_id", chunk)
          .order("seq", { ascending: false })
          .range(from, to),
      ),
      allIn(ids, (chunk, from, to) =>
        supabase
          .from("arrival_finding")
          .select("id, analysis_id, ordinal, detail, sources")
          .in("analysis_id", chunk)
          .order("ordinal")
          .range(from, to),
      ),
      allIn([...new Set(analyses.map((a) => a.entry_id))], (chunk, from, to) =>
        supabase.from("register_entry").select("id, code").in("id", chunk).range(from, to),
      ),
      allIn([...new Set(analyses.map((a) => a.file_id))], (chunk, from, to) =>
        supabase.from("index_file").select("id, index_label").in("id", chunk).range(from, to),
      ),
    ]);
    const latest = new Map<string, (typeof attempts)[number]>();
    for (const a of attempts) if (!latest.has(a.analysis_id)) latest.set(a.analysis_id, a);
    const codeOf = new Map(entries.map((e) => [e.id, e.code]));
    const indexOf = new Map(files.map((f) => [f.id, f.index_label]));
    return analyses
      .map((a) => {
        const last = latest.get(a.id);
        return {
          id: a.id,
          code: codeOf.get(a.entry_id) ?? "",
          index: indexOf.get(a.file_id) ?? "",
          kind: a.kind as AnalysisKind,
          state: last ? (STATE[last.outcome] ?? "failed") : ("running" as AnalysisState),
          checks: Number((last?.counts as { checks?: number } | undefined)?.checks ?? 0),
          notRun: Number((last?.counts as { notRun?: number } | undefined)?.notRun ?? 0),
          gaps: findings
            .filter((f) => f.analysis_id === a.id)
            .map((f) => ({ id: f.id, ...(f as unknown as TableGap) })),
        };
      })
      .filter((a) => a.state !== "superseded");
  });

export const requestArrivalAnalysisFn = createServerFn({ method: "POST" })
  .validator(z.object({ analysisId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("request_arrival_analysis", {
      p_analysis_id: data.analysisId,
    });
    if (error?.code === "42501") return { ok: false as const, error: "forbidden" as const };
    if (error?.code === "AR287") return { ok: false as const, error: "notRunnable" as const };
    if (error) throw new Error(error.message);
    advanceArrivalsSoon();
    return { ok: true as const };
  });
