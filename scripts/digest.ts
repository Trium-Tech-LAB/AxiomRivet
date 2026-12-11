// R42 (step 51 item 3 of docs/PLAN-v3.md): the daily digest, run once a day by the operator's
// timer (`axr digest`, docs/DEPLOY.md):
//   pnpm digest [--dry-run]
// Sends each person who has not turned it off the numbers of the steering view (R41) of each
// project that needs their attention, read as that person through a short-lived token signed with
// AXR_DIGEST_JWT_SECRET. Off (exit 0) when e-mail is off or the secret is not set. --dry-run reads
// as usual and sends nothing, so an operator can check the token is accepted. Prints counts only:
// never an address, a user id, a project or an error's text.
import { parseArgs } from "node:util";
import { runDigest } from "../src/lib/digest/run.server.ts";
import { currentMail, mailEnabled, send, sendFailure, verifyMail } from "../src/lib/mail.server.ts";
import { parisToday } from "../src/lib/register/rank.ts";
import { serviceClient } from "../src/lib/service.server.ts";

const { values } = parseArgs({ options: { "dry-run": { type: "boolean" } } });
const dryRun = values["dry-run"] === true;
const secret = process.env.AXR_DIGEST_JWT_SECRET ?? "";
// Nothing this process starts needs it (review S6).
delete process.env.AXR_DIGEST_JWT_SECRET;
const publicUrl = process.env.AXR_PUBLIC_URL?.replace(/\/+$/, "") ?? "";

if (!dryRun && !(await mailEnabled())) {
  console.log("digest: off (e-mail is not configured)");
  process.exit(0);
}
if (secret.length < 32) {
  console.log("digest: off (AXR_DIGEST_JWT_SECRET is not set)");
  process.exit(0);
}

// The settings in force when the run starts: one server for every digest of the run.
let mail: Awaited<ReturnType<typeof currentMail>> | undefined;
if (!dryRun) {
  try {
    mail = await currentMail();
    await verifyMail(mail);
  } catch (error) {
    // Nothing claimed: the next run (the timer's catch-up, or the operator's) sends today's.
    console.log(`digest: SMTP server not reachable (${sendFailure(error)}), nothing sent`);
    process.exit(1);
  }
}

const report = await runDigest({
  service: serviceClient(),
  secret,
  day: parisToday(),
  publicUrl,
  dryRun,
  // A dry run counts under "sent" the digests a real run would send, and sends none.
  send: async (to, subject, text) => {
    if (!dryRun) await send(to, subject, text, mail);
  },
});
console.log(JSON.stringify({ dryRun, ...report }));
process.exit(Object.keys(report.failed).length > 0 ? 1 : 0);
