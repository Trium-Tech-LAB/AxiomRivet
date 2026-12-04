import { defineConfig } from "vitest/config";

const TIMING = "tests/db/access-timing.test.ts";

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
          exclude: [TIMING],
          sequence: { groupOrder: 0 },
        },
      },
      {
        extends: true,
        test: { name: "timing", include: [TIMING], sequence: { groupOrder: 1 } },
      },
    ],
  },
});
