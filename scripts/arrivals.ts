// R143 (docs/ROADMAP.md, "Documents added by the design office, read on arrival"): advances the
// analyses queued on the design office's deposits, run every two minutes by the operator's timer
// (`axr arrivals`, docs/DEPLOY.md), so that the queue resumes after a restart and a run that
// failed or waited for the monthly cap is tried again without anyone opening a screen; it first
// reads the deposits whose reading on arrival a stopped process never recorded:
//   pnpm arrivals
// Prints counts only: never a file name, a project or an error's text.

import { readDueDeposits } from "../src/lib/office/arrival.server.ts";
import { advanceArrivals } from "../src/lib/office/arrival-queue.server.ts";

// This script advances the queue itself, and awaits it: a reading here never starts the
// background pass, which the exit below would cut short with a run left under its lease.
process.env.AXR_ARRIVALS_IN_PROCESS = "off";

let runs = 0;
let read = 0;
try {
  // Deposits whose reading on arrival never ended (the process stopped first), then the queue.
  read = await readDueDeposits(20);
  // A bounded number of runs per timer run: the next timer run takes the rest.
  runs = await advanceArrivals(50);
} catch (error) {
  console.log(`arrivals: not advanced (${error instanceof Error ? error.name : "error"})`);
  process.exit(1);
}
console.log(`arrivals: ${read} deposit(s) read, ${runs} run(s)`);
process.exit(0);
