// Versions and health of each part of this deployment, as the status page shows them:
//   pnpm status          one line per part; exits 1 when a part is not healthy
//   pnpm status --json   the same as JSON
// Run inside the application's container on a server: sudo axr status (docs/DEPLOY.md).
import { parseArgs } from "node:util";
import { deploymentStatus } from "../src/lib/status.server.ts";

const { values } = parseArgs({ options: { json: { type: "boolean", default: false } } });
const status = await deploymentStatus();
if (values.json) console.log(JSON.stringify(status, null, 2));
else
  for (const part of status.parts) {
    const version = part.version ? ` ${part.version}` : "";
    const pinned = part.pinned && part.ok ? " (pinned)" : "";
    console.log(
      `${part.ok ? "ok  " : "FAIL"}  ${part.part.padEnd(12)}${version}${pinned}${part.problem ? `  ${part.problem}` : ""}`,
    );
  }
process.exit(status.ok ? 0 : 1);
