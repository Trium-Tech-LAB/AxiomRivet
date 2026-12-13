// `pnpm measure <project id> --intake-agreement` (R131): the kinds proposed at intake against the
// kinds people confirmed, as counts. No model call, never a file name, a path or a label: kinds,
// origins, model names, prompt versions and counts. Read under the owner's session, as the
// project's own screens are.
import {
  type AgreementRow,
  agreementLines,
  agreementRow,
  agreementTotals,
} from "../../src/lib/intake/agreement.ts";
import type { Db } from "../../tests/db/helpers.ts";

export async function intakeAgreement(db: Db, projectId: string): Promise<AgreementRow[]> {
  const { data, error } = await db.rpc("intake_agreement", { p_project_id: projectId });
  if (error) throw new Error("intake agreement failed", { cause: error.code });
  return (data ?? []).map(agreementRow);
}

const share = (k: number, n: number) =>
  n === 0 ? "0/0" : `${k}/${n} ${((100 * k) / n).toFixed(1)} %`;

export function formatAgreement(rows: AgreementRow[]): string[] {
  const t = agreementTotals(rows);
  const decided = t.confirmed + t.corrected;
  const out = [
    `intake_agreement: confirmed as proposed ${share(t.confirmed, decided)}, corrected ${t.corrected}, unclassified then confirmed ${t.unclassifiedThenConfirmed}, not confirmed ${t.unconfirmed}`,
  ];
  for (const l of agreementLines(rows)) {
    const to = l.correctedTo.map((c) => `${c.kind ?? "none"} ${c.files}`).join(", ");
    out.push(
      `  ${l.proposedKind ?? "unclassified"} by ${l.origin ?? "none"}: confirmed ${l.confirmed}, corrected ${l.corrected}${to ? ` (to ${to})` : ""}, not confirmed ${l.unconfirmed}`,
    );
  }
  const models = new Map<string, { confirmed: number; decided: number }>();
  for (const r of rows.filter((r) => r.origin === "model" && r.outcome !== "unconfirmed")) {
    const key = `${r.model} ${r.promptVersion}`;
    const m = models.get(key) ?? { confirmed: 0, decided: 0 };
    m.decided += r.files;
    if (r.outcome === "confirmed") m.confirmed += r.files;
    models.set(key, m);
  }
  for (const [key, m] of models)
    out.push(`  model ${key}: confirmed as proposed ${share(m.confirmed, m.decided)}`);
  out.push("calls: none made (counts only)");
  return out;
}
