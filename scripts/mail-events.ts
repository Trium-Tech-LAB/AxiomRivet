// R97 (docs/ROADMAP.md, version 1.9): event e-mails without content, run every few minutes by
// the operator's timer (`axr mail-events`, docs/DEPLOY.md):
//   pnpm mail:events
// Sends each person one e-mail per run for the events older than the window
// (AXR_MAIL_WINDOW_MINUTES, 15 by default) that they read now, read as that person through a
// short-lived token signed with AXR_DIGEST_JWT_SECRET (the digest's). Without a mail server the
// events are handled and nothing is sent. Prints counts only: never an address, a user id, a
// project or an error's text.

import { currentMail, mailEnabled, send, sendFailure, verifyMail } from "../src/lib/mail.server.ts";
import { runMailEvents } from "../src/lib/mail-events/run.server.ts";
import { serviceClient } from "../src/lib/service.server.ts";

const secret = process.env.AXR_DIGEST_JWT_SECRET ?? "";
// Nothing this process starts needs it.
delete process.env.AXR_DIGEST_JWT_SECRET;
const publicUrl = process.env.AXR_PUBLIC_URL?.replace(/\/+$/, "") ?? "";
const window = Number(process.env.AXR_MAIL_WINDOW_MINUTES ?? "15");
// At most 12 hours: an event older than a day when its window is taken expires unsent.
const windowMinutes = Number.isInteger(window) && window >= 1 && window <= 720 ? window : 15;

const mailOn = await mailEnabled();
if (mailOn && secret.length < 32) {
  // E-mail is on but the reads as each person cannot be signed: handle nothing, fail loudly.
  console.log("mail-events: AXR_DIGEST_JWT_SECRET is not set, nothing handled");
  process.exit(1);
}
// The settings in force when the run starts: one server for every e-mail of the run.
let mail: Awaited<ReturnType<typeof currentMail>> | undefined;
if (mailOn) {
  try {
    mail = await currentMail();
    await verifyMail(mail);
  } catch (error) {
    // Nothing handled: the next run sends these events.
    console.log(`mail-events: SMTP server not reachable (${sendFailure(error)}), nothing sent`);
    process.exit(1);
  }
}

let report: Awaited<ReturnType<typeof runMailEvents>>;
try {
  report = await runMailEvents({
    service: serviceClient(),
    secret,
    publicUrl,
    mailOn,
    windowMinutes,
    send: (to, subject, text) => send(to, subject, text, mail),
  });
} catch (error) {
  // A read or a record refused: what was not handled is taken again by the next run.
  console.log(`mail-events: run stopped (${sendFailure(error)}), the next run goes on`);
  process.exit(1);
}
console.log(JSON.stringify({ mailOn, windowMinutes, ...report }));
process.exit(Object.keys(report.failed).length > 0 ? 1 : 0);
