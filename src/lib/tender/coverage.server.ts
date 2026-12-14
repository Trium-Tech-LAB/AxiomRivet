// R88: the pricing coverage on the server. The baseline in force on a day and the rows of the
// pricing studies and take-offs are read under the caller's own session, set against each
// other per work package (coverage.ts), without a model and without the rule engine, and
// recorded by `record_tender_coverage`, which checks each finding against what its kind says.
import { leadingArticle } from "../baseline-review/articles";
import type { Json } from "../database.types";
import { splitRowText, tenderDesignation } from "./compare";
import {
  type CoverageFinding,
  compareCoverage,
  type PricingRow,
  type ReferenceArticle,
  type ReferenceRow,
} from "./coverage";
import { all, allIn, type Client, latestReading, type TenderReading } from "./reading.server";

const today = () => new Date().toISOString().slice(0, 10);
const short = (text: string | null) => (text === null ? null : [...text].slice(0, 50).join(""));
/** The first line of an article, or a whole row: an exact substring of its fragment. */
const headLine = (text: string) =>
  [...(text.split("\n").find((line) => line.trim()) ?? text)].slice(0, 300).join("");
const CITED = 5;

export type TenderCoverageView = {
  reading: TenderReading | null;
  /** The code of each work package a finding names. */
  workPackages: { id: string; code: string }[];
};

/** The latest reading of the pricing coverage. */
export async function readTenderCoverage(
  supabase: Client,
  projectId: string,
): Promise<TenderCoverageView> {
  const [reading, packages] = await Promise.all([
    latestReading(supabase, projectId, "pricing_coverage"),
    all((from, to) =>
      supabase
        .from("work_package")
        .select("id, code")
        .eq("project_id", projectId)
        .order("code")
        .range(from, to),
    ),
  ]);
  return { reading, workPackages: packages };
}

type Group = { cctp: string[]; dpgf: string[]; pricing: string[]; takeoff: string[] };
type FindingIn = {
  kind: CoverageFinding["kind"];
  work_package_id: string | null;
  ref: string;
  detail: Record<string, string | null>;
  sources: { side: "tender" | "baseline"; fragment_id: string; passage: string }[];
};

export type RunTenderCoverageResult =
  | { ok: true; readingId: string }
  | { ok: false; error: "forbidden" | "tooManyFindings" };

/**
 * Sets the pricing studies and the take-offs against the baseline in force on a day, work
 * package by work package, and records the reading. A piece of the tender file without a work
 * package is set against the pieces of the baseline that have none; when the baseline holds one
 * group only, against that group.
 */
export async function runTenderCoverage(
  supabase: Client,
  projectId: string,
  effectiveOn: string = today(),
): Promise<RunTenderCoverageResult> {
  const writes = await supabase.rpc("writes_tender", { p_project_id: projectId });
  if (writes.error) throw new Error(`writes_tender: ${writes.error.code}`);
  if (writes.data !== true) return { ok: false, error: "forbidden" };

  const inForce = await all((from, to) =>
    supabase
      .rpc("tender_baseline_pieces", {
        p_project_id: projectId,
        p_effective_on: effectiveOn,
        p_recorded_at: new Date().toISOString(),
      })
      .order("document_id")
      .range(from, to),
  );
  const [documents, pieces] = await Promise.all([
    allIn(
      inForce.map((d) => d.document_id),
      (chunk, from, to) =>
        supabase
          .from("document")
          .select("id, piece_kind, document_work_package(work_package_id)")
          .in("id", chunk)
          .in("piece_kind", ["cctp", "dpgf"])
          .order("id")
          .range(from, to),
    ),
    all((from, to) =>
      supabase
        .from("tender_piece")
        .select("id, kind, tender_piece_work_package(work_package_id)")
        .eq("project_id", projectId)
        .in("kind", ["pricing_study", "takeoff"])
        .order("seq")
        .range(from, to),
    ),
  ]);

  const groups = new Map<string, Group>();
  const group = (scope: string) => {
    const g = groups.get(scope) ?? { cctp: [], dpgf: [], pricing: [], takeoff: [] };
    groups.set(scope, g);
    return g;
  };
  for (const d of documents) {
    const scopes = d.document_work_package.map((l) => l.work_package_id);
    for (const scope of scopes.length ? scopes : ["common"])
      (d.piece_kind === "cctp" ? group(scope).cctp : group(scope).dpgf).push(d.id);
  }
  const baselineScopes = [...groups.keys()];
  let piecesWithoutWorkPackage = 0;
  let piecesWithoutBaseline = 0;
  for (const p of pieces) {
    let scopes = p.tender_piece_work_package.map((l) => l.work_package_id);
    if (scopes.length === 0) {
      // One group of baseline pieces: the piece can only be about it.
      if (baselineScopes.length === 1) scopes = baselineScopes;
      else if (baselineScopes.includes("common")) scopes = ["common"];
      else if (baselineScopes.length > 1) {
        piecesWithoutWorkPackage++;
        continue;
      }
    }
    // No CCTP and no DPGF in force for its work packages: nothing to set the piece against.
    const read = scopes.filter((scope) => groups.has(scope));
    if (read.length === 0) piecesWithoutBaseline++;
    for (const scope of read)
      (p.kind === "pricing_study" ? group(scope).pricing : group(scope).takeoff).push(p.id);
  }

  const used = [...groups.values()];
  const [fragments, rows] = await Promise.all([
    allIn([...new Set(used.flatMap((g) => [...g.cctp, ...g.dpgf]))], (chunk, from, to) =>
      supabase
        .from("live_fragment")
        .select("id, document_id, article, text, section_path, row_number")
        .in("document_id", chunk)
        .order("document_id")
        .order("ordinal")
        .order("part")
        .range(from, to),
    ),
    allIn([...new Set(used.flatMap((g) => [...g.pricing, ...g.takeoff]))], (chunk, from, to) =>
      supabase
        .from("tender_fragment")
        .select("id, piece_id, article, text, unit, quantity, price_state, price_mention")
        .in("piece_id", chunk)
        .not("row_number", "is", null)
        .order("piece_id")
        .order("ordinal")
        .range(from, to),
    ),
  ]);

  const findings: FindingIn[] = [];
  const counts: Record<string, number> = {
    groups: 0,
    pieces_without_work_package: piecesWithoutWorkPackage,
    pieces_without_baseline: piecesWithoutBaseline,
  };
  const cite = (side: "tender" | "baseline", cited: { id: string; text: string }[]) =>
    cited.slice(0, CITED).map((c) => ({ side, fragment_id: c.id, passage: headLine(c.text) }));
  for (const [scope, g] of groups) {
    counts.groups = (counts.groups ?? 0) + 1;
    const cctp: ReferenceArticle[] = fragments
      .filter((f) => g.cctp.includes(f.document_id))
      .map((f) => ({
        id: f.id,
        documentId: f.document_id,
        article: f.article,
        title: f.section_path.at(-1) ?? headLine(f.text),
        text: f.text,
      }));
    const dpgf: ReferenceRow[] = fragments
      .filter((f) => g.dpgf.includes(f.document_id) && f.row_number !== null)
      .map((f) => {
        const split = splitRowText(f.text);
        return {
          id: f.id,
          documentId: f.document_id,
          text: f.text,
          article: f.article ?? leadingArticle(split.designation),
          ...split,
        };
      });
    const tenderRows = (ids: string[]): PricingRow[] =>
      rows
        .filter((f) => ids.includes(f.piece_id))
        .map((f) => ({
          id: f.id,
          pieceId: f.piece_id,
          text: f.text,
          article: f.article,
          designation: tenderDesignation(f.text, f.quantity, f.unit),
          quantity: f.quantity,
          unit: f.unit,
          priceState: f.price_state,
          priceMention: f.price_mention,
        }));
    const result = compareCoverage({
      cctp,
      dpgf,
      pricing: tenderRows(g.pricing),
      takeoff: tenderRows(g.takeoff),
    });
    for (const [name, n] of Object.entries(result.counts)) {
      const key = name.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
      counts[key] = (counts[key] ?? 0) + n;
    }
    const workPackageId = scope === "common" ? null : scope;
    for (const f of result.findings) {
      const article: Record<string, string | null> = f.ref.startsWith("n:")
        ? { article: f.ref.slice(2) }
        : {};
      if (f.kind === "article_without_pricing_line")
        findings.push({
          kind: f.kind,
          work_package_id: workPackageId,
          ref: f.ref,
          detail: article,
          sources: cite("baseline", f.baseline),
        });
      else if (f.kind === "pricing_line_without_article")
        findings.push({
          kind: f.kind,
          work_package_id: workPackageId,
          ref: f.ref,
          detail: article,
          sources: cite("tender", [f.tender]),
        });
      else if (f.kind === "pricing_line_without_price" || f.kind === "pricing_line_with_mention")
        findings.push({
          kind: f.kind,
          work_package_id: workPackageId,
          ref: f.ref,
          detail:
            f.kind === "pricing_line_with_mention"
              ? { ...article, mention: short(f.tender.priceMention) }
              : article,
          sources: [...cite("tender", [f.tender]), ...cite("baseline", f.baseline)],
        });
      else if (
        f.kind === "quantity_differs" ||
        f.kind === "quantity_units_differ" ||
        f.kind === "pricing_quantity_not_compared"
      )
        findings.push({
          kind: f.kind,
          work_package_id: workPackageId,
          ref: f.ref,
          detail: {
            ...article,
            tender_quantity: short(f.tender.quantity),
            tender_unit: short(f.tender.unit),
            baseline_quantity: short(f.baseline.quantity),
            baseline_unit: short(f.baseline.unit),
          },
          sources: [...cite("tender", [f.tender]), ...cite("baseline", [f.baseline])],
        });
    }
  }
  if (findings.length > 3000) return { ok: false, error: "tooManyFindings" };

  const recorded = await supabase.rpc("record_tender_coverage", {
    p_project_id: projectId,
    p_effective_on: effectiveOn,
    p_findings: findings as unknown as Json,
    p_counts: counts,
  });
  if (recorded.error) {
    // A code only: the database's message may name a position, never a text, and is not shown.
    console.warn(`tender: a coverage reading was not recorded (${recorded.error.code})`);
    if (recorded.error.code === "42501") return { ok: false, error: "forbidden" };
    // The call ran out of time: more than the database checks and stores in one reading.
    if (recorded.error.code === "57014") return { ok: false, error: "tooManyFindings" };
    throw new Error(`record_tender_coverage: ${recorded.error.code}`);
  }
  return { ok: true, readingId: recorded.data };
}
