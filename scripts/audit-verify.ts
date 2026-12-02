// pnpm audit:verify: recomputes the audit chain of the local database and checks it against the
// anchors written outside it (pnpm audit:anchor); exits 1 when either breaks.
import { anchorFile, checkAnchors, readAnchors } from "../src/lib/audit/anchor.server";
import { readAuditRows, verifyRows } from "../src/lib/audit/verify.server";
import { serviceClient } from "../src/lib/service.server";

const rows = await readAuditRows(serviceClient());
const chain = verifyRows(rows);
if (!chain.ok) {
  console.error(
    `audit chain broken at event ${chain.seq}: ${chain.problem} (${chain.events} events read)`,
  );
  process.exit(1);
}
const file = anchorFile();
const anchors = checkAnchors(rows, readAnchors(file));
if (!anchors.ok) {
  console.error(
    `audit chain rewritten: ${anchors.problem} for event ${anchors.anchor.seq} anchored at ${anchors.anchor.at} (${file})`,
  );
  process.exit(1);
}
console.log(
  `audit chain verified: ${chain.events} events, last hash ${chain.last}; ${anchors.anchors} anchors checked (${file})`,
);
