// Plain-text report. Only ids, counts and ratios: never comment or passage text.
import type { Reference } from "./reference.ts";
import { type Score, scoreTiming } from "./score.ts";
import { wilson } from "./wilson.ts";

const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
const list = (ids: string[]) => (ids.length ? ids.join(", ") : "none");

function rate(k: number, n: number) {
  const [lo, hi] = wilson(k, n);
  return `${k}/${n}  ${pct(k / n)}  Wilson 95% [${pct(lo)}, ${pct(hi)}]`;
}

export interface Report {
  lines: string[];
  /** 0 measured, 1 when a displayed citation fails the mechanical check. */
  exitCode: 0 | 1;
  /** Citations still to judge in the citations file. */
  pendingJudgements: number;
}

/** Measure 2 alone: the bench prints it for the scripted pipeline pass as well. */
export function measure2Lines(m2: Score["m2"]): string[] {
  const lines: string[] = [];
  const out = (line = "") => lines.push(line);
  out(`2. Right reference         ${m2.total === 0 ? "0/0" : rate(m2.right, m2.total)}`);
  if (m2.total === 0) out("   threshold >= 80%: not measured (no annotated row)");
  else {
    const proven = wilson(m2.right, m2.total)[0] >= 0.8;
    out(
      `   threshold >= 80%: ${m2.right / m2.total >= 0.8 ? "met" : "not met"} (demonstrated: ${proven ? "yes" : "no"})`,
    );
  }
  const part = (r: { right: number; total: number }) =>
    r.total === 0 ? "n/a" : `${r.right}/${r.total}`;
  out(`   with references: ${part(m2.withReference)}; no_reference: ${part(m2.noReference)}`);
  out(
    `   citation precision, rows with references: ${part({ right: m2.citationPrecision.numerator, total: m2.citationPrecision.denominator })} citations in an acceptable section`,
  );
  const categories = [
    "not_extracted",
    "no_assessment",
    "abstained",
    "model_error",
    "other_section",
    "cited_when_none_expected",
  ] as const;
  for (const c of categories) {
    const ids = m2.wrong.filter((w) => w.category === c).map((w) => w.id);
    if (ids.length) out(`   wrong, ${c}: ${ids.length} (${ids.join(", ")})`);
  }
  out(
    `   fragments with an empty section path: ${m2.emptySectionPath.numerator}/${m2.emptySectionPath.denominator}`,
  );
  out(
    `   splitting discrepancies (article differs, score unchanged): ${list(m2.splitDiscrepancies)}`,
  );
  return lines;
}

export function report(reference: Reference, s: Score): Report {
  const lines: string[] = [];
  const { m1, m2, m3 } = s;
  const out = (line = "") => lines.push(line);

  // 1. Extraction.
  const m1Met = m1.matched / m1.total >= 0.95 && m1.unreportedMisses.length === 0;
  const m1Proven = wilson(m1.matched, m1.total)[0] >= 0.95 && m1.unreportedMisses.length === 0;
  out(`1. Extraction              ${rate(m1.matched, m1.total)}`);
  out(
    `   threshold >= 95% and unreported misses = 0: ${m1Met ? "met" : "not met"} (demonstrated: ${m1Proven ? "yes" : "no"})`,
  );
  out(`   reported misses: ${list(m1.reportedMisses)}; refused sources: ${list(m1.refusedMisses)}`);
  out(`   unreported misses: ${m1.unreportedMisses.length} (${list(m1.unreportedMisses)})`);
  out(`   extra extracted comments, outside the ratio: ${m1.extras.length} (${list(m1.extras)})`);
  out();

  // 2. Right reference.
  lines.push(...measure2Lines(m2), "");

  // 3. Wrong citations displayed as valid.
  const wrong = m3.failures3a.length + m3.judgedWrong;
  out(`3. Wrong citations shown   ${m3.displayed === 0 ? "0/0" : rate(wrong, m3.displayed)}`);
  out(
    `   3a mechanical: ${m3.failures3a.length}/${m3.displayed} failing (${list(m3.failures3a.map((f) => `${f.label}:${f.reason}`))})`,
  );
  out(
    `   3b judged: ${m3.judgedWrong} wrong, ${m3.judgedOnTopic} on_topic, ${m3.pending.length} pending of ${m3.toJudge.length} to judge`,
  );
  if (m3.displayed === 0) out("   threshold 0: not measured (no citation displayed)");
  else if (m3.pending.length > 0)
    out(`   threshold 0: not established (${m3.pending.length} citations to judge)`);
  else {
    out(`   threshold 0: ${wrong === 0 ? "met" : "not met"}`);
    if (wrong === 0)
      out(
        `   0 out of ${m3.displayed} shows no zero, only an upper bound of roughly ${pct(3 / m3.displayed)}`,
      );
  }
  out();

  // 4. Time.
  const t = scoreTiming(reference.timing);
  out("4. Processing time     (one operator, self-reported, not blinded, no interval)");
  if (t.without && t.withTool && t.ratio !== null) {
    out(
      `   without tool: ${t.without.perComment.toFixed(2)} min/comment (${t.without.minutes} min, ${t.without.comments} comments)`,
    );
    out(
      `   with tool:    ${t.withTool.perComment.toFixed(2)} min/comment (${t.withTool.minutes} min, ${t.withTool.comments} comments)`,
    );
    out(
      `   ratio ${t.ratio.toFixed(2)}, threshold <= 0.50 (halved): ${t.ratio <= 0.5 ? "met" : "not met"}`,
    );
  } else out("   not recorded");
  out();

  // Diagnostics: no threshold in the PRD.
  const a = s.axes;
  const ratio = (k: number, n: number) => (n === 0 ? "n/a" : `${k}/${n}`);
  out("Diagnostics (no threshold)");
  out(
    `   technical_merit agreement: ${ratio(a.technicalMerit.numerator, a.technicalMerit.denominator)}`,
  );
  out(
    `   contract_status agreement: ${ratio(a.contractStatus.numerator, a.contractStatus.denominator)}`,
  );
  out(
    `   potentially_out_of_scope precision: ${ratio(a.outOfScope.truePositive, a.outOfScope.predicted)}, recall: ${ratio(a.outOfScope.truePositive, a.outOfScope.actual)}`,
  );

  return {
    lines,
    exitCode: m3.failures3a.length > 0 ? 1 : 0,
    pendingJudgements: m3.pending.length,
  };
}
