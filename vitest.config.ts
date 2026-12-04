import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    include: ["tests/unit/**/*.test.ts", "tests/db/**/*.test.ts"],
    environment: "node",
    // Each remark on a PDF renders its drawing zone in a child process (step 15): about half a
    // second each, which adds up in database tests running side by side.
    testTimeout: 30_000,
    // Each test account enrols and verifies a TOTP factor (R2): four Auth calls, in setup hooks too.
    hookTimeout: 30_000,
    // One run per assessment unless a test sets more: the voting of step 16 has tests of its own.
    env: { ASSESSMENT_RUNS: "1" },
  },
});
