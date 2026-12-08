// The operator's sampled audit (R5b, evals/AUDIT.md), on the local database:
//   pnpm audit:sample --project <uuid> [--from <date>] [--to <date>] [--sizes <json>]
//     draws a campaign and prints its id and report. --from defaults to the end of the project's
//     previous campaign, --to to now. The database draws the seed;
//   --seed <n> (operator only) redraws a recorded campaign: the campaign records the seed as
//     given, and its report says it is not valid for a MEASUREMENT document;
//   pnpm audit:sample --report <campaign uuid>
//     prints the report of a campaign, counts only, for the release's MEASUREMENT document;
//   --cvcd (with either form) prints only its CVCD sample, judged against the thresholds of
//     evals/CVCD.md (R30, measurement M-CVCD): the results of the HVAC and smoke control work
//     packages;
//   --cfo the same for the electrical power work packages, evals/CFO.md (R56, M-CFO);
//   --cfa the same for the low-current work packages, evals/CFA.md (R63, M-CFA);
//   --sprinkler the same for the sprinkler work packages, evals/SPRINKLER.md (R70, M-sprinkler);
//   --piping the same for the piping work packages, evals/PIPING.md (R78, M-piping).
// Verdicts are recorded by a person on the project's audit screen, never here.
import { parseArgs } from "node:util";
import { CFA } from "../evals/lib/cfa.ts";
import { CFO } from "../evals/lib/cfo.ts";
import { CVCD } from "../evals/lib/cvcd.ts";
import { PIPING } from "../evals/lib/piping.ts";
import { SPRINKLER } from "../evals/lib/sprinkler.ts";
import { tradeReport } from "../evals/lib/trade-sample.ts";
import { reportMarkdown } from "../src/lib/sampled-audit/estimate.ts";
import {
  auditReport,
  auditReportByTrade,
  campaignFacts,
  createAudit,
} from "../src/lib/sampled-audit/sampled-audit.server.ts";
import { serviceClient } from "../src/lib/service.server.ts";

const { values } = parseArgs({
  options: {
    project: { type: "string" },
    from: { type: "string" },
    to: { type: "string" },
    seed: { type: "string" },
    sizes: { type: "string" },
    report: { type: "string" },
    cvcd: { type: "boolean" },
    cfo: { type: "boolean" },
    cfa: { type: "boolean" },
    sprinkler: { type: "boolean" },
    piping: { type: "boolean" },
  },
});

if (
  [values.cvcd, values.cfo, values.cfa, values.sprinkler, values.piping].filter(Boolean).length > 1
) {
  console.error("--cvcd, --cfo, --cfa, --sprinkler and --piping: one measurement at a time");
  process.exit(2);
}
const db = serviceClient();
let auditId = values.report;
if (!auditId) {
  if (!values.project) {
    console.error(
      "usage: pnpm audit:sample --project <uuid> [--from <date>] [--to <date>] [--sizes <json>] [--cvcd | --cfo | --cfa | --sprinkler | --piping]",
    );
    process.exit(2);
  }
  const created = await createAudit(db, {
    projectId: values.project,
    ...(values.from && { periodStart: new Date(values.from).toISOString() }),
    ...(values.to && { periodEnd: new Date(values.to).toISOString() }),
    ...(values.seed && { seed: Number(values.seed) }),
    ...(values.sizes && { sizes: JSON.parse(values.sizes) }),
  });
  if (!created.ok) {
    console.error(`sample refused: ${created.error}`);
    process.exit(1);
  }
  auditId = created.id;
  console.log(`campaign ${auditId}`);
}
let facts: Awaited<ReturnType<typeof campaignFacts>>;
try {
  facts = await campaignFacts(db, auditId);
} catch (error) {
  console.error(`campaign not found: ${(error as Error).message}`);
  process.exit(1);
}
const measure = values.cvcd
  ? CVCD
  : values.cfo
    ? CFO
    : values.cfa
      ? CFA
      : values.sprinkler
        ? SPRINKLER
        : values.piping
          ? PIPING
          : null;
process.stdout.write(
  measure
    ? tradeReport(measure, facts, await auditReportByTrade(db, auditId, measure.trades))
    : reportMarkdown(facts, await auditReport(db, auditId)),
);
