// pnpm audit:verify: recomputes the audit chain of the local database and exits 1 when it breaks.
import { verifyAuditChain } from "../src/lib/audit/verify.server";
import { serviceClient } from "../src/lib/service.server";

const report = await verifyAuditChain(serviceClient());
if (report.ok) {
  console.log(`audit chain verified: ${report.events} events, last hash ${report.last}`);
} else {
  console.error(
    `audit chain broken at event ${report.seq}: ${report.problem} (${report.events} events read)`,
  );
  process.exit(1);
}
