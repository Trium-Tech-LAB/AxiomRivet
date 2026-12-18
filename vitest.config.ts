import { defineConfig } from "vitest/config";

const TIMING = "tests/db/access-timing.test.ts";
// R104 at the cap is bounded by the statement timeout too: it runs alone, before the timing, and
// never beside the Lean tests, which compile on every core of the CI runner at once.
const SNAG_CAP = "tests/db/snags-cap.test.ts";
// The sampled audit enables a made-up later version of a rule for the time of one test: every
// other result of that rule is then to revalidate ("the rule was revised"). It runs by itself.
const CATALOG = "tests/db/sampled-audit.test.ts";

// The setting that lets the text of a tender piece go to the model is one row for the whole
// database (R90). Each file that turns it on and off runs by itself, one after the other.
const SETTING = [
  "tests/db/tender-items.test.ts",
  "tests/db/tender-item-audit.test.ts",
  "tests/db/tender-quotes.test.ts",
  "tests/db/tender-assistant.test.ts",
  // The mail server saved on the screen is one row for the whole database too: while it names a
  // server, every e-mail of the other files would go through it.
  "tests/db/mail-settings.test.ts",
  // R115: the search switches of 1.11 are one row per change for the whole database too.
  "tests/db/search-arms.test.ts",
  "tests/db/reverse-questions.test.ts",
  "tests/db/arms-compare.test.ts",
  "tests/db/retrieval-bench.test.ts",
  "tests/db/questions-measure.test.ts",
  // R119: the API's switch, the same way.
  "tests/db/api-tokens.test.ts",
  // R122: the examples of the API guide, on the demonstration project.
  "tests/db/api-examples.test.ts",
  "tests/db/api-read.test.ts",
  "tests/db/api-analyse.test.ts",
  // R123: the API's limits, one row for the whole database too.
  "tests/db/api-calls.test.ts",
  // R127: the switch of uploads through the API, one row for the whole database too.
  "tests/db/upload-api.test.ts",
  "tests/db/upload-push.test.ts",
  "tests/db/upload-call-budget.test.ts",
  // R137, R138: the tender uploads switch, one row for the whole database too.
  "tests/db/upload-targets.test.ts",
  // R142: one of its tests turns the API on to check that an API session decides nothing.
  "tests/db/deliverable-pairing.test.ts",
  // R8: its purge test removes every staged object of the database older than 0 seconds, which
  // would take the staged bytes of another file's drop running at the same time (upload.test.ts).
  "tests/db/intake.test.ts",
];

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    environment: "node",
    // Each remark on a PDF renders its drawing zone in a child process (step 15): about half a
    // second each, which adds up in database tests running side by side.
    testTimeout: 30_000,
    // Each test account enrols and verifies a TOTP factor (R2): four Auth calls, in setup hooks too.
    hookTimeout: 30_000,
    // One run per assessment unless a test sets more: the voting of step 16 has tests of its own.
    env: { ASSESSMENT_RUNS: "1" },
    // The policy timing of R11 loads 75,000 rows: it runs alone, after every other file, so that
    // neither its figures nor the other tests' statement timeouts depend on each other.
    projects: [
      {
        extends: true,
        test: {
          name: "main",
          include: ["tests/unit/**/*.test.ts", "tests/db/**/*.test.ts"],
          exclude: [TIMING, SNAG_CAP, CATALOG, ...SETTING],
          sequence: { groupOrder: 0 },
        },
      },
      ...SETTING.map((file, index) => ({
        extends: true as const,
        test: {
          name: `setting-${index + 1}`,
          include: [file],
          sequence: { groupOrder: index + 1 },
        },
      })),
      {
        extends: true,
        test: {
          name: "catalog",
          include: [CATALOG],
          sequence: { groupOrder: SETTING.length + 1 },
        },
      },
      {
        extends: true,
        test: {
          name: "snag-cap",
          include: [SNAG_CAP],
          sequence: { groupOrder: SETTING.length + 2 },
        },
      },
      {
        extends: true,
        test: {
          name: "timing",
          include: [TIMING],
          sequence: { groupOrder: SETTING.length + 3 },
        },
      },
    ],
  },
});
