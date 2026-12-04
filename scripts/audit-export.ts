// pnpm audit:export: prints the audit chain of the database as JSON lines, oldest first, for
// another machine that verifies it and keeps its anchors (pnpm audit:pull there). Each line is
// one row as stored: sequence, ids, action, digests and hashes, never a document's content.
import { readAuditRows } from "../src/lib/audit/verify.server";
import { serviceClient } from "../src/lib/service.server";

for (const row of await readAuditRows(serviceClient()))
  process.stdout.write(`${JSON.stringify(row)}\n`);
