// pnpm audit:pull -- <ssh arguments>: run on a machine other than the server (the operator's
// workstation, from launchd or cron). Fetches the server's audit chain over SSH
// (`sudo -n axr audit-export` there), recomputes it here, checks it against this machine's anchor
// file (AUDIT_ANCHOR_FILE), and only then appends its new head. Exits 1, appending nothing, when
// the chain is broken or an anchored event was rewritten, even with every hash recomputed.
// Example: pnpm audit:pull -- -p 22 operator@server
import { execFileSync } from "node:child_process";
import {
  anchorFile,
  appendAnchor,
  checkAnchors,
  readAnchors,
} from "../src/lib/audit/anchor.server";
import { type AuditRow, verifyRows } from "../src/lib/audit/verify.server";

const sshArgs = process.argv.slice(2).filter((arg) => arg !== "--");
if (sshArgs.length === 0) {
  console.error("usage: pnpm audit:pull -- [ssh options] user@server");
  process.exit(2);
}
const remote = process.env.AUDIT_REMOTE_COMMAND || "sudo -n /usr/local/sbin/axr audit-export";
const output = execFileSync("ssh", ["-o", "BatchMode=yes", ...sshArgs, remote], {
  encoding: "utf8",
  maxBuffer: 1024 * 1024 * 1024,
  stdio: ["ignore", "pipe", "inherit"],
});
const rows = output
  .split("\n")
  .filter((line) => line.trim())
  .map((line) => JSON.parse(line) as AuditRow);

const file = anchorFile();
const chain = verifyRows(rows);
if (!chain.ok) {
  console.error(`audit chain broken at event ${chain.seq}: ${chain.problem}; nothing anchored`);
  process.exit(1);
}
const anchors = readAnchors(file);
const report = checkAnchors(rows, anchors);
if (!report.ok) {
  console.error(
    `audit chain rewritten: ${report.problem} for event ${report.anchor.seq} anchored at ${report.anchor.at} (${file}); nothing anchored`,
  );
  process.exit(1);
}
const head = rows.at(-1);
const last = anchors.at(-1);
if (!head || (last && last.seq === head.seq)) {
  console.log(
    `audit chain verified: ${chain.events} events, ${report.anchors} anchors; no new event`,
  );
} else {
  appendAnchor(file, {
    at: new Date().toISOString(),
    seq: head.seq,
    hash: head.hash,
    events: chain.events,
  });
  console.log(
    `audit chain verified: ${chain.events} events, ${report.anchors} anchors; anchored event ${head.seq} in ${file}`,
  );
}
