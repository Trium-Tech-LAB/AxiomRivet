// Gate of step 15 (docs/PLAN-v1.md): share of drawing callouts whose zone, rendered and read by
// the local OCR, yields at least three words above the confidence floor. Counts only: no text,
// no file name, no image leaves this function.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../../src/lib/database.types.ts";
import {
  CONFIDENCE_FLOOR,
  calloutFor,
  calloutLines,
  ocr,
  renderZone,
  usableWords,
  zoneOf,
} from "../../src/lib/ocr/zone.ts";
import { all } from "./run.ts";
import { wilson } from "./wilson.ts";

/** Words a zone must yield to count as read. */
export const GATE_MIN_WORDS = 3;
/** The gate: under this share, steps 15 and 16 stop (docs/PLAN-v1.md). */
export const GATE_THRESHOLD = 0.5;

export type GateFigures = {
  callouts: number;
  read: number;
  /** Documents holding at least one callout: zones cluster by sheet. */
  documents: number;
  fromCallout: number;
  fromRectangle: number;
  readFromCallout: number;
  readFromRectangle: number;
  renderFailed: number;
  ocrFailed: number;
  medianWords: number;
  medianSeconds: number;
};

const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length === 0 ? 0 : (sorted[Math.ceil(sorted.length / 2) - 1] ?? 0);
};

export async function ocrGate(
  db: SupabaseClient<Database>,
  projectId: string,
): Promise<GateFigures> {
  const documents = await all((from, to) =>
    db
      .from("document")
      .select("id, storage_path")
      .eq("project_id", projectId)
      .eq("type", "annotated_pdf")
      .order("id")
      .range(from, to),
  );
  const figures: GateFigures = {
    callouts: 0,
    read: 0,
    documents: 0,
    fromCallout: 0,
    fromRectangle: 0,
    readFromCallout: 0,
    readFromRectangle: 0,
    renderFailed: 0,
    ocrFailed: 0,
    medianWords: 0,
    medianSeconds: 0,
  };
  const words: number[] = [];
  const seconds: number[] = [];
  for (const document of documents) {
    const comments = await all((from, to) =>
      db
        .from("comment")
        .select("anchor")
        .eq("document_id", document.id)
        .order("ordinal")
        .range(from, to),
    );
    const pinned = comments
      .map((c) => c.anchor as { kind?: string; page?: unknown; rect?: unknown })
      .filter((a) => a.kind === "pdf" && typeof a.page === "number" && Array.isArray(a.rect));
    if (pinned.length === 0 || !document.storage_path) continue;
    figures.callouts += pinned.length;
    const file = await db.storage.from("documents").download(document.storage_path);
    if (file.error || !file.data) {
      figures.renderFailed += pinned.length;
      continue;
    }
    figures.documents++;
    const bytes = new Uint8Array(await file.data.arrayBuffer());
    const lines = await calloutLines(bytes);
    for (const anchor of pinned) {
      const page = anchor.page as number;
      const rect = anchor.rect as number[];
      const zone = zoneOf(rect, calloutFor(lines, page, rect));
      if (!zone) {
        figures.renderFailed++;
        continue;
      }
      figures[zone.origin === "callout" ? "fromCallout" : "fromRectangle"]++;
      const started = performance.now();
      let png: Uint8Array;
      try {
        png = await renderZone(bytes, page, zone);
      } catch {
        figures.renderFailed++;
        continue;
      }
      let count: number;
      try {
        count = usableWords(await ocr(png)).length;
      } catch {
        figures.ocrFailed++;
        continue;
      }
      seconds.push((performance.now() - started) / 1000);
      words.push(count);
      if (count >= GATE_MIN_WORDS) {
        figures.read++;
        figures[zone.origin === "callout" ? "readFromCallout" : "readFromRectangle"]++;
      }
    }
  }
  figures.medianWords = median(words);
  figures.medianSeconds = Math.round(median(seconds) * 100) / 100;
  return figures;
}

/** The report lines of the gate: counts and ratios only. */
export function formatGate(f: GateFigures): string[] {
  const share = f.callouts === 0 ? 0 : f.read / f.callouts;
  const [lo, hi] = wilson(f.read, f.callouts);
  const pct = (x: number) => (x * 100).toFixed(1);
  return [
    `ocr_gate: callouts with at least ${GATE_MIN_WORDS} words above confidence ${CONFIDENCE_FLOOR}: ${f.read}/${f.callouts} ${pct(share)} % [${pct(lo)}–${pct(hi)}]`,
    `ocr_gate_zones: from callout line ${f.fromCallout} (read ${f.readFromCallout}), from rectangle ${f.fromRectangle} (read ${f.readFromRectangle}), documents ${f.documents}, render failed ${f.renderFailed}, ocr failed ${f.ocrFailed}`,
    `ocr_gate_detail: median usable words per zone ${f.medianWords}, median seconds per zone ${f.medianSeconds} (download excluded)`,
    `ocr_gate_decision: ${f.callouts > 0 && share >= GATE_THRESHOLD ? "passed" : "stopped"} (threshold ${GATE_THRESHOLD * 100} %)`,
  ];
}
