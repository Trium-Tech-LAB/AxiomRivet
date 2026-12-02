// pnpm audit:anchor: verifies the audit chain, then appends its head to the anchor file outside
// the database. Keep that file where the database owner cannot rewrite it (another disk, a
// signed copy); AUDIT_ANCHOR_FILE sets its path.
import {
  anchorFile,
  appendAnchor,
  checkAnchors,
  readAnchors,
} from "../src/lib/audit/anchor.server";
import { readAuditRows, verifyRows } from "../src/lib/audit/verify.server";
import { serviceClient } from "../src/lib/service.server";

const rows = await readAuditRows(serviceClient());
const chain = verifyRows(rows);
const file = anchorFile();
const anchors = checkAnchors(rows, readAnchors(file));
const head = rows.at(-1);
if (!chain.ok || !anchors.ok || !head) {
  console.error("nothing anchored: run pnpm audit:verify, the chain is broken or empty");
  process.exit(1);
}
appendAnchor(file, {
  at: new Date().toISOString(),
  seq: head.seq,
  hash: head.hash,
  events: chain.events,
});
console.log(`anchored event ${head.seq}, hash ${head.hash}, in ${file}`);
