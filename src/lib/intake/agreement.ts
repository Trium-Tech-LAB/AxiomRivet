// R131: agreement between the kinds proposed at intake and the kinds people confirmed, as counts.
// Shared by the classification screen and `pnpm measure <project> --intake-agreement`. Client-safe:
// the rows come from `intake_agreement` (migration 20270211102400), which holds no file name,
// path, label or project.

export type AgreementOutcome = "confirmed" | "corrected" | "unconfirmed";

export type AgreementRow = {
  proposedKind: string | null;
  origin: string | null;
  model: string | null;
  promptVersion: string | null;
  outcome: AgreementOutcome;
  confirmedKind: string | null;
  files: number;
};

/** One line per proposed kind and origin: confirmed as proposed, corrected, left unconfirmed. */
export type AgreementLine = {
  proposedKind: string | null;
  origin: string | null;
  confirmed: number;
  corrected: number;
  unconfirmed: number;
  /** The kinds it was corrected to, with their counts, most frequent first. */
  correctedTo: { kind: string | null; files: number }[];
};

export function agreementLines(rows: AgreementRow[]): AgreementLine[] {
  const lines = new Map<string, AgreementLine>();
  for (const r of rows) {
    const key = `${r.proposedKind ?? ""}\t${r.origin ?? ""}`;
    let line = lines.get(key);
    if (!line) {
      line = {
        proposedKind: r.proposedKind,
        origin: r.origin,
        confirmed: 0,
        corrected: 0,
        unconfirmed: 0,
        correctedTo: [],
      };
      lines.set(key, line);
    }
    line[r.outcome] += r.files;
    if (r.outcome === "corrected") {
      const to = line.correctedTo.find((c) => c.kind === r.confirmedKind);
      if (to) to.files += r.files;
      else line.correctedTo.push({ kind: r.confirmedKind, files: r.files });
    }
  }
  for (const line of lines.values()) line.correctedTo.sort((a, b) => b.files - a.files);
  return [...lines.values()];
}

/** The totals over every line: proposals a person decided on, and how many stood. */
export function agreementTotals(rows: AgreementRow[]) {
  const sum = (o: AgreementOutcome, classified?: boolean) =>
    rows
      .filter(
        (r) =>
          r.outcome === o && (classified === undefined || (r.proposedKind !== null) === classified),
      )
      .reduce((n, r) => n + r.files, 0);
  return {
    confirmed: sum("confirmed"),
    corrected: sum("corrected", true),
    unclassifiedThenConfirmed: sum("corrected", false),
    unconfirmed: sum("unconfirmed"),
  };
}

/** Rows of the database function, renamed. */
export const agreementRow = (r: {
  proposed_kind: string | null;
  origin: string | null;
  model: string | null;
  prompt_version: string | null;
  outcome: string;
  confirmed_kind: string | null;
  files: number;
}): AgreementRow => ({
  proposedKind: r.proposed_kind,
  origin: r.origin,
  model: r.model,
  promptVersion: r.prompt_version,
  outcome: r.outcome as AgreementOutcome,
  confirmedKind: r.confirmed_kind,
  files: r.files,
});
