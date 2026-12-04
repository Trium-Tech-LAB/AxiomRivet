// The operator's sampled audit (R5b, evals/AUDIT.md), on the local database:
//   pnpm audit:sample --project <uuid> --from <date> --to <date> [--seed <n>] [--sizes <json>]
//     draws a campaign with a recorded seed and prints its id and report;
//   pnpm audit:sample --report <campaign uuid>
//     prints the report of a campaign, counts only, for the release's MEASUREMENT document.
// Verdicts are recorded by a person on the project's audit screen, never here.
import { parseArgs } from "node:util";
import { reportMarkdown } from "../src/lib/sampled-audit/estimate.ts";
import { auditReport, createAudit } from "../src/lib/sampled-audit/sampled-audit.server.ts";
import { serviceClient } from "../src/lib/service.server.ts";

const { values } = parseArgs({
  options: {
    project: { type: "string" },
    from: { type: "string" },
    to: { type: "string" },
    seed: { type: "string" },
    sizes: { type: "string" },
    report: { type: "string" },
  },
});

const db = serviceClient();
let auditId = values.report;
if (!auditId) {
  if (!values.project || !values.from || !values.to) {
    console.error(
      "usage: pnpm audit:sample --project <uuid> --from <date> --to <date> [--seed <n>]",
    );
    process.exit(2);
  }
  const created = await createAudit(db, {
    projectId: values.project,
    periodStart: new Date(values.from).toISOString(),
    periodEnd: new Date(values.to).toISOString(),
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
const audit = await db
  .from("sampled_audit")
  .select("period_start, period_end, seed")
  .eq("id", auditId)
  .single();
if (audit.error) {
  console.error(`campaign not found: ${audit.error.message}`);
  process.exit(1);
}
process.stdout.write(
  reportMarkdown(
    {
      periodStart: audit.data.period_start,
      periodEnd: audit.data.period_end,
      seed: audit.data.seed,
    },
    await auditReport(db, auditId),
  ),
);
