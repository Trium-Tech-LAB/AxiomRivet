// R143 (docs/ROADMAP.md, "Documents added by the design office, read on arrival"): advances the
// analyses queued on the design office's deposits, run every two minutes by the operator's timer
// (`axr arrivals`, docs/DEPLOY.md), so that the queue resumes after a restart and a run that
// failed or waited for the monthly cap is tried again without anyone opening a screen:
//   pnpm arrivals
// Prints counts only: never a file name, a project or an error's text.

import { advanceArrivals } from "../src/lib/office/arrival-queue.server.ts";

let runs = 0;
try {
  // A bounded number of runs per timer run: the next timer run takes the rest.
  runs = await advanceArrivals(50);
} catch (error) {
  console.log(`arrivals: not advanced (${error instanceof Error ? error.name : "error"})`);
  process.exit(1);
}
console.log(`arrivals: ${runs} run(s)`);
process.exit(0);
