import { defineConfig, devices } from "@playwright/test";

// E2E_BASE_URL runs the demonstrator against a deployed server (docs/DEPLOY.md, Verification)
// instead of `pnpm dev`. Its certificate comes from the server's private authority, so HTTPS
// errors are ignored for that run only.
const remote = process.env.E2E_BASE_URL;

export default defineConfig({
  testDir: "tests/e2e",
  fullyParallel: false,
  workers: 1,
  use: {
    baseURL: remote ?? "http://localhost:3000",
    ignoreHTTPSErrors: remote !== undefined,
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: remote
    ? undefined
    : {
        command: "pnpm dev",
        url: "http://localhost:3000",
        reuseExistingServer: true,
        // The journey runs on the deterministic stand-in: no key, no provider call.
        env: { LLM_PROVIDER: "simulated" },
        timeout: 300_000,
      },
});
