// Writes the questions per passage still missing (R116), with the server's own key:
//   pnpm search:questions [--max-calls N]
// Runs only while a server administrator has switched the questions on (/settings/search). Each
// call sends up to eight passages of one document to the deployment's model, once per prompt
// version and document language, plus retries of the passages whose answer could not be used.

import { writeMissingQuestions } from "../src/lib/search/questions.server.ts";

const at = process.argv.indexOf("--max-calls");
const maxCalls = at > 0 ? Number(process.argv[at + 1]) : undefined;
if (maxCalls !== undefined && !(Number.isInteger(maxCalls) && maxCalls > 0)) {
  console.error("--max-calls takes a positive integer");
  process.exit(2);
}
const started = performance.now();
writeMissingQuestions({ maxCalls })
  .then((run) => {
    const seconds = ((performance.now() - started) / 1000).toFixed(1);
    console.log(
      `${run.calls} calls, ${run.written} questions written, ${run.dropped} dropped, ` +
        `${run.failed} calls without usable answer, in ${seconds} s`,
    );
    if (run.stopped) {
      console.error(`stopped: ${run.stopped}`);
      process.exit(1);
    }
  })
  .catch((error: Error) => {
    console.error(error.message);
    process.exit(1);
  });
